# Contributing to Roxy

Thanks for contributing to **Roxy**!

## Development Setup

Requires **Node.js >= 22.5** and `npm`.

```bash
git clone https://github.com/roxy-tools/roxy.git
cd roxy
npm install
npm run dev
```

- Admin API & MCP Gateway: `http://localhost:4123`
- Vite React Dev Server: `http://localhost:5173`

Before opening a pull request, verify everything compiles and tests pass:

```bash
npm run build
npm run typecheck
npm test
```

---

## Adding a Server to the 1-Click MCP Library

Curated 1-click MCP definitions live in [`packages/catalog/src/index.ts`](packages/catalog/src/index.ts).

To add a new MCP server:
1. Add a `CatalogEntry` object to `ROXY_CATALOG` with:
   - `id` and default `namespace` (used as `tools.<namespace>` in Code Mode)
   - `name`, `description`, `category`, `accentColor`, and `homepageUrl`
   - `transport` (`"stdio"`, `"streamable-http"`, or `"sse"`)
   - `authMethod` (`"none"`, `"env"`, `"bearer"`, `"header"`, or `"oauth"`)
   - `requiredBinary` (`"npx"`, `"uvx"`, `"docker"`, or `"node"`) if `transport === "stdio"`
   - `fields` if the user needs to enter an API key, env variable, or path during setup
2. Run `npm run build && npm test` and open a PR!
