import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderSearch,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Settings,
  Terminal,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import {
  api,
  type AuthMethod,
  type DiscoveredTool,
  type McpServerState,
  type TransportType,
} from "../api";

interface ServersViewProps {
  servers: McpServerState[];
  onRefresh: () => void;
  onGoToLibrary: () => void;
  onOpenAddModal: (mode: "scan" | "custom" | "import") => void;
  onTryToolInPlayground: (tool: DiscoveredTool) => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

export function ServersView({
  servers,
  onRefresh,
  onGoToLibrary,
  onOpenAddModal,
  onTryToolInPlayground,
  notify,
}: ServersViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<"tools" | "logs" | "settings">("tools");
  const [toolFilter, setToolFilter] = useState("");
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  const markBusy = (id: string, val: boolean) =>
    setBusyIds((prev) => ({ ...prev, [id]: val }));

  const handleToggleServer = async (server: McpServerState) => {
    markBusy(server.id, true);
    try {
      await api.updateServer(server.id, { enabled: !server.enabled });
      onRefresh();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      markBusy(server.id, false);
    }
  };

  const handleReconnect = async (server: McpServerState) => {
    markBusy(server.id, true);
    try {
      await api.reconnectServer(server.id);
      onRefresh();
      notify(`Reconnected ${server.name}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      markBusy(server.id, false);
    }
  };

  const handleDelete = async (server: McpServerState) => {
    if (!window.confirm(`Remove "${server.name}" from Roxy?`)) return;
    markBusy(server.id, true);
    try {
      await api.deleteServer(server.id);
      if (expandedId === server.id) setExpandedId(null);
      onRefresh();
      notify(`Removed ${server.name}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      markBusy(server.id, false);
    }
  };

  const handleAuthorizeOAuth = async (server: McpServerState) => {
    markBusy(server.id, true);
    try {
      const res = await api.startOAuth(server.id);
      if (res.status === "authorized") {
        notify(`${server.name} authorized and connected!`);
        onRefresh();
      } else if (res.authorizationUrl) {
        window.open(
          res.authorizationUrl,
          "roxy_oauth",
          "width=620,height=740"
        );
        notify("Opened OAuth window — complete sign-in to finish connecting.");
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      markBusy(server.id, false);
    }
  };

  const handleToggleTool = async (
    serverId: string,
    toolName: string,
    enabled: boolean
  ) => {
    try {
      await api.setToolEnabled(serverId, toolName, enabled);
      onRefresh();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    }
  };

  if (servers.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
          <Wrench className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-zinc-100">
          No MCP servers added yet
        </h3>
        <p className="mt-1.5 max-w-md text-sm text-zinc-400">
          Install curated MCPs with one click from the Library, add your own
          Stdio / HTTP / SSE server, or import an existing{" "}
          <code className="text-zinc-300">mcpServers</code> JSON config.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onGoToLibrary}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Browse Official MCP Store
          </button>
          <button
            onClick={() => onOpenAddModal("scan")}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-300 transition hover:bg-emerald-500/20 cursor-pointer"
          >
            <FolderSearch className="h-4 w-4" />
            Scan Installed Apps
          </button>
          <button
            onClick={() => onOpenAddModal("custom")}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 cursor-pointer"
          >
            Add Custom MCP
          </button>
          <button
            onClick={() => onOpenAddModal("import")}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            Import JSON
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {servers.map((server) => {
        const isExpanded = expandedId === server.id;
        const isBusy = Boolean(busyIds[server.id]);
        const filteredTools = server.tools.filter((t) => {
          if (!toolFilter.trim()) return true;
          const q = toolFilter.toLowerCase();
          return (
            t.name.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q)
          );
        });

        return (
          <div
            key={server.id}
            className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 transition hover:border-zinc-700/80"
          >
            {/* Card Header */}
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div
                onClick={() => {
                  setExpandedId(isExpanded ? null : server.id);
                  setToolFilter("");
                }}
                className="flex flex-1 cursor-pointer items-start gap-3"
              >
                <div className="mt-1 text-zinc-500">
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-100">
                      {server.name}
                    </span>
                    <code className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-emerald-300">
                      tools.{server.namespace}
                    </code>
                    <StatusBadge status={server.status} />
                    <span className="rounded-md bg-zinc-800/80 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                      {server.transport}
                    </span>
                    {server.authMethod !== "none" && (
                      <span className="rounded-md border border-zinc-700/70 bg-zinc-800/40 px-2 py-0.5 text-[11px] text-zinc-300">
                        auth: {server.authMethod}
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                    <span>
                      {server.enabledToolCount}/{server.toolCount} tools active
                    </span>
                    <span className="truncate max-w-md font-mono text-[11px] text-zinc-500">
                      {server.transport === "stdio"
                        ? `${server.command} ${server.args.join(" ")}`
                        : server.url}
                    </span>
                  </div>

                  {server.error && (
                    <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{server.error}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-0">
                {(server.status === "needs_auth" ||
                  server.authMethod === "oauth") &&
                  server.enabled && (
                    <button
                      onClick={() => handleAuthorizeOAuth(server)}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50 cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {server.credentialsSummary.hasOAuthTokens
                        ? "Re-Authorize"
                        : "Authorize OAuth"}
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}

                <button
                  onClick={() => handleReconnect(server)}
                  disabled={isBusy || !server.enabled}
                  title="Reconnect MCP server"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      isBusy || server.status === "connecting"
                        ? "animate-spin"
                        : ""
                    }`}
                  />
                  Reconnect
                </button>

                <button
                  onClick={() => handleToggleServer(server)}
                  disabled={isBusy}
                  title={server.enabled ? "Disable server" : "Enable server"}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    server.enabled
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Power className="h-3.5 w-3.5" />
                  {server.enabled ? "Enabled" : "Disabled"}
                </button>

                <button
                  onClick={() => handleDelete(server)}
                  disabled={isBusy}
                  title="Delete server"
                  className="rounded-xl border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Expanded Detail Drawer */}
            {isExpanded && (
              <div className="border-t border-zinc-800/80 bg-zinc-950/60 p-4">
                <div className="mb-4 flex items-center gap-2 border-b border-zinc-800/80 pb-3">
                  <button
                    onClick={() => setSubTab("tools")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                      subTab === "tools"
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    Tools ({server.enabledToolCount}/{server.toolCount})
                  </button>
                  <button
                    onClick={() => setSubTab("logs")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                      subTab === "logs"
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Logs ({server.logs.length})
                  </button>
                  <button
                    onClick={() => setSubTab("settings")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                      subTab === "settings"
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Settings className="h-3.5 w-3.5" />
                    Config & Auth
                  </button>
                </div>

                {subTab === "tools" && (
                  <div className="space-y-3">
                    {server.tools.length === 0 ? (
                      <p className="py-6 text-center text-xs text-zinc-500">
                        {server.status === "connected"
                          ? "This MCP server reported 0 tools."
                          : "Connect this MCP server to inspect and toggle individual tools."}
                      </p>
                    ) : (
                      <>
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-zinc-500" />
                          <input
                            type="text"
                            value={toolFilter}
                            onChange={(e) => setToolFilter(e.target.value)}
                            placeholder="Filter discovered tools…"
                            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pr-3 pl-9 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-emerald-500/50 focus:outline-none"
                          />
                        </div>

                        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                          {filteredTools.map((tool) => (
                            <div
                              key={tool.name}
                              className={`rounded-xl border p-3 transition ${
                                tool.enabled
                                  ? "border-zinc-800 bg-zinc-900/70"
                                  : "border-zinc-800/50 bg-zinc-900/30 opacity-60"
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <code className="font-mono text-xs font-semibold text-emerald-300">
                                      {tool.callExpression}
                                    </code>
                                  </div>
                                  {tool.description && (
                                    <p className="text-xs text-zinc-400">
                                      {tool.description}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => onTryToolInPlayground(tool)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                                  >
                                    <Play className="h-3 w-3 text-emerald-400" />
                                    Try
                                  </button>
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
                                    <input
                                      type="checkbox"
                                      checked={tool.enabled}
                                      onChange={(e) =>
                                        handleToggleTool(
                                          server.id,
                                          tool.name,
                                          e.target.checked
                                        )
                                      }
                                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                                    />
                                    <span>{tool.enabled ? "On" : "Off"}</span>
                                  </label>
                                </div>
                              </div>

                              <pre className="mt-2 overflow-x-auto rounded-lg border border-zinc-800/80 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-300">
                                {tool.signature}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {subTab === "logs" && (
                  <div className="max-h-80 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs">
                    {server.logs.length === 0 ? (
                      <span className="text-zinc-500">
                        No logs captured yet.
                      </span>
                    ) : (
                      server.logs.map((line, idx) => (
                        <div key={idx} className="py-0.5 leading-relaxed">
                          <span className="mr-2 text-zinc-600">
                            {new Date(line.timestamp).toLocaleTimeString()}
                          </span>
                          <span
                            className={
                              line.stream === "stderr"
                                ? "text-amber-300/90"
                                : "text-zinc-300"
                            }
                          >
                            {line.message}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {subTab === "settings" && (
                  <ServerSettingsForm
                    server={server}
                    onSaved={() => {
                      onRefresh();
                      notify(`Saved configuration for ${server.name}`);
                    }}
                    notify={notify}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatusBadge({ status }: { status: McpServerState["status"] }) {
  switch (status) {
    case "connected":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          Connected
        </span>
      );
    case "connecting":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300">
          <Loader2 className="h-3 w-3 animate-spin" />
          Connecting
        </span>
      );
    case "needs_auth":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
          <KeyRound className="h-3 w-3" />
          Needs Auth
        </span>
      );
    case "error":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300">
          <AlertCircle className="h-3 w-3" />
          Error
        </span>
      );
    case "disabled":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs font-medium text-zinc-400">
          Disabled
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs font-medium text-zinc-400">
          Disconnected
        </span>
      );
  }
}

function ServerSettingsForm({
  server,
  onSaved,
  notify,
}: {
  server: McpServerState;
  onSaved: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}) {
  const [name, setName] = useState(server.name);
  const [namespace, setNamespace] = useState(server.namespace);
  const [transport, setTransport] = useState<TransportType>(server.transport);
  const [authMethod, setAuthMethod] = useState<AuthMethod>(server.authMethod);
  const [command, setCommand] = useState(server.command ?? "");
  const [argsText, setArgsText] = useState(server.args.join("\n"));
  const [cwd, setCwd] = useState(server.cwd ?? "");
  const [url, setUrl] = useState(server.url ?? "");
  const [bearerToken, setBearerToken] = useState("");
  const [envText, setEnvText] = useState(
    Object.keys(server.credentialsSummary.envKeys)
      .map((k) => `${k}=`)
      .join("\n")
  );
  const [headersText, setHeadersText] = useState(
    Object.keys(server.credentialsSummary.headerKeys)
      .map((k) => `${k}: `)
      .join("\n")
  );
  const [oauthClientId, setOauthClientId] = useState(
    server.credentialsSummary.oauthClientId ?? ""
  );
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthScopes, setOauthScopes] = useState(server.oauthScopes ?? "");
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const credentials: Record<string, unknown> = {};
      if (bearerToken.trim()) {
        credentials.bearerToken = bearerToken.trim();
      }
      if (envText.trim()) {
        const env: Record<string, string> = {};
        for (const line of envText.split(/\r?\n/)) {
          const idx = line.indexOf("=");
          if (idx > 0) {
            const k = line.slice(0, idx).trim();
            const v = line.slice(idx + 1).trim();
            if (k && v) env[k] = v;
          }
        }
        if (Object.keys(env).length > 0) credentials.env = env;
      }
      if (headersText.trim()) {
        const headers: Record<string, string> = {};
        for (const line of headersText.split(/\r?\n/)) {
          const idx = line.indexOf(":");
          if (idx > 0) {
            const k = line.slice(0, idx).trim();
            const v = line.slice(idx + 1).trim();
            if (k && v) headers[k] = v;
          }
        }
        if (Object.keys(headers).length > 0) credentials.headers = headers;
      }
      if (oauthClientId.trim()) {
        credentials.oauthClientId = oauthClientId.trim();
      }
      if (oauthClientSecret.trim()) {
        credentials.oauthClientSecret = oauthClientSecret.trim();
      }

      await api.updateServer(server.id, {
        name,
        namespace,
        transport,
        authMethod,
        command: transport === "stdio" ? command.trim() : null,
        args:
          transport === "stdio"
            ? argsText
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        cwd: transport === "stdio" && cwd.trim() ? cwd.trim() : null,
        url: transport !== "stdio" ? url.trim() : null,
        oauthScopes: oauthScopes.trim() || null,
        ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
      });
      onSaved();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-2">
      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Display Name
        </label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Code Mode Namespace (tools.&lt;namespace&gt;)
        </label>
        <input
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
          required
          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-emerald-300"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Transport
        </label>
        <select
          value={transport}
          onChange={(e) => setTransport(e.target.value as TransportType)}
          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
        >
          <option value="stdio">stdio (local process)</option>
          <option value="streamable-http">streamable-http (remote URL)</option>
          <option value="sse">sse (legacy SSE URL)</option>
        </select>
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Authentication
        </label>
        <select
          value={authMethod}
          onChange={(e) => setAuthMethod(e.target.value as AuthMethod)}
          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
        >
          <option value="none">None</option>
          <option value="env">Environment Variables</option>
          <option value="bearer">API Key / Bearer Token</option>
          <option value="header">Custom HTTP Headers</option>
          <option value="oauth">OAuth 2.1</option>
        </select>
      </div>

      {transport === "stdio" ? (
        <>
          <div>
            <label className="block text-xs font-medium text-zinc-400">
              Command
            </label>
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="npx"
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400">
              Working Directory (optional)
            </label>
            <input
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/path/to/dir"
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-zinc-400">
              Arguments (one per line)
            </label>
            <textarea
              rows={3}
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
        </>
      ) : (
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-zinc-400">
            Remote MCP URL
          </label>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://mcp.example.com/mcp"
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
          />
        </div>
      )}

      {(authMethod === "env" || transport === "stdio") && (
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-zinc-400">
            Update Environment Variables (`KEY=VALUE` per line — leave value
            blank to keep existing stored secrets)
          </label>
          <textarea
            rows={3}
            value={envText}
            onChange={(e) => setEnvText(e.target.value)}
            placeholder="API_KEY=your_secret_here"
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
          />
        </div>
      )}

      {authMethod === "bearer" && (
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-zinc-400">
            Bearer Token / API Key{" "}
            {server.credentialsSummary.bearerPreview
              ? `(Current: ${server.credentialsSummary.bearerPreview})`
              : ""}
          </label>
          <input
            type="password"
            value={bearerToken}
            onChange={(e) => setBearerToken(e.target.value)}
            placeholder="Paste new token to replace stored value"
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
          />
        </div>
      )}

      {authMethod === "header" && (
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-zinc-400">
            Custom HTTP Headers (`Header-Name: value` per line)
          </label>
          <textarea
            rows={3}
            value={headersText}
            onChange={(e) => setHeadersText(e.target.value)}
            placeholder="X-API-Key: secret_value"
            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
          />
        </div>
      )}

      {authMethod === "oauth" && (
        <>
          <div>
            <label className="block text-xs font-medium text-zinc-400">
              OAuth Client ID (optional — leave empty for Dynamic Client
              Registration)
            </label>
            <input
              value={oauthClientId}
              onChange={(e) => setOauthClientId(e.target.value)}
              placeholder="Auto-discovered via RFC 7591 if blank"
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400">
              OAuth Client Secret (optional)
            </label>
            <input
              type="password"
              value={oauthClientSecret}
              onChange={(e) => setOauthClientSecret(e.target.value)}
              placeholder={
                server.credentialsSummary.hasOAuthClientSecret
                  ? "•••••••• (stored)"
                  : "Optional"
              }
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-zinc-400">
              OAuth Scopes (optional space-separated)
            </label>
            <input
              value={oauthScopes}
              onChange={(e) => setOauthScopes(e.target.value)}
              placeholder="read write"
              className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
            />
          </div>
        </>
      )}

      <div className="sm:col-span-2 flex justify-end pt-1">
        <button
          type="submit"
          disabled={saving}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
        >
          {saving ? "Saving & Reconnecting…" : "Save & Reconnect"}
        </button>
      </div>
    </form>
  );
}
