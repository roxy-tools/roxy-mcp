import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express, { type Request, type Response } from "express";
import { version } from "../package.json";
import {
  McpHubManager,
  buildServerInputFromRegistryOption,
  clampExecutionTimeoutMs,
  connectClientAppToRoxy,
  resolveSelectedClientEntries,
  scanLocalClientConfigs,
  searchOfficialMcpRegistry,
  updateClientAppConfig,
  type ClientConfigScanOptions,
  type McpServerState,
  type RegistryServerItem,
  type RoxyEvent,
  type SupportedClientId,
} from "@roxy/core";
import { mountMcpGatewayRoutes } from "./mcp-gateway.js";

export interface StartRoxyServerOptions {
  port: number;
  host?: string;
  dataDir: string;
  publicBaseUrl?: string;
  secretKey?: string;
  autoConnect?: boolean;
  clientScanOptions?: ClientConfigScanOptions;
  registryBaseUrl?: string;
}

export interface RunningRoxyServer {
  port: number;
  host: string;
  baseUrl: string;
  manager: McpHubManager;
  close: () => Promise<void>;
}

export async function startRoxyServer(
  options: StartRoxyServerOptions
): Promise<RunningRoxyServer> {
  const host = options.host ?? "127.0.0.1";
  const initialBaseUrl =
    options.publicBaseUrl ??
    `http://${host === "0.0.0.0" ? "localhost" : host}:${options.port}`;

  const manager = new McpHubManager({
    dataDir: options.dataDir,
    publicBaseUrl: initialBaseUrl,
    secretKey: options.secretKey,
    clientVersion: version,
  });

  const allowedHostnames = new Set<string>([
    "localhost",
    "127.0.0.1",
    "[::1]",
    "::1",
  ]);
  if (host && host !== "0.0.0.0") {
    allowedHostnames.add(host.toLowerCase());
  }
  if (options.publicBaseUrl) {
    try {
      allowedHostnames.add(new URL(options.publicBaseUrl).hostname.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }

  const isAllowedHostname = (rawHost: string): boolean => {
    const trimmed = rawHost.trim().toLowerCase();
    if (!trimmed) return false;
    // Handle IPv6 with port like [::1]:4123
    if (trimmed.startsWith("[")) {
      const endBracket = trimmed.indexOf("]");
      const ipv6 = endBracket > 0 ? trimmed.slice(0, endBracket + 1) : trimmed;
      return allowedHostnames.has(ipv6);
    }
    const hostnameOnly = trimmed.split(":")[0];
    return allowedHostnames.has(hostnameOnly);
  };

  const isAllowedOrigin = (origin: string): boolean => {
    try {
      const parsed = new URL(origin);
      return allowedHostnames.has(parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  };

  const app = express();

  // DNS Rebinding & Cross-Origin Browser Request Protection
  app.use((req, res, next) => {
    const hostHeader = req.headers.host;
    if (hostHeader && !isAllowedHostname(hostHeader)) {
      res.status(403).json({ error: "Forbidden: invalid Host header" });
      return;
    }

    const originHeader = req.headers.origin;
    if (
      originHeader &&
      !(req.method === "GET" && req.path === "/oauth/callback") &&
      !isAllowedOrigin(originHeader)
    ) {
      res.status(403).json({ error: "Forbidden: untrusted Origin" });
      return;
    }

    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || isAllowedOrigin(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
    })
  );
  app.use(express.json({ limit: "10mb" }));

  // Mount MCP Gateway (/mcp, /sse, /messages)
  const gateway = mountMcpGatewayRoutes(app, manager);

  // --- OAuth 2.1 Callback Route ---
  app.get("/oauth/callback", async (req: Request, res: Response) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthErr =
      typeof req.query.error === "string" ? req.query.error : "";
    const targetOrigin = new URL(manager.getPublicBaseUrl()).origin;

    if (oauthErr) {
      res
        .status(400)
        .type("html")
        .send(
          renderOAuthHtml(
            false,
            `Authorization denied: ${oauthErr}`,
            targetOrigin
          )
        );
      return;
    }

    if (!code || !state) {
      res
        .status(400)
        .type("html")
        .send(
          renderOAuthHtml(
            false,
            "Missing code or state parameter.",
            targetOrigin
          )
        );
      return;
    }

    try {
      const serverState = await manager.finishOAuthCallback(code, state);
      res
        .status(200)
        .type("html")
        .send(
          renderOAuthHtml(
            true,
            `Connected to ${serverState.name} (${serverState.toolCount} tools discovered).`,
            targetOrigin
          )
        );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res
        .status(500)
        .type("html")
        .send(renderOAuthHtml(false, msg, targetOrigin));
    }
  });

  // --- Admin Panel API Routes ---

  app.get("/api/info", (_req: Request, res: Response) => {
    const baseUrl = manager.getPublicBaseUrl();
    const servers = manager.listServerStates();
    const connectedCount = servers.filter((s) => s.status === "connected").length;
    const totalTools = servers.reduce((acc, s) => acc + s.enabledToolCount, 0);

    res.json({
      name: "Roxy",
      version,
      edition: "open-source-local",
      baseUrl,
      mcpUrl: `${baseUrl}/mcp`,
      sseUrl: `${baseUrl}/sse`,
      dataDir: options.dataDir,
      binaries: manager.checkBinaries(),
      stats: {
        totalServers: servers.length,
        connectedServers: connectedCount,
        enabledTools: totalTools,
      },
      contextStats: manager.getContextStats(),
    });
  });

  // --- Official MCP Registry Endpoints ---

  app.get("/api/registry/search", async (req: Request, res: Response) => {
    try {
      const query =
        typeof req.query.query === "string" ? req.query.query : undefined;
      const cursor =
        typeof req.query.cursor === "string" ? req.query.cursor : undefined;
      const limit =
        typeof req.query.limit === "string"
          ? Math.min(50, Math.max(1, Number(req.query.limit) || 24))
          : 24;

      const result = await searchOfficialMcpRegistry({
        query,
        cursor,
        limit,
        registryBaseUrl: options.registryBaseUrl,
      });
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/registry/install", async (req: Request, res: Response) => {
    try {
      const { item, optionId, fieldValues, namespace } = req.body ?? {};
      if (!item || typeof item !== "object") {
        res.status(400).json({ error: "Missing registry server item" });
        return;
      }
      const createInput = buildServerInputFromRegistryOption(
        item as RegistryServerItem,
        typeof optionId === "string" ? optionId : "",
        (fieldValues as Record<string, string>) ?? {},
        typeof namespace === "string" ? namespace : undefined
      );
      const state = await manager.addServer(createInput);
      res.status(201).json({ server: state });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  // --- Local AI Client Auto-Detection & Connect Endpoints ---

  app.get("/api/clients/scan", (_req: Request, res: Response) => {
    try {
      const existingNs = new Set(
        manager.listServerStates().map((s) => s.namespace)
      );
      const clients = scanLocalClientConfigs(
        manager.getPublicBaseUrl(),
        existingNs,
        options.clientScanOptions
      );
      res.json({ clients });
    } catch (err: unknown) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/clients/import", async (req: Request, res: Response) => {
    try {
      const entryIds = Array.isArray(req.body?.entryIds)
        ? req.body.entryIds.filter((x: unknown): x is string => typeof x === "string")
        : [];
      const disableInSourceClient = Boolean(req.body?.disableInSourceClient);
      const connectClients = Array.isArray(req.body?.connectClients)
        ? req.body.connectClients.filter(
            (x: unknown): x is SupportedClientId => typeof x === "string"
          )
        : [];

      const baseUrl = manager.getPublicBaseUrl();
      const scanOptions = options.clientScanOptions;
      const selected = resolveSelectedClientEntries(entryIds, baseUrl, scanOptions);
      const appsToConnect = new Set<SupportedClientId>(connectClients);
      if (selected.size === 0 && appsToConnect.size === 0) {
        res.status(400).json({ error: "No selected MCP servers or clients found" });
        return;
      }
      if (appsToConnect.size > 0) {
        const supported = new Set(
          scanLocalClientConfigs(baseUrl, new Set(), scanOptions).map((app) => app.clientId)
        );
        for (const clientId of appsToConnect) {
          if (!supported.has(clientId)) throw new Error(`Unsupported client ID: ${clientId}`);
        }
      }

      const imported: McpServerState[] = [];
      const connectedEntries: typeof selected = new Map();
      let requestedDisables = 0;
      for (const [clientId, entries] of selected) {
        const ready: typeof entries = [];
        for (const entry of entries) {
          const server = await manager.importClientServer(entry.createInput);
          imported.push(server);
          if (disableInSourceClient && entry.enabledInClient) {
            requestedDisables++;
            if (server.status === "connected") ready.push(entry);
          }
        }
        if (ready.length > 0) connectedEntries.set(clientId, ready);
      }

      const backupPaths: string[] = [];
      let disabledCount = 0;
      const connectedClients: Array<{
        clientId: SupportedClientId;
        configPath: string;
        backupPath: string | null;
      }> = [];
      for (const clientId of new Set([...appsToConnect, ...connectedEntries.keys()])) {
        const connect = appsToConnect.has(clientId);
        const { configPath, backupPath, disabledCount: count } = updateClientAppConfig(
          clientId,
          baseUrl,
          { connect, disableEntries: connectedEntries.get(clientId), scanOptions }
        );
        disabledCount += count;
        if (count > 0 && backupPath) backupPaths.push(backupPath);
        if (connect) connectedClients.push({ clientId, configPath, backupPath });
      }

      res.status(201).json({
        servers: imported,
        backupPaths,
        connectedClients,
        sourceEntriesKept: requestedDisables - disabledCount,
      });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/clients/connect", (req: Request, res: Response) => {
    try {
      const clientId = req.body?.clientId as SupportedClientId | undefined;
      if (!clientId) {
        res.status(400).json({ error: "Missing clientId" });
        return;
      }
      const result = connectClientAppToRoxy(
        clientId,
        manager.getPublicBaseUrl(),
        options.clientScanOptions
      );
      res.json({ ok: true, clientId, ...result });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.get("/api/servers", (_req: Request, res: Response) => {
    res.json({
      servers: manager.listServerStates(),
    });
  });

  app.post("/api/servers", async (req: Request, res: Response) => {
    try {
      const state = await manager.addServer(req.body);
      res.status(201).json({ server: state });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/servers/import-json", async (req: Request, res: Response) => {
    try {
      const rawJson =
        typeof req.body?.json === "string"
          ? req.body.json
          : JSON.stringify(req.body ?? {});
      const servers = await manager.importMcpServersJson(rawJson);
      res.status(201).json({ servers });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.patch("/api/servers/:id", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const state = await manager.updateServer(id, req.body ?? {});
      res.json({ server: state });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.delete("/api/servers/:id", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const deleted = await manager.deleteServer(id);
      res.json({ deleted });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/servers/:id/reconnect", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const state = await manager.connectServer(id);
      res.json({ server: state });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post(
    "/api/servers/:id/tools/:toolName",
    (req: Request, res: Response) => {
      try {
        const id = String(req.params.id);
        const toolName = String(req.params.toolName);
        const enabled = Boolean(req.body?.enabled);
        const state = manager.setToolEnabled(id, toolName, enabled);
        res.json({ server: state });
      } catch (err: unknown) {
        res.status(400).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    "/api/servers/:id/oauth/start",
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id);
        const result = await manager.startOAuthFlow(id);
        res.json(result);
      } catch (err: unknown) {
        res.status(400).json({ error: errorMessage(err) });
      }
    }
  );

  // --- Playground Endpoints ---

  app.post("/api/playground/search", (req: Request, res: Response) => {
    try {
      const result = manager.searchTools(req.body ?? {}, "playground");
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post("/api/playground/execute", async (req: Request, res: Response) => {
    try {
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      const timeoutMs = clampExecutionTimeoutMs(req.body?.timeoutMs);
      const result = await manager.executeCode(code, "playground", timeoutMs);
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  // --- Call Inspector Logs + Real-time SSE ---

  app.get("/api/logs", (req: Request, res: Response) => {
    const limit =
      typeof req.query.limit === "string"
        ? Math.min(500, Math.max(1, Number(req.query.limit) || 150))
        : 150;
    res.json({ logs: manager.db.listCallLogs(limit) });
  });

  app.delete("/api/logs", (_req: Request, res: Response) => {
    manager.db.clearCallLogs();
    res.json({ cleared: true });
  });

  const eventClients = new Set<Response>();

  app.get("/api/events", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    eventClients.add(res);

    const onEvent = (evt: RoxyEvent) => {
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 20_000);

    manager.on("event", onEvent);
    req.on("close", () => {
      eventClients.delete(res);
      clearInterval(heartbeat);
      manager.off("event", onEvent);
    });
  });

  // --- Static Admin Web UI ---
  const staticDir = resolveWebStaticDir();
  if (staticDir) {
    app.use(express.static(staticDir));
    app.get("/{*splat}", (req: Request, res: Response, next) => {
      if (
        req.path.startsWith("/api/") ||
        req.path.startsWith("/mcp") ||
        req.path.startsWith("/sse") ||
        req.path.startsWith("/messages") ||
        req.path.startsWith("/oauth/")
      ) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }

  const httpServer = http.createServer(app);

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(options.port, host, () => resolve());
  });

  const addr = httpServer.address();
  const actualPort =
    addr && typeof addr === "object" ? addr.port : options.port;
  const displayHost =
    host === "0.0.0.0" || host === "127.0.0.1" ? "localhost" : host;
  const baseUrl = options.publicBaseUrl ?? `http://${displayHost}:${actualPort}`;
  manager.setPublicBaseUrl(baseUrl);

  if (options.autoConnect !== false) {
    // Connect enabled MCP servers in background so server startup is instant
    void manager.connectAllEnabled();
  }

  let closePromise: Promise<void> | null = null;

  return {
    port: actualPort,
    host,
    baseUrl,
    manager,
    async close() {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        for (const clientRes of eventClients) {
          clientRes.end();
        }
        eventClients.clear();
        await gateway.closeAll();
        await manager.shutdown();
        httpServer.closeAllConnections?.();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      })();
      return closePromise;
    },
  };
}

function resolveWebStaticDir(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "public"),
    path.resolve(currentDir, "../dist/public"),
    path.resolve(currentDir, "../../web/dist"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderOAuthHtml(
  ok: boolean,
  message: string,
  targetOrigin: string
): string {
  const color = ok ? "#10b981" : "#f43f5e";
  const title = ok ? "Authorization Complete" : "Authorization Failed";
  const serializedOrigin = JSON.stringify(targetOrigin);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Roxy — ${title}</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #09090b;
      color: #fafafa;
    }
    .card {
      max-width: 420px;
      padding: 32px;
      border-radius: 16px;
      background: #18181b;
      border: 1px solid #27272a;
      text-align: center;
    }
    .dot {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: ${color};
      display: inline-block;
      margin-bottom: 12px;
    }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; color: #a1a1aa; line-height: 1.5; margin: 0 0 20px; }
    a {
      display: inline-block;
      padding: 8px 16px;
      border-radius: 8px;
      background: #27272a;
      color: #fafafa;
      text-decoration: none;
      font-size: 13px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="dot"></div>
    <h1>${title}</h1>
    <p>${escapeHtml(message)}</p>
    <a href="/">Return to Roxy Admin</a>
  </div>
  <script>
    if (window.opener) {
      window.opener.postMessage({ type: "roxy-oauth-complete", ok: ${ok} }, ${serializedOrigin});
      if (${ok}) {
        setTimeout(() => window.close(), 1200);
      }
    }
  </script>
</body>
</html>`;
}
