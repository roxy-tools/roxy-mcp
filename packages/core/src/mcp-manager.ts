import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  getCatalogEntry,
  type AuthMethod,
  type TransportType,
} from "@roxy/catalog";
import { RoxyDatabase } from "./db.js";
import { OAuthCoordinator, type RoxyOAuthProvider } from "./oauth.js";
import {
  buildToolSignature,
  formatToolCallPath,
  slugifyNamespace,
} from "./schema-to-ts.js";
import {
  executeCodeInSandbox,
  searchCatalogTools,
  summarizeValue,
  type ToolProvider,
} from "./codemode.js";
import type {
  CallLogEntry,
  ContextStats,
  CreateServerInput,
  DiscoveredTool,
  ExecuteCodeResult,
  LogLine,
  McpServerRecord,
  McpServerState,
  RoxyEvent,
  SearchToolsInput,
  SearchToolsResult,
  ServerStatus,
  UpdateServerInput,
} from "./types.js";

const MAX_STDERR_LINES = 200;

interface ActiveSession {
  serverId: string;
  status: ServerStatus;
  error: string | null;
  authUrl: string | null;
  lastConnectedAt: string | null;
  client: Client | null;
  transport: Transport | null;
  rawTools: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }>;
  logs: LogLine[];
  closingIntentionally: boolean;
  connectGeneration: number;
}

export interface BinaryAvailability {
  npx: boolean;
  uvx: boolean;
  docker: boolean;
  node: boolean;
  python3: boolean;
}

export class McpHubManager extends EventEmitter implements ToolProvider {
  public readonly db: RoxyDatabase;
  public readonly oauth: OAuthCoordinator;
  private readonly sessions = new Map<string, ActiveSession>();
  private publicBaseUrl: string;

  constructor(options: {
    dataDir: string;
    publicBaseUrl?: string;
    secretKey?: string;
  }) {
    super();
    this.publicBaseUrl = (options.publicBaseUrl ?? "http://localhost:4123").replace(
      /\/+$/,
      ""
    );
    this.db = new RoxyDatabase(options.dataDir, options.secretKey);
    this.oauth = new OAuthCoordinator(
      this.db,
      () => `${this.publicBaseUrl}/oauth/callback`
    );
  }

  setPublicBaseUrl(url: string): void {
    this.publicBaseUrl = url.replace(/\/+$/, "");
  }

  getPublicBaseUrl(): string {
    return this.publicBaseUrl;
  }

  private emitEvent(event: RoxyEvent): void {
    this.emit("event", event);
  }

  private getOrCreateSession(server: McpServerRecord): ActiveSession {
    let session = this.sessions.get(server.id);
    if (!session) {
      session = {
        serverId: server.id,
        status: server.enabled ? "disconnected" : "disabled",
        error: null,
        authUrl: null,
        lastConnectedAt: null,
        client: null,
        transport: null,
        rawTools: [],
        logs: [],
        closingIntentionally: false,
        connectGeneration: 0,
      };
      this.sessions.set(server.id, session);
    }
    return session;
  }

  private appendServerLog(
    session: ActiveSession,
    stream: "stderr" | "system",
    message: string
  ): void {
    const trimmed = message.trimEnd();
    if (!trimmed) return;
    for (const lineText of trimmed.split(/\r?\n/)) {
      if (!lineText.trim()) continue;
      const line: LogLine = {
        timestamp: new Date().toISOString(),
        stream,
        message: lineText,
      };
      session.logs.push(line);
      if (session.logs.length > MAX_STDERR_LINES) {
        session.logs.shift();
      }
      this.emitEvent({ type: "server_log", serverId: session.serverId, line });
    }
  }

  checkBinaries(): BinaryAvailability {
    const check = (bin: string): boolean => {
      try {
        const lookup = process.platform === "win32" ? "where" : "which";
        execFileSync(lookup, [bin], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };

    return {
      npx: check("npx"),
      uvx: check("uvx"),
      docker: check("docker"),
      node: check("node"),
      python3: check("python3"),
    };
  }

  async connectAllEnabled(workspaceId = "default"): Promise<void> {
    const servers = this.db.listServers(workspaceId);
    await Promise.allSettled(
      servers
        .filter((s) => s.enabled)
        .map((s) => this.connectServer(s.id, workspaceId))
    );
  }

  async disconnectServer(serverId: string): Promise<void> {
    const session = this.sessions.get(serverId);
    if (!session) return;

    session.closingIntentionally = true;
    session.connectGeneration++;
    const client = session.client;
    const transport = session.transport;
    session.client = null;
    session.transport = null;

    try {
      if (client) {
        await client.close();
      } else if (transport) {
        await transport.close();
      }
    } catch {
      // ignore close errors
    } finally {
      session.closingIntentionally = false;
    }
  }

  async connectServer(
    serverId: string,
    workspaceId = "default"
  ): Promise<McpServerState> {
    const server = this.db.getServer(serverId, workspaceId);
    if (!server) {
      throw new Error(`Server not found: ${serverId}`);
    }

    await this.disconnectServer(serverId);
    const session = this.getOrCreateSession(server);

    if (!server.enabled) {
      session.status = "disabled";
      session.error = null;
      session.rawTools = [];
      this.emitEvent({ type: "servers_updated" });
      return this.buildServerState(server, workspaceId);
    }

    const gen = ++session.connectGeneration;
    session.status = "connecting";
    session.error = null;
    session.authUrl = null;
    this.emitEvent({
      type: "server_status",
      serverId: server.id,
      status: "connecting",
    });

    const creds = this.db.getCredentials(server.id, workspaceId);
    let oauthProvider: RoxyOAuthProvider | undefined;

    try {
      let transport: Transport;

      if (server.transport === "stdio") {
        if (!server.command) {
          throw new Error("Missing stdio command");
        }
        const mergedEnv: Record<string, string> = {
          ...getDefaultEnvironment(),
          ...(creds.env ?? {}),
        };
        const stdioTransport = new StdioClientTransport({
          command: server.command,
          args: server.args,
          cwd: server.cwd ?? undefined,
          env: mergedEnv,
          stderr: "pipe",
        });

        if (stdioTransport.stderr) {
          stdioTransport.stderr.on("data", (chunk: Buffer | string) => {
            this.appendServerLog(session, "stderr", chunk.toString());
          });
        }
        transport = stdioTransport;
      } else {
        if (!server.url) {
          throw new Error("Missing remote server URL");
        }
        const targetUrl = new URL(server.url);
        const staticHeaders: Record<string, string> = {
          ...(creds.headers ?? {}),
        };
        if (
          (server.authMethod === "bearer" || creds.bearerToken) &&
          creds.bearerToken
        ) {
          staticHeaders["Authorization"] = `Bearer ${creds.bearerToken}`;
        }

        if (server.authMethod === "oauth") {
          oauthProvider = this.oauth.createProvider(
            server.id,
            server.oauthScopes,
            workspaceId
          );
        }

        const customFetch: typeof fetch | undefined =
          Object.keys(staticHeaders).length > 0
            ? (input, init) => {
                const headers = new Headers(init?.headers);
                for (const [k, v] of Object.entries(staticHeaders)) {
                  if (!headers.has(k)) {
                    headers.set(k, v);
                  }
                }
                return fetch(input, { ...init, headers });
              }
            : undefined;

        if (server.transport === "streamable-http") {
          transport = new StreamableHTTPClientTransport(targetUrl, {
            authProvider: oauthProvider,
            requestInit:
              Object.keys(staticHeaders).length > 0
                ? { headers: staticHeaders }
                : undefined,
            fetch: customFetch,
          });
        } else {
          transport = new SSEClientTransport(targetUrl, {
            authProvider: oauthProvider,
            requestInit:
              Object.keys(staticHeaders).length > 0
                ? { headers: staticHeaders }
                : undefined,
            fetch: customFetch,
          });
        }
      }

      const client = new Client(
        { name: "roxy-mcp-hub", version: "0.1.0" },
        { capabilities: {} }
      );

      client.setNotificationHandler(
        ToolListChangedNotificationSchema,
        async () => {
          await this.refreshServerTools(server.id, workspaceId);
        }
      );

      transport.onclose = () => {
        if (session.closingIntentionally || session.connectGeneration !== gen) {
          return;
        }
        session.status = "disconnected";
        this.appendServerLog(session, "system", "Upstream connection closed");
        this.emitEvent({
          type: "server_status",
          serverId: server.id,
          status: "disconnected",
        });
        this.emitEvent({ type: "servers_updated" });
      };

      transport.onerror = (err: Error) => {
        if (session.closingIntentionally || session.connectGeneration !== gen) {
          return;
        }
        this.appendServerLog(session, "system", `Transport error: ${err.message}`);
      };

      await client.connect(transport);

      if (session.connectGeneration !== gen) {
        await client.close().catch(() => {});
        return this.buildServerState(server, workspaceId);
      }

      session.client = client;
      session.transport = transport;
      session.status = "connected";
      session.error = null;
      session.authUrl = null;
      session.lastConnectedAt = new Date().toISOString();

      await this.refreshServerTools(server.id, workspaceId);
      this.appendServerLog(
        session,
        "system",
        `Connected (${session.rawTools.length} tools discovered)`
      );
      this.emitEvent({
        type: "server_status",
        serverId: server.id,
        status: "connected",
      });
      this.emitEvent({ type: "servers_updated" });
    } catch (err: unknown) {
      if (session.connectGeneration !== gen) {
        return this.buildServerState(server, workspaceId);
      }

      const message = err instanceof Error ? err.message : String(err);
      const isUnauthorized =
        err instanceof UnauthorizedError ||
        Boolean(oauthProvider?.lastAuthorizationUrl) ||
        /\b401\b|unauthorized/i.test(message);

      if (isUnauthorized && (server.authMethod === "oauth" || server.transport !== "stdio")) {
        session.status = "needs_auth";
        session.authUrl = oauthProvider?.lastAuthorizationUrl ?? null;
        session.error = session.authUrl
          ? "Authorization required — click Authorize to connect via OAuth."
          : "Authentication required (401 Unauthorized). Configure OAuth or API token.";
        this.appendServerLog(session, "system", session.error);
      } else {
        session.status = "error";
        session.error = message;
        this.appendServerLog(session, "system", `Connection failed: ${message}`);
      }

      this.emitEvent({
        type: "server_status",
        serverId: server.id,
        status: session.status,
        error: session.error,
      });
      this.emitEvent({ type: "servers_updated" });
    }

    return this.buildServerState(server, workspaceId);
  }

  async refreshServerTools(
    serverId: string,
    workspaceId = "default"
  ): Promise<void> {
    const session = this.sessions.get(serverId);
    if (!session || !session.client || session.status !== "connected") return;

    try {
      const allTools: ActiveSession["rawTools"] = [];
      let cursor: string | undefined;
      do {
        const res = await session.client.listTools(cursor ? { cursor } : undefined);
        for (const t of res.tools ?? []) {
          allTools.push({
            name: t.name,
            description: t.description ?? "",
            inputSchema: (t.inputSchema as Record<string, unknown>) ?? {
              type: "object",
              properties: {},
            },
          });
        }
        cursor = res.nextCursor;
      } while (cursor);

      session.rawTools = allTools;
      this.emitEvent({ type: "servers_updated" });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.appendServerLog(session, "system", `Failed to list tools: ${msg}`);
    }
  }

  private buildDiscoveredTools(
    server: McpServerRecord,
    session: ActiveSession,
    workspaceId = "default"
  ): DiscoveredTool[] {
    const overrides = this.db.getToolOverrides(server.id, workspaceId);
    return session.rawTools.map((raw) => {
      const enabled = overrides.has(raw.name)
        ? overrides.get(raw.name)!
        : true;
      return {
        name: raw.name,
        namespace: server.namespace,
        serverId: server.id,
        description: raw.description,
        inputSchema: raw.inputSchema,
        signature: buildToolSignature(
          server.namespace,
          raw.name,
          raw.inputSchema
        ),
        callExpression: formatToolCallPath(server.namespace, raw.name),
        enabled,
      };
    });
  }

  private buildServerState(
    server: McpServerRecord,
    workspaceId = "default"
  ): McpServerState {
    const session = this.getOrCreateSession(server);
    const status: ServerStatus = !server.enabled ? "disabled" : session.status;
    const tools = this.buildDiscoveredTools(server, session, workspaceId);
    const enabledToolCount = tools.filter((t) => t.enabled).length;

    return {
      ...server,
      status,
      error: !server.enabled ? null : session.error,
      authUrl: session.authUrl,
      lastConnectedAt: session.lastConnectedAt,
      toolCount: tools.length,
      enabledToolCount,
      tools,
      logs: [...session.logs],
      credentialsSummary: this.db.getMaskedCredentialsSummary(
        server.id,
        workspaceId
      ),
    };
  }

  listServerStates(workspaceId = "default"): McpServerState[] {
    return this.db
      .listServers(workspaceId)
      .map((s) => this.buildServerState(s, workspaceId));
  }

  getServerState(
    serverId: string,
    workspaceId = "default"
  ): McpServerState | undefined {
    const server = this.db.getServer(serverId, workspaceId);
    return server ? this.buildServerState(server, workspaceId) : undefined;
  }

  async addServer(
    input: CreateServerInput,
    workspaceId = "default"
  ): Promise<McpServerState> {
    const created = this.db.createServer(input, workspaceId);
    this.emitEvent({ type: "servers_updated" });
    if (created.enabled) {
      return this.connectServer(created.id, workspaceId);
    }
    return this.buildServerState(created, workspaceId);
  }

  async addFromCatalog(
    catalogId: string,
    fieldValues: Record<string, string> = {},
    customNamespace?: string,
    workspaceId = "default"
  ): Promise<McpServerState> {
    const entry = getCatalogEntry(catalogId);
    if (!entry) {
      throw new Error(`Unknown catalog entry: ${catalogId}`);
    }

    const args = [...(entry.args ?? [])];
    const env: Record<string, string> = {};
    const headers: Record<string, string> = { ...(entry.headers ?? {}) };
    let bearerToken: string | undefined;
    let url = entry.url ?? null;

    for (const field of entry.fields ?? []) {
      const val = (fieldValues[field.key] ?? field.defaultValue ?? "").trim();
      if (field.required && !val) {
        throw new Error(`Missing required field: ${field.label}`);
      }
      if (!val) continue;

      switch (field.target) {
        case "arg":
          args.push(val);
          break;
        case "env":
          env[field.key] = val;
          break;
        case "header":
          headers[field.key] = val;
          break;
        case "bearer":
          bearerToken = val;
          break;
        case "url":
          url = val;
          break;
      }
    }

    return this.addServer(
      {
        name: entry.name,
        namespace: customNamespace || entry.namespace,
        description: entry.description,
        catalogId: entry.id,
        enabled: true,
        transport: entry.transport,
        authMethod: entry.authMethod,
        command: entry.command ?? null,
        args,
        url,
        oauthScopes: entry.oauthScopes ?? null,
        credentials: {
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(bearerToken ? { bearerToken } : {}),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        },
      },
      workspaceId
    );
  }

  async importMcpServersJson(
    rawJson: string,
    workspaceId = "default"
  ): Promise<McpServerState[]> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error("Invalid JSON syntax");
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object with mcpServers or server entries");
    }

    const root = parsed as Record<string, unknown>;
    const serversMap =
      root.mcpServers && typeof root.mcpServers === "object"
        ? (root.mcpServers as Record<string, unknown>)
        : root.mcp && typeof root.mcp === "object"
          ? (root.mcp as Record<string, unknown>)
          : root;

    const entries = Object.entries(serversMap).filter(
      ([, cfg]) => cfg && typeof cfg === "object" && !Array.isArray(cfg)
    );

    if (entries.length === 0) {
      throw new Error("No valid MCP server definitions found in JSON");
    }

    const added: McpServerState[] = [];

    for (const [key, rawCfg] of entries) {
      const cfg = rawCfg as Record<string, unknown>;
      // Support Claude Desktop / Cursor / OpenCode formats
      const commandArray = Array.isArray(cfg.command)
        ? cfg.command.filter((x): x is string => typeof x === "string")
        : null;

      const command =
        typeof cfg.command === "string"
          ? cfg.command
          : commandArray && commandArray.length > 0
            ? commandArray[0]
            : null;

      const args = Array.isArray(cfg.args)
        ? cfg.args.filter((x): x is string => typeof x === "string")
        : commandArray && commandArray.length > 1
          ? commandArray.slice(1)
          : [];

      const url =
        typeof cfg.url === "string"
          ? cfg.url
          : typeof cfg.serverUrl === "string"
            ? cfg.serverUrl
            : null;

      let transport: TransportType = "stdio";
      if (url) {
        const rawType = typeof cfg.type === "string" ? cfg.type.toLowerCase() : "";
        if (rawType === "sse" || url.endsWith("/sse")) {
          transport = "sse";
        } else {
          transport = "streamable-http";
        }
      } else if (!command) {
        continue;
      }

      const envObj =
        (cfg.env && typeof cfg.env === "object"
          ? (cfg.env as Record<string, unknown>)
          : cfg.environment && typeof cfg.environment === "object"
            ? (cfg.environment as Record<string, unknown>)
            : undefined) ?? {};
      const cleanEnv: Record<string, string> = {};
      for (const [ek, ev] of Object.entries(envObj)) {
        if (typeof ev === "string") cleanEnv[ek] = ev;
      }

      const headersObj =
        cfg.headers && typeof cfg.headers === "object"
          ? (cfg.headers as Record<string, unknown>)
          : {};
      const cleanHeaders: Record<string, string> = {};
      let bearerToken: string | undefined;
      for (const [hk, hv] of Object.entries(headersObj)) {
        if (typeof hv !== "string") continue;
        if (
          hk.toLowerCase() === "authorization" &&
          hv.toLowerCase().startsWith("bearer ")
        ) {
          bearerToken = hv.slice(7).trim();
        } else {
          cleanHeaders[hk] = hv;
        }
      }

      let authMethod: AuthMethod = "none";
      if (cfg.oauth) authMethod = "oauth";
      else if (bearerToken) authMethod = "bearer";
      else if (Object.keys(cleanHeaders).length > 0) authMethod = "header";
      else if (Object.keys(cleanEnv).length > 0) authMethod = "env";

      const state = await this.addServer(
        {
          name: key,
          namespace: slugifyNamespace(key),
          enabled: cfg.disabled === true || cfg.enabled === false ? false : true,
          transport,
          authMethod,
          command,
          args,
          cwd: typeof cfg.cwd === "string" ? cfg.cwd : null,
          url,
          credentials: {
            ...(Object.keys(cleanEnv).length > 0 ? { env: cleanEnv } : {}),
            ...(bearerToken ? { bearerToken } : {}),
            ...(Object.keys(cleanHeaders).length > 0
              ? { headers: cleanHeaders }
              : {}),
          },
        },
        workspaceId
      );
      added.push(state);
    }

    return added;
  }

  async updateServer(
    serverId: string,
    input: UpdateServerInput,
    workspaceId = "default"
  ): Promise<McpServerState> {
    const updated = this.db.updateServer(serverId, input, workspaceId);
    if (!updated.enabled) {
      await this.disconnectServer(serverId);
      const session = this.getOrCreateSession(updated);
      session.status = "disabled";
      session.error = null;
      session.rawTools = [];
      this.emitEvent({ type: "servers_updated" });
      return this.buildServerState(updated, workspaceId);
    }
    return this.connectServer(serverId, workspaceId);
  }

  async deleteServer(
    serverId: string,
    workspaceId = "default"
  ): Promise<boolean> {
    await this.disconnectServer(serverId);
    this.sessions.delete(serverId);
    const removed = this.db.deleteServer(serverId, workspaceId);
    this.emitEvent({ type: "servers_updated" });
    return removed;
  }

  setToolEnabled(
    serverId: string,
    toolName: string,
    enabled: boolean,
    workspaceId = "default"
  ): McpServerState {
    const server = this.db.getServer(serverId, workspaceId);
    if (!server) {
      throw new Error(`Server not found: ${serverId}`);
    }
    this.db.setToolEnabled(serverId, toolName, enabled, workspaceId);
    this.emitEvent({ type: "servers_updated" });
    return this.buildServerState(server, workspaceId);
  }

  async startOAuthFlow(
    serverId: string,
    workspaceId = "default"
  ): Promise<{ status: "authorized" | "redirect"; authorizationUrl?: string }> {
    const res = await this.oauth.startAuthorizationUrl(serverId, workspaceId);
    if (res.status === "authorized") {
      await this.connectServer(serverId, workspaceId);
    } else if (res.authorizationUrl) {
      const server = this.db.getServer(serverId, workspaceId);
      if (server) {
        const session = this.getOrCreateSession(server);
        session.authUrl = res.authorizationUrl;
        session.status = "needs_auth";
      }
    }
    return res;
  }

  async finishOAuthCallback(code: string, state: string): Promise<McpServerState> {
    const { serverId, workspaceId } = await this.oauth.completeCallback(
      code,
      state
    );
    return this.connectServer(serverId, workspaceId);
  }

  // --- ToolProvider implementation for Code Mode ---

  getEnabledTools(workspaceId = "default"): Array<{
    serverName: string;
    namespace: string;
    tool: DiscoveredTool;
  }> {
    const result: Array<{
      serverName: string;
      namespace: string;
      tool: DiscoveredTool;
    }> = [];

    for (const server of this.db.listServers(workspaceId)) {
      if (!server.enabled) continue;
      const session = this.sessions.get(server.id);
      if (!session || session.status !== "connected") continue;

      const tools = this.buildDiscoveredTools(server, session, workspaceId);
      for (const tool of tools) {
        if (tool.enabled) {
          result.push({
            serverName: server.name,
            namespace: server.namespace,
            tool,
          });
        }
      }
    }

    return result;
  }

  getConnectedNamespacesSummary(workspaceId = "default"): Array<{
    namespace: string;
    name: string;
    toolCount: number;
  }> {
    const summary: Array<{
      namespace: string;
      name: string;
      toolCount: number;
    }> = [];

    for (const server of this.db.listServers(workspaceId)) {
      if (!server.enabled) continue;
      const session = this.sessions.get(server.id);
      if (!session || session.status !== "connected") continue;

      const tools = this.buildDiscoveredTools(server, session, workspaceId);
      const enabledCount = tools.filter((t) => t.enabled).length;
      summary.push({
        namespace: server.namespace,
        name: server.name,
        toolCount: enabledCount,
      });
    }

    return summary;
  }

  async invokeUpstreamTool(
    namespace: string,
    toolName: string,
    args: Record<string, unknown>,
    workspaceId = "default"
  ): Promise<unknown> {
    const server = this.db.getServerByNamespace(namespace, workspaceId);
    if (!server || !server.enabled) {
      throw new Error(
        `MCP namespace "${namespace}" is not connected or enabled. Call search({}) to see connected namespaces.`
      );
    }

    const session = this.sessions.get(server.id);
    if (!session || session.status !== "connected" || !session.client) {
      throw new Error(
        `MCP server "${server.name}" (${namespace}) is currently ${session?.status ?? "disconnected"}.`
      );
    }

    const tools = this.buildDiscoveredTools(server, session, workspaceId);
    const found = tools.find((t) => t.name === toolName);
    if (!found) {
      throw new Error(
        `Tool "${toolName}" does not exist on namespace "${namespace}". Use search({ namespace: "${namespace}" }) to list available tools.`
      );
    }
    if (!found.enabled) {
      throw new Error(
        `Tool "${namespace}.${toolName}" has been disabled by the administrator.`
      );
    }

    const response = await session.client.callTool({
      name: toolName,
      arguments: args,
    });

    if (response.isError) {
      const errText = extractTextFromContent(response.content);
      throw new Error(errText || `Tool ${namespace}.${toolName} returned an error`);
    }

    if (
      "structuredContent" in response &&
      response.structuredContent !== undefined
    ) {
      return response.structuredContent;
    }

    return unwrapMcpContent(response.content);
  }

  // --- High-level Code Mode entrypoints (with Call Inspector logging) ---

  searchTools(
    input: SearchToolsInput = {},
    source: "mcp" | "playground" = "mcp",
    workspaceId = "default"
  ): SearchToolsResult {
    const started = Date.now();
    const res = searchCatalogTools(this, input, workspaceId);
    const entry: CallLogEntry = {
      id: crypto.randomUUID(),
      workspaceId,
      timestamp: new Date().toISOString(),
      kind: "search",
      parentId: null,
      source,
      namespace: input.namespace ?? null,
      toolName: "search",
      inputSummary: summarizeValue(input),
      outputSummary: `${res.items.length} tools returned (${res.total} matched)`,
      durationMs: Date.now() - started,
      status: "ok",
      error: null,
      logs: [],
    };
    this.db.appendCallLog(entry);
    this.emitEvent({ type: "call_log", entry });
    return res;
  }

  async executeCode(
    code: string,
    source: "mcp" | "playground" = "mcp",
    timeoutMs = 60_000,
    workspaceId = "default"
  ): Promise<ExecuteCodeResult> {
    const parentId = crypto.randomUUID();
    const res = await executeCodeInSandbox(this, code, {
      timeoutMs,
      workspaceId,
      onSubCall: (sub) => {
        const subEntry: CallLogEntry = {
          id: crypto.randomUUID(),
          workspaceId,
          timestamp: new Date().toISOString(),
          kind: "upstream_tool",
          parentId,
          source,
          namespace: sub.namespace,
          toolName: sub.toolName,
          inputSummary: summarizeValue(sub.args),
          outputSummary:
            sub.status === "ok"
              ? (sub.resultPreview ?? "")
              : (sub.error ?? "Error"),
          durationMs: sub.durationMs,
          status: sub.status,
          error: sub.error ?? null,
          logs: [],
        };
        this.db.appendCallLog(subEntry);
        this.emitEvent({ type: "call_log", entry: subEntry });
      },
    });

    const parentEntry: CallLogEntry = {
      id: parentId,
      workspaceId,
      timestamp: new Date().toISOString(),
      kind: "execute",
      parentId: null,
      source,
      namespace: null,
      toolName: "execute",
      inputSummary: summarizeValue(code, 600),
      outputSummary: res.ok
        ? summarizeValue(res.result)
        : (res.error ?? "Execution failed"),
      durationMs: res.durationMs,
      status: res.ok ? "ok" : "error",
      error: res.error ?? null,
      logs: res.logs,
    };
    this.db.appendCallLog(parentEntry);
    this.emitEvent({ type: "call_log", entry: parentEntry });

    return res;
  }

  buildDynamicInstructions(workspaceId = "default"): string {
    const namespaces = this.getConnectedNamespacesSummary(workspaceId);
    const enabledTools = this.getEnabledTools(workspaceId);

    if (namespaces.length === 0) {
      return [
        "Roxy MCP Hub (Code Mode): No upstream MCP servers are currently connected.",
        "Add or enable MCP servers in the Roxy Admin Panel, then use `search` and `execute`.",
      ].join("\n");
    }

    const nsLines = namespaces.map((ns) => {
      const sampleTools = enabledTools
        .filter((t) => t.namespace === ns.namespace)
        .slice(0, 3)
        .map((t) => t.tool.callExpression);
      const preview =
        sampleTools.length > 0 ? ` — e.g. ${sampleTools.join(", ")}` : "";
      return `- ${ns.namespace} (${ns.toolCount} tools)${preview}`;
    });

    return [
      "Roxy MCP Hub exposes connected MCP servers via Code Mode (`search` + `execute`).",
      "1. Call `search({ query, namespace })` to discover tool signatures and exact `tools.<namespace>.<tool>` paths.",
      "2. Call `execute({ code })` to run JavaScript in an isolated sandbox using `await tools.<namespace>.<tool>(args)`. Run independent calls concurrently with `Promise.allSettled` and `return` a concise result.",
      "",
      "Connected MCP namespaces:",
      ...nsLines,
    ].join("\n");
  }

  buildDownstreamToolDefinitions(workspaceId = "default") {
    const namespaces = this.getConnectedNamespacesSummary(workspaceId);
    const nsSummary =
      namespaces.length > 0
        ? namespaces
            .map((ns) => `${ns.namespace} (${ns.toolCount} tools)`)
            .join(", ")
        : "none currently connected";

    return [
      {
        name: "search",
        description: [
          "Search across all connected MCP servers in Roxy and retrieve compact TypeScript signatures and exact call paths for use in `execute`.",
          `Connected MCP namespaces: ${nsSummary}.`,
          "Omit `query` to browse all enabled tools, or filter by `query` and/or `namespace`.",
        ].join(" "),
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description:
                "Keywords to match against tool names, namespaces, or descriptions.",
            },
            namespace: {
              type: "string",
              description: "Optional MCP server namespace to filter tools by.",
            },
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              description: "Maximum number of tools to return (default: 20).",
            },
            offset: {
              type: "integer",
              minimum: 0,
              description: "Pagination offset (default: 0).",
            },
          },
        },
      },
      {
        name: "execute",
        description: [
          "Run JavaScript in Roxy's confined Code Mode sandbox to call connected MCP tools.",
          "Inside `code`, call tools using exact paths from `search`, e.g. `await tools.github.list_issues({ ... })` or `await tools[\"my-mcp\"][\"tool-name\"]({ ... })`.",
          "`search({ query, namespace })` and `console.log(...)` are also available inside `code`.",
          "Await every call whose result matters, run independent calls concurrently with `Promise.allSettled`, and `return` a concise result.",
        ].join(" "),
        inputSchema: {
          type: "object",
          properties: {
            code: {
              type: "string",
              description:
                "JavaScript code to execute in the isolated Code Mode runtime.",
            },
          },
          required: ["code"],
        },
      },
    ];
  }

  getContextStats(workspaceId = "default"): ContextStats {
    const enabledTools = this.getEnabledTools(workspaceId);

    // 1. Without Code Mode: every enabled MCP tool schema is injected directly into LLM context
    let withoutCodeModeTokens = 0;
    for (const { namespace, tool } of enabledTools) {
      const rawDef = JSON.stringify({
        name: `${namespace}__${tool.name}`,
        description: tool.description,
        inputSchema: tool.inputSchema,
      });
      withoutCodeModeTokens += estimateTokens(rawDef) + 8;
    }

    // 2. With Roxy Code Mode: only `search` + `execute` schemas + compact server instructions
    const downstreamTools = this.buildDownstreamToolDefinitions(workspaceId);
    const instructions = this.buildDynamicInstructions(workspaceId);
    let withCodeModeTokens = estimateTokens(instructions);
    for (const toolDef of downstreamTools) {
      withCodeModeTokens += estimateTokens(JSON.stringify(toolDef)) + 8;
    }

    const savedTokens = Math.max(0, withoutCodeModeTokens - withCodeModeTokens);
    const savingsPercent =
      withoutCodeModeTokens > withCodeModeTokens
        ? Math.round(
            ((withoutCodeModeTokens - withCodeModeTokens) /
              withoutCodeModeTokens) *
              1000
          ) / 10
        : 0;

    return {
      withoutCodeModeTokens,
      withCodeModeTokens,
      savedTokens,
      savingsPercent,
    };
  }

  private shutdownPromise: Promise<void> | null = null;

  async shutdown(): Promise<void> {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }
    this.shutdownPromise = (async () => {
      const ids = [...this.sessions.keys()];
      await Promise.allSettled(ids.map((id) => this.disconnectServer(id)));
      this.db.close();
    })();
    return this.shutdownPromise;
  }
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  const byteLength = Buffer.byteLength(text, "utf8");
  return Math.ceil(byteLength / 3.75);
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (item && typeof item === "object" && "text" in item) {
        return String((item as { text: unknown }).text);
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function unwrapMcpContent(content: unknown): unknown {
  if (!Array.isArray(content) || content.length === 0) {
    return null;
  }

  if (
    content.length === 1 &&
    content[0] &&
    typeof content[0] === "object" &&
    (content[0] as { type?: string }).type === "text" &&
    typeof (content[0] as { text?: unknown }).text === "string"
  ) {
    const rawText = (content[0] as { text: string }).text;
    const trimmed = rawText.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return rawText;
      }
    }
    return rawText;
  }

  const allText = content.every(
    (c) => c && typeof c === "object" && (c as { type?: string }).type === "text"
  );
  if (allText) {
    return extractTextFromContent(content);
  }

  return content;
}
