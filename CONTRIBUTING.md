# Contributing to Roxy

Thanks for contributing to **Roxy**!

## Development Setup

Requires **Node.js 22.13+ in the Node 22 series or Node.js 24+** and `npm`.

```bash
git clone https://github.com/roxy-tools/roxy-mcp.git
cd roxy-mcp
npm install
npm run build -w @roxy/core
npm run dev
```

- Admin API & MCP Gateway: `http://localhost:4123`
- Vite React Dev Server: `http://localhost:5173`

## Workspace Structure

- `packages/core` — SQLite + AES-256-GCM credential vault, upstream MCP connection manager (`stdio` / `streamable-http` / `sse`), OAuth 2.1 coordinator, Official MCP Registry client, local AI app config scanner, JSON-Schema-to-TypeScript generator, and QuickJS WASM Code Mode sandbox.
- `packages/web` — React + Vite + Tailwind CSS Admin Panel.
- `packages/cli` — Express server + `roxy` / `roxy-mcp` CLI entrypoint and E2E test suite.

Before opening a pull request, verify everything compiles and tests pass:

```bash
npm run build
npm run typecheck
npm test
```
