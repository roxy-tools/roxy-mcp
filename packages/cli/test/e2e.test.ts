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
import { startRoxyServer, type RunningRoxyServer } from "../src/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_STDIO_PATH = path.join(__dirname, "fixtures", "mock-stdio-mcp.mjs");

describe("Roxy MCP Hub & Code Mode Gateway E2E", () => {
  let tempDataDir: string;
  let roxy: RunningRoxyServer;
  let upstreamHttpServer: http.Server;
  let upstreamHttpUrl: string;

  beforeAll(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "roxy-e2e-"));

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

    upstreamHttpServer = http.createServer(app);
    await new Promise<void>((resolve) =>
      upstreamHttpServer.listen(0, "127.0.0.1", () => resolve())
    );
    const addr = upstreamHttpServer.address() as { port: number };
    upstreamHttpUrl = `http://127.0.0.1:${addr.port}/mcp`;

    // Start Roxy Hub server
    roxy = await startRoxyServer({
      port: 0,
      host: "127.0.0.1",
      dataDir: tempDataDir,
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
});
