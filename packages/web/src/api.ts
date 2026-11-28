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

export type SupportedClientId =
  | "opencode"
  | "cursor"
  | "claude-code"
  | "claude-desktop"
  | "windsurf"
  | "vscode";

export interface DetectedClientServer {
  entryId: string;
  clientId: SupportedClientId;
  clientName: string;
  name: string;
  suggestedNamespace: string;
  transport: TransportType;
  authMethod: AuthMethod;
  commandOrUrl: string;
  secretEnvKeys: string[];
  secretHeaderKeys: string[];
  enabledInClient: boolean;
  alreadyInRoxy: boolean;
  projectScope?: string;
}

export interface DetectedClientApp {
  clientId: SupportedClientId;
  clientName: string;
  configPath: string;
  detected: boolean;
  configExists: boolean;
  roxyConnected: boolean;
  parseError: string | null;
  servers: DetectedClientServer[];
}

export interface RegistryInputField {
  key: string;
  label: string;
  description?: string;
  placeholder?: string;
  defaultValue?: string;
  required: boolean;
  secret: boolean;
  target: string;
  headerName?: string;
  template?: string;
  argFlag?: string;
}

export interface RegistryInstallOption {
  id: string;
  label: string;
  kind: "remote" | "package";
  transport: TransportType;
  authMethod: AuthMethod;
  requiredBinary?: "npx" | "uvx" | "docker";
  preview: string;
  fields: RegistryInputField[];
}

export interface RegistryServerItem {
  name: string;
  title: string;
  suggestedNamespace: string;
  description: string;
  version: string;
  iconUrl: string | null;
  repositoryUrl: string | null;
  websiteUrl: string | null;
  deprecated: boolean;
  publishedAt: string | null;
  installOptions: RegistryInstallOption[];
}

export interface RegistrySearchResult {
  items: RegistryServerItem[];
  nextCursor: string | null;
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

  searchRegistry: (params: {
    query?: string;
    cursor?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.limit) qs.set("limit", String(params.limit));
    return requestJson<RegistrySearchResult>(
      `/api/registry/search?${qs.toString()}`
    );
  },

  installFromRegistry: (
    item: RegistryServerItem,
    optionId: string,
    fieldValues: Record<string, string> = {},
    namespace?: string
  ) =>
    requestJson<{ server: McpServerState }>("/api/registry/install", {
      method: "POST",
      body: JSON.stringify({ item, optionId, fieldValues, namespace }),
    }),

  scanClients: () =>
    requestJson<{ clients: DetectedClientApp[] }>("/api/clients/scan"),

  importFromClients: (payload: {
    entryIds: string[];
    disableInSourceClient?: boolean;
    connectClients?: SupportedClientId[];
  }) =>
    requestJson<{
      servers: McpServerState[];
      backupPaths: string[];
      sourceEntriesKept: number;
      connectedClients: Array<{
        clientId: SupportedClientId;
        configPath: string;
        backupPath: string | null;
      }>;
    }>("/api/clients/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  connectClientApp: (clientId: SupportedClientId) =>
    requestJson<{
      ok: boolean;
      clientId: SupportedClientId;
      configPath: string;
      backupPath: string | null;
    }>("/api/clients/connect", {
      method: "POST",
      body: JSON.stringify({ clientId }),
    }),

  getServers: () =>
    requestJson<{ servers: McpServerState[] }>("/api/servers"),

  createServer: (payload: Record<string, unknown>) =>
    requestJson<{ server: McpServerState }>("/api/servers", {
      method: "POST",
      body: JSON.stringify(payload),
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
