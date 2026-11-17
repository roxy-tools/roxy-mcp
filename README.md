# Roxy — Open-Source MCP Hub with Code Mode

**Roxy** connects all your local (`stdio`) and remote (`streamable-http` / `sse`) MCP servers into **one single MCP endpoint** powered by **Code Mode** (`search` + `execute`) — **cutting MCP context token usage by up to 98%+**.

Instead of configuring 10+ MCP servers across every AI coding client and burning tens of thousands of tokens on every turn just to hold raw JSON tool schemas in context, connect everything once in Roxy and give your AI client a single URL:

```text
http://localhost:4123/mcp
```

---

## Why Roxy? Massive Context Window Savings

When you connect multiple MCP servers directly to an AI agent (e.g., GitHub + Sentry + Playwright + Supabase + Linear), every single tool's full JSON Schema is injected into the LLM prompt on **every message** — even when you don't use them.

Roxy replaces hundreds of verbose tool schemas with **just 2 lightweight Code Mode tools** (`search` + `execute`), and shows your live token savings directly in the Admin Panel header:

| Setup (Example: 5 MCP Servers / ~120 Tools) | Tools Loaded into Prompt | Upfront Context Cost | Multi-Tool Chaining |
| :--- | :--- | :--- | :--- |
| **Standard MCPs (Without Roxy)** | 120+ full JSON Schemas | **~45,000+ tokens** *(every turn)* | Multiple slow LLM round-trips; full raw JSON dumped into context |
| **Roxy Hub (With Code Mode)** | **2 tools** (`search` + `execute`) | **~480 tokens (~98.9% less)** | Single JS script runs calls in parallel (`Promise.allSettled`) & filters data before returning |

---

## Key Features (Local Open-Source Edition)

- **1 Unified MCP URL (`/mcp` + `/sse`)**: Works with OpenCode, Claude Code, Cursor, Claude Desktop, Windsurf, and any standard MCP client.
- **Code Mode Engine (QuickJS WASM Sandbox)**:
  - `search({ query, namespace })` — Searches enabled tools across all connected MCPs and returns compact **TypeScript signatures** generated automatically from JSON Schema.
  - `execute({ code })` — Runs LLM-written JavaScript in a confined QuickJS WASM sandbox (`64MB` memory cap, CPU interrupt timeout, zero filesystem/env access) with `await tools.<namespace>.<tool>(args)` and `Promise.allSettled` concurrency.
- **Official MCP Registry Store (`registry.modelcontextprotocol.io`)**:
  - Live-search, filter with quick-topic chips, and install thousands of remote (`streamable-http` / `sse`) and local (`npx` / `uvx` / `docker`) MCP servers directly from the Official MCP Registry.
- **Auto-Detect Local AI Apps & 1-Click Setup**:
  - Automatically scans existing MCP configs on disk (**OpenCode**, **Cursor**, **Claude Code**, **Claude Desktop**, **Windsurf**, and **VS Code**) to import your servers & credentials into Roxy in one click, and writes Roxy's `/mcp` URL back into your apps with automatic `.roxy.bak` backups.
- **Custom MCPs & `mcpServers` JSON Import**: Add any custom `stdio`, `streamable-http`, or `sse` MCP server, or paste an existing `mcpServers` JSON block.
- **Built-in Upstream Auth Vault**:
  - **Environment Variables** for `stdio` subprocesses
  - **Bearer Token / API Key & Custom Headers** for remote HTTP/SSE MCPs
  - **OAuth 2.1** (MCP OAuth discovery + Dynamic Client Registration RFC 7591 + PKCE + automatic token refresh)
  - Encrypted at rest locally in `~/.roxy/roxy.db` using `AES-256-GCM`.
- **Local Admin Panel**:
  - **Live Context Token Meter** comparing raw MCP token usage vs. Roxy Code Mode savings in real time
  - Per-server & **per-tool enable/disable** toggles
  - Built-in **Code Mode Playground** (`search` + `execute`)
  - **Live Call Inspector** streaming real-time `search`, `execute`, and upstream MCP tool calls over SSE

---

## Quickstart

### Option 1: Run from Source (Git Clone)
Requires **Node.js >= 22.5** (uses built-in `node:sqlite` — zero native C++ build tools needed).

```bash
git clone https://github.com/roxy-tools/roxy.git
cd roxy
npm install
npm run build
npm start
```

For hot-reloading development:
```bash
npm run dev
```

### Option 2: Run via CLI / `npx`
Once published to npm (`roxy-mcp`):
```bash
npx roxy-mcp
```

CLI flags:
```text
-p, --port <number>     Port to listen on (default: 4123, env: ROXY_PORT)
-H, --host <string>     Host interface (default: 127.0.0.1, env: ROXY_HOST)
-d, --data-dir <path>   Data directory (default: ~/.roxy, env: ROXY_DATA_DIR)
    --no-open           Do not automatically open browser on startup
```

### Option 3: Docker Compose
Pre-bundles Node/`npx` and Python/`uvx` so 1-click `stdio` MCPs work inside Docker out of the box:

```bash
docker compose up --build -d
```
Then open **http://localhost:4123**.

---

## Connect Your AI Client

### OpenCode (`opencode.json`)
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "roxy": {
      "type": "remote",
      "url": "http://localhost:4123/mcp",
      "enabled": true
    }
  }
}
```

### Claude Code
```bash
claude mcp add --transport http roxy http://localhost:4123/mcp
```

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "roxy": {
      "url": "http://localhost:4123/mcp"
    }
  }
}
```

---

## Contributing & License

Contributions and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Licensed under the [MIT License](LICENSE).
