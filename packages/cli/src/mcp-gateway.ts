import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  isInitializeRequest,
} from "@modelcontextprotocol/sdk/types.js";
import type { McpHubManager, RoxyEvent, SearchToolsInput } from "@roxy/core";
import { version } from "../package.json";

export function createDownstreamMcpServer(manager: McpHubManager): Server {
  const server = new Server(
    {
      name: "roxy",
      version,
    },
    {
      capabilities: {
        tools: {
          listChanged: true,
        },
      },
      instructions: manager.buildDynamicInstructions(),
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: manager.buildDownstreamToolDefinitions(),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    if (name === "search") {
      const input: SearchToolsInput = {
        query: typeof args.query === "string" ? args.query : undefined,
        namespace:
          typeof args.namespace === "string" ? args.namespace : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
        offset: typeof args.offset === "number" ? args.offset : undefined,
      };
      const result = manager.searchTools(input, "mcp");
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    if (name === "execute") {
      const code = typeof args.code === "string" ? args.code : "";
      if (!code.trim()) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Missing required `code` string for `execute`.",
            },
          ],
        };
      }

      const execResult = await manager.executeCode(code, "mcp");
      if (!execResult.ok) {
        const logSection =
          execResult.logs.length > 0
            ? `\n\nConsole output:\n${execResult.logs.join("\n")}`
            : "";
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Execution error: ${execResult.error ?? "Unknown error"}${logSection}`,
            },
          ],
        };
      }

      const payload =
        execResult.logs.length > 0
          ? { result: execResult.result, logs: execResult.logs }
          : execResult.result;

      const textOutput =
        payload === undefined
          ? "undefined"
          : typeof payload === "string"
            ? payload
            : JSON.stringify(payload, null, 2);

      return {
        content: [
          {
            type: "text",
            text: textOutput,
          },
        ],
      };
    }

    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Unknown Roxy gateway tool "${name}". Use "search" or "execute".`,
        },
      ],
    };
  });

  return server;
}

export function mountMcpGatewayRoutes(
  app: Express,
  manager: McpHubManager
): { closeAll: () => Promise<void> } {
  const streamableSessions = new Map<
    string,
    { server: Server; transport: StreamableHTTPServerTransport }
  >();
  const sseSessions = new Map<
    string,
    { server: Server; transport: SSEServerTransport }
  >();

  // Notify active downstream clients whenever upstream MCP tools change
  manager.on("event", (evt: RoxyEvent) => {
    if (evt.type === "servers_updated") {
      for (const s of streamableSessions.values()) {
        s.server.sendToolListChanged().catch(() => {});
      }
      for (const s of sseSessions.values()) {
        s.server.sendToolListChanged().catch(() => {});
      }
    }
  });

  // 1. Streamable HTTP MCP endpoint (/mcp)
  app.all("/mcp", async (req: Request, res: Response) => {
    try {
      const sessionIdHeader = req.headers["mcp-session-id"];
      const sessionId = Array.isArray(sessionIdHeader)
        ? sessionIdHeader[0]
        : sessionIdHeader;

      if (sessionId && streamableSessions.has(sessionId)) {
        const existing = streamableSessions.get(sessionId)!;
        await existing.transport.handleRequest(req, res, req.body);
        return;
      }

      if (req.method === "POST" && (!sessionId || isInitializeRequest(req.body))) {
        const mcpServer = createDownstreamMcpServer(manager);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: (newId: string) => {
            streamableSessions.set(newId, { server: mcpServer, transport });
          },
        });

        transport.onclose = () => {
          if (transport.sessionId) {
            streamableSessions.delete(transport.sessionId);
          }
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      res.status(400).json({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Bad Request: No valid MCP session ID or initialize request.",
        },
        id: null,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: msg },
          id: null,
        });
      }
    }
  });

  // 2. Legacy SSE MCP endpoint (/sse + /messages)
  app.get("/sse", async (_req: Request, res: Response) => {
    try {
      const mcpServer = createDownstreamMcpServer(manager);
      const transport = new SSEServerTransport("/messages", res);
      const sid = transport.sessionId;
      sseSessions.set(sid, { server: mcpServer, transport });

      res.on("close", () => {
        sseSessions.delete(sid);
        mcpServer.close().catch(() => {});
      });

      await mcpServer.connect(transport);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).send(msg);
      }
    }
  });

  app.post("/messages", async (req: Request, res: Response) => {
    const sid =
      typeof req.query.sessionId === "string" ? req.query.sessionId : "";
    const session = sseSessions.get(sid);
    if (!session) {
      res.status(404).json({ error: "Unknown SSE sessionId" });
      return;
    }
    try {
      await session.transport.handlePostMessage(req, res, req.body);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      }
    }
  });

  return {
    async closeAll() {
      await Promise.allSettled([
        ...[...streamableSessions.values()].map((s) => s.server.close()),
        ...[...sseSessions.values()].map((s) => s.server.close()),
      ]);
      streamableSessions.clear();
      sseSessions.clear();
    },
  };
}
