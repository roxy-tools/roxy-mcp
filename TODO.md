# Roxy — Next Steps & TODO

## 1. Publish `roxy-mcp` to npm (`npx roxy-mcp`)

The `roxy-mcp` CLI package (`packages/cli`) and GitHub Actions workflow (`.github/workflows/release.yml`) are already built and configured.

- [ ] **Step 1 — Sign in to npm & publish initial release** (claims `roxy-mcp` on npm):
  ```bash
  npm login
  npm run release:npm
  ```
- [ ] **Step 2 — Verify standalone `npx` execution**:
  ```bash
  npx roxy-mcp
  ```
- [ ] **Step 3 — Configure automated GitHub tag releases**:
  1. Generate an npm **Granular Access Token** (with publish permission for `roxy-mcp`) or configure **npm Trusted Publishing** for `roxy-tools/roxy` (`release.yml`).
  2. Add `NPM_TOKEN` in GitHub (`Settings → Secrets and variables → Actions`).
  3. For future releases, bump version and push tag:
     ```bash
     npm version patch -w roxy-mcp
     git push && git push --tags
     ```

---

## 2. Upcoming Open-Source Enhancements (Backlog)

- [ ] **Idle Auto-Sleep & Lazy Wake for `stdio` MCPs** — Cache discovered tool schemas in SQLite and put idle local subprocesses to sleep to save laptop RAM, waking them automatically on tool calls.
- [ ] **Human-in-the-Loop Tool Approval (`Allow` / `Ask` / `Block`)** — Prompt in the Admin UI before running destructive MCP tools.
- [ ] **Saved Code Mode Workflows (`tools.workflows.*`)** — Save multi-MCP scripts in the Playground as reusable virtual tools.
- [ ] **`roxy --stdio` Mode** — Allow stdio-only desktop clients to connect directly without an HTTP bridge.
