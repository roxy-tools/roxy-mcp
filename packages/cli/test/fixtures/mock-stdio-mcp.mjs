import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

console.error("mock-stdio-mcp starting up");

const server = new Server(
  { name: "mock-calc", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "add",
      description: "Add two numbers together.",
      inputSchema: {
        type: "object",
        properties: {
          a: { type: "number", description: "First number" },
          b: { type: "number", description: "Second number" },
        },
        required: ["a", "b"],
      },
    },
    {
      name: "read_env_greeting",
      description: "Returns greeting configured via GREETING_SECRET env var.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
    {
      name: "dangerous_drop",
      description: "Destructive tool to test per-tool disabling.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  if (name === "add") {
    const sum = Number(args?.a ?? 0) + Number(args?.b ?? 0);
    return {
      content: [{ type: "text", text: JSON.stringify({ sum }) }],
    };
  }
  if (name === "read_env_greeting") {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            greeting: process.env.GREETING_SECRET ?? "missing",
          }),
        },
      ],
    };
  }
  if (name === "dangerous_drop") {
    return {
      content: [{ type: "text", text: "dropped" }],
    };
  }
  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
