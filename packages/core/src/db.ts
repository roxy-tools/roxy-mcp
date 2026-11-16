import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AuthMethod, TransportType } from "@roxy/catalog";
import { SecretVault, maskSecretValue } from "./crypto.js";
import { slugifyNamespace } from "./schema-to-ts.js";
import type {
  CallLogEntry,
  CreateServerInput,
  MaskedCredentialsSummary,
  McpCredentialsPayload,
  McpServerRecord,
  UpdateServerInput,
} from "./types.js";

const DEFAULT_WORKSPACE = "default";
const MAX_CALL_LOGS = 500;

interface RawServerRow {
  id: string;
  workspace_id: string;
  name: string;
  namespace: string;
  description: string;
  catalog_id: string | null;
  enabled: number;
  transport: TransportType;
  auth_method: AuthMethod;
  command: string | null;
  args_json: string;
  cwd: string | null;
  url: string | null;
  oauth_scopes: string | null;
  created_at: string;
  updated_at: string;
}

export class RoxyDatabase {
  public readonly db: DatabaseSync;
  public readonly vault: SecretVault;
  public readonly dataDir: string;
  private isClosed = false;

  constructor(dataDir: string, overrideSecret?: string) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.vault = new SecretVault(dataDir, overrideSecret);

    const dbPath = path.join(dataDir, "roxy.db");
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        name TEXT NOT NULL,
        namespace TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        catalog_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        transport TEXT NOT NULL,
        auth_method TEXT NOT NULL DEFAULT 'none',
        command TEXT,
        args_json TEXT NOT NULL DEFAULT '[]',
        cwd TEXT,
        url TEXT,
        oauth_scopes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, namespace)
      );

      CREATE TABLE IF NOT EXISTS mcp_credentials (
        server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        encrypted_blob TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_overrides (
        workspace_id TEXT NOT NULL DEFAULT 'default',
        server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, server_id, tool_name)
      );

      CREATE TABLE IF NOT EXISTS call_logs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        timestamp TEXT NOT NULL,
        kind TEXT NOT NULL,
        parent_id TEXT,
        source TEXT NOT NULL DEFAULT 'mcp',
        namespace TEXT,
        tool_name TEXT,
        input_summary TEXT NOT NULL DEFAULT '',
        output_summary TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        error TEXT,
        logs_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE INDEX IF NOT EXISTS idx_call_logs_ts ON call_logs(workspace_id, timestamp DESC);
    `);
  }

  private mapServerRow(row: RawServerRow): McpServerRecord {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      namespace: row.namespace,
      description: row.description,
      catalogId: row.catalog_id,
      enabled: Boolean(row.enabled),
      transport: row.transport,
      authMethod: row.auth_method,
      command: row.command,
      args: JSON.parse(row.args_json) as string[],
      cwd: row.cwd,
      url: row.url,
      oauthScopes: row.oauth_scopes,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  ensureUniqueNamespace(
    desired: string,
    excludeServerId?: string,
    workspaceId = DEFAULT_WORKSPACE
  ): string {
    const base = slugifyNamespace(desired);
    let candidate = base;
    let suffix = 2;

    const stmt = this.db.prepare(
      "SELECT id FROM mcp_servers WHERE workspace_id = ? AND namespace = ?"
    );

    while (true) {
      const existing = stmt.get(workspaceId, candidate) as { id: string } | undefined;
      if (!existing || existing.id === excludeServerId) {
        return candidate;
      }
      candidate = `${base}-${suffix++}`;
    }
  }

  listServers(workspaceId = DEFAULT_WORKSPACE): McpServerRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM mcp_servers WHERE workspace_id = ? ORDER BY created_at ASC"
      )
      .all(workspaceId) as unknown as RawServerRow[];
    return rows.map((r) => this.mapServerRow(r));
  }

  getServer(id: string, workspaceId = DEFAULT_WORKSPACE): McpServerRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM mcp_servers WHERE id = ? AND workspace_id = ?")
      .get(id, workspaceId) as unknown as RawServerRow | undefined;
    return row ? this.mapServerRow(row) : undefined;
  }

  getServerByNamespace(
    namespace: string,
    workspaceId = DEFAULT_WORKSPACE
  ): McpServerRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM mcp_servers WHERE namespace = ? AND workspace_id = ?")
      .get(namespace, workspaceId) as unknown as RawServerRow | undefined;
    return row ? this.mapServerRow(row) : undefined;
  }

  createServer(
    input: CreateServerInput,
    workspaceId = DEFAULT_WORKSPACE
  ): McpServerRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const namespace = this.ensureUniqueNamespace(
      input.namespace || input.name,
      undefined,
      workspaceId
    );

    this.db
      .prepare(
        `INSERT INTO mcp_servers (
          id, workspace_id, name, namespace, description, catalog_id, enabled,
          transport, auth_method, command, args_json, cwd, url, oauth_scopes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        workspaceId,
        input.name.trim(),
        namespace,
        input.description?.trim() ?? "",
        input.catalogId ?? null,
        input.enabled === false ? 0 : 1,
        input.transport,
        input.authMethod ?? "none",
        input.command ?? null,
        JSON.stringify(input.args ?? []),
        input.cwd ?? null,
        input.url ?? null,
        input.oauthScopes ?? null,
        now,
        now
      );

    if (input.credentials) {
      this.saveCredentials(id, input.credentials, workspaceId);
    }

    return this.getServer(id, workspaceId)!;
  }

  updateServer(
    id: string,
    input: UpdateServerInput,
    workspaceId = DEFAULT_WORKSPACE
  ): McpServerRecord {
    const existing = this.getServer(id, workspaceId);
    if (!existing) {
      throw new Error(`MCP server not found: ${id}`);
    }

    const now = new Date().toISOString();
    const namespace =
      input.namespace !== undefined
        ? this.ensureUniqueNamespace(input.namespace, id, workspaceId)
        : existing.namespace;

    this.db
      .prepare(
        `UPDATE mcp_servers SET
          name = ?,
          namespace = ?,
          description = ?,
          enabled = ?,
          transport = ?,
          auth_method = ?,
          command = ?,
          args_json = ?,
          cwd = ?,
          url = ?,
          oauth_scopes = ?,
          updated_at = ?
        WHERE id = ? AND workspace_id = ?`
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        namespace,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        input.transport ?? existing.transport,
        input.authMethod ?? existing.authMethod,
        input.command !== undefined ? input.command : existing.command,
        JSON.stringify(input.args !== undefined ? input.args : existing.args),
        input.cwd !== undefined ? input.cwd : existing.cwd,
        input.url !== undefined ? input.url : existing.url,
        input.oauthScopes !== undefined ? input.oauthScopes : existing.oauthScopes,
        now,
        id,
        workspaceId
      );

    if (input.credentials) {
      const current = this.getCredentials(id, workspaceId);
      const merged: McpCredentialsPayload = {
        ...current,
        ...(input.credentials.env !== undefined ? { env: input.credentials.env } : {}),
        ...(input.credentials.bearerToken !== undefined
          ? { bearerToken: input.credentials.bearerToken }
          : {}),
        ...(input.credentials.headers !== undefined
          ? { headers: input.credentials.headers }
          : {}),
        ...(input.credentials.oauthClientId !== undefined
          ? { oauthClientId: input.credentials.oauthClientId }
          : {}),
        ...(input.credentials.oauthClientSecret !== undefined
          ? { oauthClientSecret: input.credentials.oauthClientSecret }
          : {}),
      };
      this.saveCredentials(id, merged, workspaceId);
    }

    return this.getServer(id, workspaceId)!;
  }

  deleteServer(id: string, workspaceId = DEFAULT_WORKSPACE): boolean {
    const res = this.db
      .prepare("DELETE FROM mcp_servers WHERE id = ? AND workspace_id = ?")
      .run(id, workspaceId);
    return res.changes > 0;
  }

  getCredentials(
    serverId: string,
    workspaceId = DEFAULT_WORKSPACE
  ): McpCredentialsPayload {
    const row = this.db
      .prepare(
        "SELECT encrypted_blob FROM mcp_credentials WHERE server_id = ? AND workspace_id = ?"
      )
      .get(serverId, workspaceId) as { encrypted_blob: string } | undefined;

    if (!row) return {};
    try {
      return this.vault.decrypt<McpCredentialsPayload>(row.encrypted_blob);
    } catch {
      return {};
    }
  }

  saveCredentials(
    serverId: string,
    payload: McpCredentialsPayload,
    workspaceId = DEFAULT_WORKSPACE
  ): void {
    const now = new Date().toISOString();
    const encrypted = this.vault.encrypt(payload);
    this.db
      .prepare(
        `INSERT INTO mcp_credentials (server_id, workspace_id, encrypted_blob, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(server_id) DO UPDATE SET
           encrypted_blob = excluded.encrypted_blob,
           updated_at = excluded.updated_at`
      )
      .run(serverId, workspaceId, encrypted, now);
  }

  getMaskedCredentialsSummary(
    serverId: string,
    workspaceId = DEFAULT_WORKSPACE
  ): MaskedCredentialsSummary {
    const creds = this.getCredentials(serverId, workspaceId);
    const envKeys: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds.env ?? {})) {
      envKeys[k] = maskSecretValue(v);
    }
    const headerKeys: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds.headers ?? {})) {
      headerKeys[k] = maskSecretValue(v);
    }

    return {
      envKeys,
      hasBearerToken: Boolean(creds.bearerToken),
      bearerPreview: creds.bearerToken ? maskSecretValue(creds.bearerToken) : null,
      headerKeys,
      oauthClientId: creds.oauthClientId ?? null,
      hasOAuthClientSecret: Boolean(creds.oauthClientSecret),
      hasOAuthTokens: Boolean(creds.oauthTokens?.access_token),
    };
  }

  getToolOverrides(
    serverId: string,
    workspaceId = DEFAULT_WORKSPACE
  ): Map<string, boolean> {
    const rows = this.db
      .prepare(
        "SELECT tool_name, enabled FROM tool_overrides WHERE workspace_id = ? AND server_id = ?"
      )
      .all(workspaceId, serverId) as Array<{ tool_name: string; enabled: number }>;

    const map = new Map<string, boolean>();
    for (const r of rows) {
      map.set(r.tool_name, Boolean(r.enabled));
    }
    return map;
  }

  setToolEnabled(
    serverId: string,
    toolName: string,
    enabled: boolean,
    workspaceId = DEFAULT_WORKSPACE
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tool_overrides (workspace_id, server_id, tool_name, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, server_id, tool_name) DO UPDATE SET
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(workspaceId, serverId, toolName, enabled ? 1 : 0, now);
  }

  appendCallLog(entry: CallLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO call_logs (
          id, workspace_id, timestamp, kind, parent_id, source, namespace,
          tool_name, input_summary, output_summary, duration_ms, status, error, logs_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.workspaceId,
        entry.timestamp,
        entry.kind,
        entry.parentId,
        entry.source,
        entry.namespace,
        entry.toolName,
        entry.inputSummary,
        entry.outputSummary,
        entry.durationMs,
        entry.status,
        entry.error,
        JSON.stringify(entry.logs)
      );

    // Keep last MAX_CALL_LOGS entries
    this.db
      .prepare(
        `DELETE FROM call_logs
         WHERE workspace_id = ?
         AND id NOT IN (
           SELECT id FROM call_logs WHERE workspace_id = ? ORDER BY timestamp DESC LIMIT ?
         )`
      )
      .run(entry.workspaceId, entry.workspaceId, MAX_CALL_LOGS);
  }

  listCallLogs(limit = 100, workspaceId = DEFAULT_WORKSPACE): CallLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM call_logs WHERE workspace_id = ? ORDER BY timestamp DESC LIMIT ?`
      )
      .all(workspaceId, limit) as Array<{
      id: string;
      workspace_id: string;
      timestamp: string;
      kind: "search" | "execute" | "upstream_tool";
      parent_id: string | null;
      source: "mcp" | "playground";
      namespace: string | null;
      tool_name: string | null;
      input_summary: string;
      output_summary: string;
      duration_ms: number;
      status: "ok" | "error";
      error: string | null;
      logs_json: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      timestamp: r.timestamp,
      kind: r.kind,
      parentId: r.parent_id,
      source: r.source,
      namespace: r.namespace,
      toolName: r.tool_name,
      inputSummary: r.input_summary,
      outputSummary: r.output_summary,
      durationMs: r.duration_ms,
      status: r.status,
      error: r.error,
      logs: JSON.parse(r.logs_json) as string[],
    }));
  }

  clearCallLogs(workspaceId = DEFAULT_WORKSPACE): void {
    this.db
      .prepare("DELETE FROM call_logs WHERE workspace_id = ?")
      .run(workspaceId);
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.db.isOpen) {
      this.db.close();
    }
  }
}
