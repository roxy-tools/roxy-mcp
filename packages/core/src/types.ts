import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";

export type TransportType = "stdio" | "streamable-http" | "sse";
export type AuthMethod = "none" | "env" | "bearer" | "header" | "oauth";

export type ServerStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "needs_auth"
  | "error"
  | "disabled";

export interface McpServerRecord {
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
}

export interface McpCredentialsPayload {
  env?: Record<string, string>;
  bearerToken?: string;
  headers?: Record<string, string>;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthTokens?: OAuthTokens;
  oauthClientInfo?: OAuthClientInformationMixed;
  oauthCodeVerifier?: string;
  oauthDiscovery?: OAuthDiscoveryState;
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

export interface McpServerState extends McpServerRecord {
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

export interface CreateServerInput {
  name: string;
  namespace?: string;
  description?: string;
  catalogId?: string | null;
  enabled?: boolean;
  transport: TransportType;
  authMethod?: AuthMethod;
  command?: string | null;
  args?: string[];
  cwd?: string | null;
  url?: string | null;
  oauthScopes?: string | null;
  credentials?: {
    env?: Record<string, string>;
    bearerToken?: string;
    headers?: Record<string, string>;
    oauthClientId?: string;
    oauthClientSecret?: string;
  };
}

export interface UpdateServerInput {
  name?: string;
  namespace?: string;
  description?: string;
  enabled?: boolean;
  transport?: TransportType;
  authMethod?: AuthMethod;
  command?: string | null;
  args?: string[];
  cwd?: string | null;
  url?: string | null;
  oauthScopes?: string | null;
  credentials?: {
    env?: Record<string, string>;
    bearerToken?: string;
    headers?: Record<string, string>;
    oauthClientId?: string;
    oauthClientSecret?: string;
  };
}

export interface SearchToolsInput {
  query?: string;
  namespace?: string;
  limit?: number;
  offset?: number;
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

export interface ContextStats {
  withoutCodeModeTokens: number;
  withCodeModeTokens: number;
  savedTokens: number;
  savingsPercent: number;
}

export type RoxyEvent =
  | { type: "servers_updated" }
  | { type: "server_status"; serverId: string; status: ServerStatus; error?: string | null }
  | { type: "server_log"; serverId: string; line: LogLine }
  | { type: "call_log"; entry: CallLogEntry };
