export type TransportType = "stdio" | "streamable-http" | "sse";
export type AuthMethod = "none" | "env" | "bearer" | "header" | "oauth";
export type ServerStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "needs_auth"
  | "error"
  | "disabled";

export interface BinaryAvailability {
  npx: boolean;
  uvx: boolean;
  docker: boolean;
  node: boolean;
  python3: boolean;
}

export interface ContextStats {
  withoutCodeModeTokens: number;
  withCodeModeTokens: number;
  savedTokens: number;
  savingsPercent: number;
}

export interface RoxyInfo {
  name: string;
  version: string;
  edition: string;
  baseUrl: string;
  mcpUrl: string;
  sseUrl: string;
  dataDir: string;
  binaries: BinaryAvailability;
  stats: {
    totalServers: number;
    connectedServers: number;
    enabledTools: number;
  };
  contextStats?: ContextStats;
}

export interface CatalogInputField {
  key: string;
  label: string;
  description?: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  defaultValue?: string;
  target: "env" | "arg" | "header" | "bearer" | "url";
}

export interface CatalogEntry {
  id: string;
  name: string;
  namespace: string;
  description: string;
  category: string;
  icon: string;
  accentColor: string;
  transport: TransportType;
  authMethod: AuthMethod;
  requiredBinary?: "npx" | "uvx" | "docker" | "node";
  command?: string;
  args?: string[];
  url?: string;
  fields?: CatalogInputField[];
  homepageUrl?: string;
  featured?: boolean;
}

export interface DiscoveredTool {
  name: string;
  namespace: string;
  serverId: string;
  description: string;
  inputSchema: Record<string, unknown>;
  signature: string;
  callExpression: string;
  enabled: boolean;
}

export interface LogLine {
  timestamp: string;
  stream: "stderr" | "system";
  message: string;
}

export interface MaskedCredentialsSummary {
  envKeys: Record<string, string>;
  hasBearerToken: boolean;
  bearerPreview: string | null;
  headerKeys: Record<string, string>;
  oauthClientId: string | null;
  hasOAuthClientSecret: boolean;
  hasOAuthTokens: boolean;
}

export interface McpServerState {
  id: string;
  workspaceId: string;
  name: string;
  namespace: string;
  description: string;
  catalogId: string | null;
  enabled: boolean;
  transport: TransportType;
  authMethod: AuthMethod;
  command: string | null;
  args: string[];
  cwd: string | null;
  url: string | null;
  oauthScopes: string | null;
  createdAt: string;
  updatedAt: string;
  status: ServerStatus;
  error: string | null;
  authUrl: string | null;
  lastConnectedAt: string | null;
  toolCount: number;
  enabledToolCount: number;
  tools: DiscoveredTool[];
  logs: LogLine[];
  credentialsSummary: MaskedCredentialsSummary;
}

export interface SearchToolItem {
  server: string;
  namespace: string;
  name: string;
  path: string;
  description: string;
  signature: string;
}

export interface SearchToolsResult {
  items: SearchToolItem[];
  total: number;
  remaining: number;
  next: { offset: number } | null;
  connectedNamespaces: Array<{
    namespace: string;
    name: string;
    toolCount: number;
  }>;
}

export interface ExecuteSubCall {
  namespace: string;
  toolName: string;
  args: unknown;
  durationMs: number;
  status: "ok" | "error";
  resultPreview?: string;
  error?: string;
}

export interface ExecuteCodeResult {
  ok: boolean;
  result?: unknown;
  error?: string;
  logs: string[];
  durationMs: number;
  toolCalls: ExecuteSubCall[];
}

export interface CallLogEntry {
  id: string;
  workspaceId: string;
  timestamp: string;
  kind: "search" | "execute" | "upstream_tool";
  parentId: string | null;
  source: "mcp" | "playground";
  namespace: string | null;
  toolName: string | null;
  inputSummary: string;
  outputSummary: string;
  durationMs: number;
  status: "ok" | "error";
  error: string | null;
  logs: string[];
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getInfo: () => requestJson<RoxyInfo>("/api/info"),

  getCatalog: () =>
    requestJson<{
      items: CatalogEntry[];
      categories: string[];
      binaries: BinaryAvailability;
    }>("/api/catalog"),

  getServers: () =>
    requestJson<{ servers: McpServerState[] }>("/api/servers"),

  createServer: (payload: Record<string, unknown>) =>
    requestJson<{ server: McpServerState }>("/api/servers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  addFromCatalog: (
    catalogId: string,
    fieldValues: Record<string, string> = {},
    namespace?: string
  ) =>
    requestJson<{ server: McpServerState }>("/api/servers/from-catalog", {
      method: "POST",
      body: JSON.stringify({ catalogId, fieldValues, namespace }),
    }),

  importJson: (json: string) =>
    requestJson<{ servers: McpServerState[] }>("/api/servers/import-json", {
      method: "POST",
      body: JSON.stringify({ json }),
    }),

  updateServer: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ server: McpServerState }>(`/api/servers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteServer: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/servers/${id}`, {
      method: "DELETE",
    }),

  reconnectServer: (id: string) =>
    requestJson<{ server: McpServerState }>(`/api/servers/${id}/reconnect`, {
      method: "POST",
    }),

  setToolEnabled: (serverId: string, toolName: string, enabled: boolean) =>
    requestJson<{ server: McpServerState }>(
      `/api/servers/${serverId}/tools/${encodeURIComponent(toolName)}`,
      {
        method: "POST",
        body: JSON.stringify({ enabled }),
      }
    ),

  startOAuth: (serverId: string) =>
    requestJson<{ status: "authorized" | "redirect"; authorizationUrl?: string }>(
      `/api/servers/${serverId}/oauth/start`,
      {
        method: "POST",
      }
    ),

  playgroundSearch: (input: {
    query?: string;
    namespace?: string;
    limit?: number;
  }) =>
    requestJson<SearchToolsResult>("/api/playground/search", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  playgroundExecute: (code: string) =>
    requestJson<ExecuteCodeResult>("/api/playground/execute", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  getLogs: (limit = 150) =>
    requestJson<{ logs: CallLogEntry[] }>(`/api/logs?limit=${limit}`),

  clearLogs: () =>
    requestJson<{ cleared: boolean }>("/api/logs", {
      method: "DELETE",
    }),
};
