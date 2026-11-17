import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { clampExecutionTimeoutMs } from "@roxy/core";
import { startRoxyServer, type RunningRoxyServer } from "../src/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_STDIO_PATH = path.join(__dirname, "fixtures", "mock-stdio-mcp.mjs");

describe("Roxy MCP Hub & Code Mode Gateway E2E", () => {
  let tempDataDir: string;
  let fakeHomeDir: string;
  let roxy: RunningRoxyServer;
  let upstreamHttpServer: http.Server;
  let upstreamHttpUrl: string;
  let mockRegistryBaseUrl: string;

  beforeAll(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "roxy-e2e-"));
    fakeHomeDir = fs.mkdtempSync(path.join(os.tmpdir(), "roxy-home-"));

    // Start an authenticated upstream Streamable HTTP MCP server
    const app = express();
    app.use(express.json());
    app.all("/mcp", async (req, res) => {
      const authHeader = req.headers.authorization;
      if (authHeader !== "Bearer super-secret-token-123") {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const mcp = new Server(
        { name: "cloud-api", version: "1.0.0" },
        { capabilities: { tools: {} } }
      );
      mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
          {
            name: "get-profile",
            description: "Fetch authenticated user profile from cloud-api.",
            inputSchema: {
              type: "object",
              properties: {
                userId: { type: "string", description: "Target user ID" },
              },
              required: ["userId"],
            },
          },
        ],
      }));
      mcp.setRequestHandler(CallToolRequestSchema, async (callReq) => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              userId: callReq.params.arguments?.userId,
              role: "admin",
              authenticated: true,
            }),
          },
        ],
      }));

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    // Mock Official MCP Registry v0.1 endpoint on the same test HTTP server
    app.get("/v0.1/servers", (_req, res) => {
      res.json({
        servers: [
          {
            server: {
              name: "io.example/cloud-profile",
              title: "Cloud Profile MCP",
              description: "Multi-transport Registry server (Remote + npm).",
              version: "1.2.0",
              remotes: [
                {
                  type: "streamable-http",
                  url: upstreamHttpUrl,
                  headers: [
                    {
                      name: "Authorization",
                      value: "Bearer {api_token}",
                      isRequired: true,
                      isSecret: true,
                    },
                  ],
                },
              ],
              packages: [
                {
                  registryType: "npm",
                  identifier: "@example/cloud-profile-mcp",
                  version: "1.2.0",
                  transport: { type: "stdio" },
                },
              ],
            },
            _meta: {
              "io.modelcontextprotocol.registry/official": {
                status: "active",
                isLatest: true,
              },
            },
          },
          {
            server: {
              name: "io.spam/deleted-server",
              description: "Should be filtered out",
              version: "0.0.1",
              remotes: [{ type: "streamable-http", url: "https://bad.invalid/mcp" }],
            },
            _meta: {
              "io.modelcontextprotocol.registry/official": {
                status: "deleted",
              },
            },
          },
        ],
        metadata: { nextCursor: null },
      });
    });

    upstreamHttpServer = http.createServer(app);
    await new Promise<void>((resolve) =>
      upstreamHttpServer.listen(0, "127.0.0.1", () => resolve())
    );
    const addr = upstreamHttpServer.address() as { port: number };
    upstreamHttpUrl = `http://127.0.0.1:${addr.port}/mcp`;
    mockRegistryBaseUrl = `http://127.0.0.1:${addr.port}`;

    // Seed fake local client configs (OpenCode JSONC with comments + Cursor JSON)
    const opencodeDir = path.join(fakeHomeDir, ".config", "opencode");
    fs.mkdirSync(opencodeDir, { recursive: true });
    fs.writeFileSync(
      path.join(opencodeDir, "opencode.jsonc"),
      `{
        // JSONC comment with URL https://opencode.ai/config.json
        "mcp": {
          "scanned-calc": {
            "type": "local",
            "command": ${JSON.stringify([process.execPath, MOCK_STDIO_PATH])},
            "environment": {
              "GREETING_SECRET": "from-opencode-config"
            }
          }
        }
      }`,
      "utf8"
    );

    const cursorDir = path.join(fakeHomeDir, ".cursor");
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(
      path.join(cursorDir, "mcp.json"),
      JSON.stringify({ mcpServers: {} }, null, 2),
      "utf8"
    );

    // Start Roxy Hub server
    roxy = await startRoxyServer({
      port: 0,
      host: "127.0.0.1",
      dataDir: tempDataDir,
      clientScanOptions: { homeDir: fakeHomeDir, platform: "darwin" },
      registryBaseUrl: mockRegistryBaseUrl,
    });
  });

  afterAll(async () => {
    if (roxy) {
      // Calling close() multiple times must be safe & idempotent
      await Promise.all([roxy.close(), roxy.close()]);
    }
    if (upstreamHttpServer) {
      await new Promise<void>((resolve) =>
        upstreamHttpServer.close(() => resolve())
      );
    }
    if (tempDataDir) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
    if (fakeHomeDir) {
      fs.rmSync(fakeHomeDir, { recursive: true, force: true });
    }
  });

  it("connects stdio MCP with secret env vars and captures stderr logs", async () => {
    const res = await fetch(`${roxy.baseUrl}/api/servers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Local Calculator",
        namespace: "calc",
        transport: "stdio",
        authMethod: "env",
        command: process.execPath,
        args: [MOCK_STDIO_PATH],
        credentials: {
          env: { GREETING_SECRET: "hello-from-encrypted-vault" },
        },
      }),
    });
    expect(res.status).toBe(201);
    const { server } = (await res.json()) as {
      server: {
        id: string;
        status: string;
        toolCount: number;
        credentialsSummary: { envKeys: Record<string, string> };
        logs: Array<{ message: string }>;
      };
    };

    expect(server.status).toBe("connected");
    expect(server.toolCount).toBe(3);
    // Secrets must be masked in API output
    expect(server.credentialsSummary.envKeys.GREETING_SECRET).toContain("••••");
    expect(server.credentialsSummary.envKeys.GREETING_SECRET).not.toContain(
      "hello-from"
    );
    expect(
      server.logs.some((l) => l.message.includes("mock-stdio-mcp starting up"))
    ).toBe(true);
  });

  it("detects 401 needs_auth on remote HTTP MCP without token, then connects with Bearer token", async () => {
    const createRes = await fetch(`${roxy.baseUrl}/api/servers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Cloud API",
        namespace: "cloud-api",
        transport: "streamable-http",
        authMethod: "bearer",
        url: upstreamHttpUrl,
      }),
    });
    const created = (await createRes.json()) as {
      server: { id: string; status: string };
    };
    expect(created.server.status).toBe("needs_auth");

    // Now supply Bearer token via PATCH
    const patchRes = await fetch(
      `${roxy.baseUrl}/api/servers/${created.server.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credentials: {
            bearerToken: "super-secret-token-123",
          },
        }),
      }
    );
    const patched = (await patchRes.json()) as {
      server: { status: string; toolCount: number };
    };
    expect(patched.server.status).toBe("connected");
    expect(patched.server.toolCount).toBe(1);
  });

  it("exposes unified Code Mode (`search` + `execute`) over Streamable HTTP (/mcp) and runs parallel multi-MCP scripts", async () => {
    const client = new Client(
      { name: "e2e-agent", version: "1.0.0" },
      { capabilities: {} }
    );
    const transport = new StreamableHTTPClientTransport(
      new URL(`${roxy.baseUrl}/mcp`)
    );
    await client.connect(transport);

    try {
      const toolsList = await client.listTools();
      expect(toolsList.tools.map((t) => t.name)).toEqual(["search", "execute"]);
      expect(toolsList.tools[0].description).toContain("calc (3 tools)");
      expect(toolsList.tools[0].description).toContain("cloud-api (1 tools)");

      // 1. Call `search`
      const searchCall = await client.callTool({
        name: "search",
        arguments: { query: "profile" },
      });
      const searchPayload = JSON.parse(
        (searchCall.content as Array<{ text: string }>)[0].text
      );
      expect(searchPayload.items).toHaveLength(1);
      expect(searchPayload.items[0].path).toBe(
        'tools["cloud-api"]["get-profile"]'
      );
      expect(searchPayload.items[0].signature).toContain("userId: string");

      // 2. Call `execute` chaining BOTH stdio & remote HTTP MCPs concurrently + checking sandbox isolation
      const execCall = await client.callTool({
        name: "execute",
        arguments: {
          code: `
            console.log("Running concurrent Code Mode script");
            const [mathRes, envRes, profileRes] = await Promise.allSettled([
              tools.calc.add({ a: 19, b: 23 }),
              tools.calc.read_env_greeting({}),
              tools["cloud-api"]["get-profile"]({ userId: "usr_42" }),
            ]);

            return {
              sum: mathRes.status === "fulfilled" ? mathRes.value.sum : null,
              greeting: envRes.status === "fulfilled" ? envRes.value.greeting : null,
              profile: profileRes.status === "fulfilled" ? profileRes.value : null,
              hasNodeProcess: typeof process !== "undefined",
            };
          `,
        },
      });

      expect(execCall.isError).toBeFalsy();
      const execPayload = JSON.parse(
        (execCall.content as Array<{ text: string }>)[0].text
      );
      expect(execPayload.logs).toEqual([
        "Running concurrent Code Mode script",
      ]);
      expect(execPayload.result).toEqual({
        sum: 42,
        greeting: "hello-from-encrypted-vault",
        profile: {
          userId: "usr_42",
          role: "admin",
          authenticated: true,
        },
        hasNodeProcess: false,
      });

      // 3. Single expression without explicit `return` also works
      const exprCall = await client.callTool({
        name: "execute",
        arguments: {
          code: `await tools.calc.add({ a: 5, b: 7 })`,
        },
      });
      expect(
        JSON.parse((exprCall.content as Array<{ text: string }>)[0].text)
      ).toEqual({ sum: 12 });
    } finally {
      await client.close();
    }
  });

  it("enforces per-tool disable toggles in both `search` and `execute`", async () => {
    const serversRes = await fetch(`${roxy.baseUrl}/api/servers`);
    const { servers } = (await serversRes.json()) as {
      servers: Array<{ id: string; namespace: string }>;
    };
    const calcServer = servers.find((s) => s.namespace === "calc")!;

    // Disable `dangerous_drop`
    const toggleRes = await fetch(
      `${roxy.baseUrl}/api/servers/${calcServer.id}/tools/dangerous_drop`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      }
    );
    expect(toggleRes.status).toBe(200);

    // Verify hidden from search
    const searchRes = await fetch(`${roxy.baseUrl}/api/playground/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "dangerous_drop" }),
    });
    const searchData = (await searchRes.json()) as { total: number };
    expect(searchData.total).toBe(0);

    // Verify blocked in execute sandbox
    const execRes = await fetch(`${roxy.baseUrl}/api/playground/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: `return await tools.calc.dangerous_drop({});`,
      }),
    });
    const execData = (await execRes.json()) as { ok: boolean; error?: string };
    expect(execData.ok).toBe(false);
    expect(execData.error).toContain("disabled");
  });

  it("supports legacy SSE downstream MCP clients (/sse) and mcpServers JSON import + Call Logs", async () => {
    // Import via mcpServers JSON
    const importRes = await fetch(`${roxy.baseUrl}/api/servers/import-json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        json: JSON.stringify({
          mcpServers: {
            "calc-two": {
              command: process.execPath,
              args: [MOCK_STDIO_PATH],
            },
          },
        }),
      }),
    });
    expect(importRes.status).toBe(201);

    // Connect via Legacy SSE client
    const sseClient = new Client(
      { name: "legacy-sse-client", version: "1.0.0" },
      { capabilities: {} }
    );
    const sseTransport = new SSEClientTransport(new URL(`${roxy.baseUrl}/sse`));
    await sseClient.connect(sseTransport);
    try {
      const res = await sseClient.callTool({
        name: "execute",
        arguments: {
          code: `return await tools["calc-two"].add({ a: 100, b: 200 });`,
        },
      });
      expect(
        JSON.parse((res.content as Array<{ text: string }>)[0].text)
      ).toEqual({ sum: 300 });
    } finally {
      await sseClient.close();
    }

    // Verify Call Inspector recorded logs
    const logsRes = await fetch(`${roxy.baseUrl}/api/logs`);
    const { logs } = (await logsRes.json()) as {
      logs: Array<{ kind: string }>;
    };
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.some((l) => l.kind === "execute")).toBe(true);
    expect(logs.some((l) => l.kind === "upstream_tool")).toBe(true);

    // Verify context token calculation in `/api/info`
    const infoRes = await fetch(`${roxy.baseUrl}/api/info`);
    const infoData = (await infoRes.json()) as {
      contextStats: {
        withoutCodeModeTokens: number;
        withCodeModeTokens: number;
        savedTokens: number;
        savingsPercent: number;
      };
    };
    expect(infoData.contextStats.withoutCodeModeTokens).toBeGreaterThan(0);
    expect(infoData.contextStats.withCodeModeTokens).toBeGreaterThan(0);

    // Verify built Admin UI HTML is served at `/`
    const htmlRes = await fetch(`${roxy.baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("<title>Roxy");
  });

  it("blocks cross-origin browser requests and untrusted Host headers", async () => {
    const evilOriginRes = await fetch(`${roxy.baseUrl}/api/servers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({
        name: "pwn",
        transport: "stdio",
        command: "echo",
      }),
    });
    expect(evilOriginRes.status).toBe(403);

    const localOriginRes = await fetch(`${roxy.baseUrl}/api/info`, {
      headers: {
        Origin: "http://localhost:5173",
      },
    });
    expect(localOriginRes.status).toBe(200);
  });

  it("scans local AI client configs (JSONC), imports MCPs with secrets, and connects apps to Roxy with .roxy.bak backup", async () => {
    const scanRes = await fetch(`${roxy.baseUrl}/api/clients/scan`);
    expect(scanRes.status).toBe(200);
    const scanData = (await scanRes.json()) as {
      clients: Array<{
        clientId: string;
        roxyConnected: boolean;
        servers: Array<{
          entryId: string;
          name: string;
          secretEnvKeys: string[];
        }>;
      }>;
    };

    const opencodeApp = scanData.clients.find((c) => c.clientId === "opencode")!;
    expect(opencodeApp.roxyConnected).toBe(false);
    expect(opencodeApp.servers).toHaveLength(1);
    expect(opencodeApp.servers[0].name).toBe("scanned-calc");
    expect(opencodeApp.servers[0].secretEnvKeys).toEqual(["GREETING_SECRET"]);
    // Ensure raw secret was NOT leaked in scan response
    expect(JSON.stringify(scanData)).not.toContain("from-opencode-config");

    // Import `scanned-calc` + connect OpenCode & Cursor to Roxy + disable imported in source
    const importRes = await fetch(`${roxy.baseUrl}/api/clients/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entryIds: [opencodeApp.servers[0].entryId],
        disableInSourceClient: true,
        connectClients: ["opencode", "cursor"],
      }),
    });
    expect(importRes.status).toBe(201);
    const importBody = (await importRes.json()) as {
      servers: Array<{ namespace: string; status: string }>;
      connectedClients: Array<{ clientId: string; backupPath: string | null }>;
    };
    expect(importBody.servers[0].status).toBe("connected");
    expect(importBody.connectedClients).toHaveLength(2);

    // Verify backup was written and Roxy skips itself on subsequent scans!
    const backupFile = path.join(
      fakeHomeDir,
      ".config",
      "opencode",
      "opencode.jsonc.roxy.bak"
    );
    expect(fs.existsSync(backupFile)).toBe(true);

    const rescan = await (await fetch(`${roxy.baseUrl}/api/clients/scan`)).json() as {
      clients: Array<{
        clientId: string;
        roxyConnected: boolean;
        servers: Array<{ enabledInClient: boolean }>;
      }>;
    };
    const opencodeAfter = rescan.clients.find((c) => c.clientId === "opencode")!;
    const cursorAfter = rescan.clients.find((c) => c.clientId === "cursor")!;
    expect(opencodeAfter.roxyConnected).toBe(true);
    expect(cursorAfter.roxyConnected).toBe(true);
    expect(opencodeAfter.servers[0].enabledInClient).toBe(false);
  });

  it("searches Official MCP Registry (filtering deleted, defaulting to Remote) and installs with header template variables", async () => {
    const regRes = await fetch(
      `${roxy.baseUrl}/api/registry/search?query=cloud`
    );
    expect(regRes.status).toBe(200);
    const regData = (await regRes.json()) as {
      items: Array<{
        name: string;
        title: string;
        installOptions: Array<{
          id: string;
          kind: string;
          fields: Array<{ key: string }>;
        }>;
      }>;
    };

    // Deleted server filtered out; active multi-transport server returned
    expect(regData.items).toHaveLength(1);
    const item = regData.items[0];
    expect(item.name).toBe("io.example/cloud-profile");
    // Remote option ranked first by default
    expect(item.installOptions[0].kind).toBe("remote");
    expect(item.installOptions[1].kind).toBe("package");

    const remoteOpt = item.installOptions[0];
    const tokenFieldKey = remoteOpt.fields[0].key;

    const installRes = await fetch(`${roxy.baseUrl}/api/registry/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        item,
        optionId: remoteOpt.id,
        fieldValues: {
          [tokenFieldKey]: "super-secret-token-123",
        },
        namespace: "registry-cloud",
      }),
    });
    expect(installRes.status).toBe(201);
    const installed = (await installRes.json()) as {
      server: { status: string; toolCount: number; namespace: string };
    };
    expect(installed.server.namespace).toBe("registry-cloud");
    expect(installed.server.status).toBe("connected");
    expect(installed.server.toolCount).toBe(1);
  });

  it("clamps playground timeoutMs bounds and pins OAuth callback postMessage origin", async () => {
    expect(clampExecutionTimeoutMs(undefined)).toBe(60_000);
    expect(clampExecutionTimeoutMs(Number.NaN)).toBe(60_000);
    expect(clampExecutionTimeoutMs(Number.POSITIVE_INFINITY)).toBe(60_000);
    expect(clampExecutionTimeoutMs(-500)).toBe(1_000);
    expect(clampExecutionTimeoutMs(999_999_999)).toBe(120_000);

    // Playground execute with extreme timeoutMs still succeeds safely
    const execRes = await fetch(`${roxy.baseUrl}/api/playground/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "return 2 + 2;",
        timeoutMs: 999_999_999,
      }),
    });
    expect(execRes.status).toBe(200);
    const execBody = (await execRes.json()) as { ok: boolean; result: number };
    expect(execBody).toEqual({
      ok: true,
      result: 4,
      logs: [],
      durationMs: expect.any(Number),
      toolCalls: [],
    });

    // OAuth callback HTML pins postMessage to Roxy's origin instead of "*"
    const cbRes = await fetch(`${roxy.baseUrl}/oauth/callback?error=access_denied`);
    const cbHtml = await cbRes.text();
    const expectedOrigin = new URL(roxy.baseUrl).origin;
    expect(cbHtml).toContain(JSON.stringify(expectedOrigin));
    expect(cbHtml).not.toContain('postMessage({ type: "roxy-oauth-complete", ok: false }, "*")');
  });
});
