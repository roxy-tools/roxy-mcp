# Roxy — Next Steps & TODO

## 1. Publish `roxy-mcp` to npm (`npx roxy-mcp`)

- [x] Publish `roxy-mcp@0.2.0` and verify the public CLI with `npx`.

GitHub Actions builds, type-checks, and tests pull requests and pushes to `main`. The release workflow publishes through npm [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) when a tag matches the version in `packages/cli/package.json`. The npm publisher must authorize `roxy-tools/roxy-mcp` and `release.yml` for direct publishing.

For future releases, bump the `roxy-mcp` workspace version, commit it with the lockfile, and push a matching tag such as `v0.2.1` from the tested commit.

---

## 2. Upcoming Open-Source Enhancements (Backlog)

- [ ] **Idle Auto-Sleep & Lazy Wake for `stdio` MCPs** — Cache discovered tool schemas in SQLite and put idle local subprocesses to sleep to save laptop RAM, waking them automatically on tool calls.
- [ ] **Human-in-the-Loop Tool Approval (`Allow` / `Ask` / `Block`)** — Prompt in the Admin UI before running destructive MCP tools.
- [ ] **Saved Code Mode Workflows (`tools.workflows.*`)** — Save multi-MCP scripts in the Playground as reusable virtual tools.
- [ ] **`roxy --stdio` Mode** — Allow stdio-only desktop clients to connect directly without an HTTP bridge.
