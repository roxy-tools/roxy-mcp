#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import open from "open";
import { startRoxyServer } from "./server.js";

function parseArgs(argv: string[]) {
  let port = Number(process.env.ROXY_PORT || process.env.PORT || 4123);
  let host = process.env.ROXY_HOST || "127.0.0.1";
  let dataDir =
    process.env.ROXY_DATA_DIR || path.join(os.homedir(), ".roxy");
  let shouldOpen = true;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--port" || arg === "-p") {
      port = Number(argv[++i]) || port;
    } else if (arg === "--host" || arg === "-H") {
      host = argv[++i] || host;
    } else if (arg === "--data-dir" || arg === "-d") {
      dataDir = path.resolve(argv[++i] || dataDir);
    } else if (arg === "--no-open") {
      shouldOpen = false;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    }
  }

  return { port, host, dataDir, shouldOpen, help };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(`
Roxy — Local Open-Source MCP Hub with Code Mode

Usage:
  roxy [options]

Options:
  -p, --port <number>     Port to listen on (default: 4123, env: ROXY_PORT)
  -H, --host <string>     Host interface (default: 127.0.0.1, env: ROXY_HOST)
  -d, --data-dir <path>   Data directory (default: ~/.roxy, env: ROXY_DATA_DIR)
      --no-open           Do not automatically open the Admin Panel in browser
  -h, --help              Show this help message
`);
    process.exit(0);
  }

  const running = await startRoxyServer({
    port: args.port,
    host: args.host,
    dataDir: args.dataDir,
    publicBaseUrl: process.env.ROXY_PUBLIC_URL,
    secretKey: process.env.ROXY_SECRET_KEY,
  });

  console.log("");
  console.log("  ╭──────────────────────────────────────────────────────╮");
  console.log("  │  Roxy MCP Hub (Code Mode) is running!                │");
  console.log("  ╰──────────────────────────────────────────────────────╯");
  console.log(`  • Admin Panel : ${running.baseUrl}`);
  console.log(`  • MCP URL     : ${running.baseUrl}/mcp  (Streamable HTTP)`);
  console.log(`  • SSE URL     : ${running.baseUrl}/sse  (Legacy SSE)`);
  console.log(`  • Data Dir    : ${args.dataDir}`);
  console.log("");

  if (args.shouldOpen && process.env.CI !== "true") {
    open(running.baseUrl).catch(() => {});
  }

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log("\nShutting down Roxy...");
    try {
      await running.close();
    } catch {
      // ignore close errors during exit
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start Roxy:", err);
  process.exit(1);
});
