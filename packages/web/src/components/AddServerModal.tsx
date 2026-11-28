import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FileJson,
  FolderSearch,
  KeyRound,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  api,
  type AuthMethod,
  type DetectedClientApp,
  type SupportedClientId,
  type TransportType,
} from "../api";

export type AddModalMode = "scan" | "custom" | "import";

interface AddServerModalProps {
  initialMode: AddModalMode;
  onClose: () => void;
  onAdded: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

const SAMPLE_JSON = `{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    }
  }
}`;

export function AddServerModal({
  initialMode,
  onClose,
  onAdded,
  notify,
}: AddServerModalProps) {
  const [mode, setMode] = useState<AddModalMode>(initialMode);

  // Scan local apps state
  const [scanning, setScanning] = useState(false);
  const [scannedClients, setScannedClients] = useState<DetectedClientApp[]>([]);
  const [selectedEntries, setSelectedEntries] = useState<
    Record<string, boolean>
  >({});
  const [connectApps, setConnectApps] = useState<
    Record<SupportedClientId, boolean>
  >({} as Record<SupportedClientId, boolean>);
  const [disableInSource, setDisableInSource] = useState(false);

  // Custom form state
  const [name, setName] = useState("");
  const [namespace, setNamespace] = useState("");
  const [transport, setTransport] = useState<TransportType>("stdio");
  const [authMethod, setAuthMethod] = useState<AuthMethod>("none");
  const [command, setCommand] = useState("npx");
  const [argsText, setArgsText] = useState("");
  const [cwd, setCwd] = useState("");
  const [url, setUrl] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [envText, setEnvText] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthScopes, setOauthScopes] = useState("");

  // JSON import state
  const [jsonInput, setJsonInput] = useState(SAMPLE_JSON);
  const [submitting, setSubmitting] = useState(false);

  const runClientScan = async () => {
    setScanning(true);
    try {
      const res = await api.scanClients();
      setScannedClients(res.clients);
      const nextSelected: Record<string, boolean> = {};
      for (const app of res.clients) {
        for (const srv of app.servers) {
          if (!srv.alreadyInRoxy) {
            nextSelected[srv.entryId] = true;
          }
        }
      }
      setSelectedEntries(nextSelected);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (mode === "scan") {
      void runClientScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const handleImportScanned = async (e: React.FormEvent) => {
    e.preventDefault();
    const entryIds = Object.entries(selectedEntries)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    const connectClientIds = (
      Object.entries(connectApps) as Array<[SupportedClientId, boolean]>
    )
      .filter(([, checked]) => checked)
      .map(([id]) => id);

    if (entryIds.length === 0 && connectClientIds.length === 0) {
      notify("Select at least one MCP server or client app.", "error");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.importFromClients({
        entryIds,
        disableInSourceClient: disableInSource,
        connectClients: connectClientIds,
      });
      onAdded();
      onClose();
      const parts: string[] = [];
      if (res.servers.length > 0) {
        parts.push(`Imported ${res.servers.length} MCP server(s)`);
      }
      if (res.connectedClients.length > 0) {
        parts.push(`connected ${res.connectedClients.length} app(s) to Roxy`);
      }
      if (res.sourceEntriesKept > 0) {
        notify(
          `${parts.join(" & ")}. Left ${res.sourceEntriesKept} entries enabled in their original clients.`,
          "error"
        );
        return;
      }
      notify(`${parts.join(" & ")}!`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!namespace || namespace === slugify(name)) {
      setNamespace(slugify(val));
    }
  };

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const env: Record<string, string> = {};
      for (const line of envText.split(/\r?\n/)) {
        const idx = line.indexOf("=");
        if (idx > 0) {
          const k = line.slice(0, idx).trim();
          const v = line.slice(idx + 1).trim();
          if (k) env[k] = v;
        }
      }

      const headers: Record<string, string> = {};
      for (const line of headersText.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx > 0) {
          const k = line.slice(0, idx).trim();
          const v = line.slice(idx + 1).trim();
          if (k) headers[k] = v;
        }
      }

      const { server } = await api.createServer({
        name,
        namespace: namespace || slugify(name),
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
        credentials: {
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(bearerToken.trim() ? { bearerToken: bearerToken.trim() } : {}),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(oauthClientId.trim()
            ? { oauthClientId: oauthClientId.trim() }
            : {}),
          ...(oauthClientSecret.trim()
            ? { oauthClientSecret: oauthClientSecret.trim() }
            : {}),
        },
      });

      onAdded();
      onClose();

      if (authMethod === "oauth" && server.status === "needs_auth") {
        const oauthRes = server.authUrl
          ? { authorizationUrl: server.authUrl }
          : await api.startOAuth(server.id);
        if (oauthRes.authorizationUrl) {
          window.open(
            oauthRes.authorizationUrl,
            "roxy_oauth",
            "width=620,height=740"
          );
          notify(`Added ${server.name} — complete OAuth in popup window.`);
          return;
        }
      }

      notify(`Added ${server.name}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const { servers } = await api.importJson(jsonInput);
      onAdded();
      onClose();
      notify(`Imported ${servers.length} MCP server(s)!`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = Object.values(selectedEntries).filter(Boolean).length;
  const connectAppsCount = Object.values(connectApps).filter(Boolean).length;
  const appsWithContent = scannedClients.filter(
    (c) => c.detected || c.servers.length > 0
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setMode("scan")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                mode === "scan"
                  ? "bg-emerald-500 text-zinc-950 font-semibold"
                  : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <FolderSearch className="h-3.5 w-3.5" />
              Scan Local Apps
            </button>
            <button
              onClick={() => setMode("custom")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                mode === "custom"
                  ? "bg-emerald-500 text-zinc-950 font-semibold"
                  : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Custom MCP
            </button>
            <button
              onClick={() => setMode("import")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                mode === "import"
                  ? "bg-emerald-500 text-zinc-950 font-semibold"
                  : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <FileJson className="h-3.5 w-3.5" />
              Paste JSON
            </button>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === "scan" && (
          <form onSubmit={handleImportScanned} className="mt-4 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs text-zinc-400">
                Auto-detected MCP configurations from AI coding apps on this
                machine. Credentials stay encrypted locally.
              </p>
              <button
                type="button"
                onClick={runClientScan}
                disabled={scanning}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3 w-3 ${scanning ? "animate-spin" : ""}`}
                />
                Rescan
              </button>
            </div>

            {scanning ? (
              <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
                Scanning local AI client configurations…
              </div>
            ) : appsWithContent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 py-10 text-center text-xs text-zinc-500">
                No existing MCP client configuration files detected on this
                machine yet.
              </div>
            ) : (
              <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                {appsWithContent.map((app) => (
                  <div
                    key={app.clientId}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-zinc-100">
                            {app.clientName}
                          </span>
                          {app.roxyConnected && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Connected to Roxy
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500">
                          {app.configPath}
                        </div>
                      </div>

                      {!app.roxyConnected && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                          <input
                            type="checkbox"
                            checked={Boolean(connectApps[app.clientId])}
                            onChange={(e) =>
                              setConnectApps((prev) => ({
                                ...prev,
                                [app.clientId]: e.target.checked,
                              }))
                            }
                            className="h-3.5 w-3.5 accent-emerald-500 cursor-pointer"
                          />
                          <PlugZap className="h-3 w-3" />
                          Add Roxy URL to {app.clientName}
                        </label>
                      )}
                    </div>

                    {app.parseError && (
                      <div className="text-xs text-rose-400">
                        Could not parse config: {app.parseError}
                      </div>
                    )}

                    {app.servers.length === 0 ? (
                      <div className="text-[11px] text-zinc-500">
                        No other MCP servers found in this config.
                      </div>
                    ) : (
                      <div className="space-y-1.5 pt-1">
                        {app.servers.map((srv) => {
                          const checked = Boolean(selectedEntries[srv.entryId]);
                          const secretCount =
                            srv.secretEnvKeys.length +
                            srv.secretHeaderKeys.length;

                          return (
                            <label
                              key={srv.entryId}
                              className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border px-3 py-2 transition ${
                                checked
                                  ? "border-emerald-500/40 bg-emerald-950/15"
                                  : "border-zinc-800/80 bg-zinc-900/60"
                              }`}
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setSelectedEntries((prev) => ({
                                      ...prev,
                                      [srv.entryId]: e.target.checked,
                                    }))
                                  }
                                  className="mt-0.5 h-4 w-4 accent-emerald-500 cursor-pointer"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-medium text-zinc-100">
                                      {srv.name}
                                    </span>
                                    <code className="font-mono text-[10px] text-emerald-300">
                                      tools.{srv.suggestedNamespace}
                                    </code>
                                    {srv.alreadyInRoxy && (
                                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                        Namespace exists
                                      </span>
                                    )}
                                    {secretCount > 0 && (
                                      <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                        <KeyRound className="h-2.5 w-2.5" />
                                        {secretCount} secret(s)
                                      </span>
                                    )}
                                  </div>
                                  <div className="truncate max-w-md font-mono text-[10px] text-zinc-500">
                                    {srv.commandOrUrl}
                                  </div>
                                </div>
                              </div>
                              <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
                                {srv.transport}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {selectedCount > 0 && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={disableInSource}
                  onChange={(e) => setDisableInSource(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500 cursor-pointer"
                />
                <span>
                  Disable imported MCPs in the original client after they connect
                  to Roxy. Roxy saves a config backup before each change.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  submitting || (selectedCount === 0 && connectAppsCount === 0)
                }
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
              >
                {submitting
                  ? "Applying…"
                  : `Import (${selectedCount})${
                      connectAppsCount > 0
                        ? ` & Connect (${connectAppsCount})`
                        : ""
                    }`}
              </button>
            </div>
          </form>
        )}

        {mode === "custom" && (
          <form onSubmit={handleCreateCustom} className="mt-4 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Server Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="My Internal MCP"
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Code Mode Namespace (`tools.&lt;ns&gt;`)
                </label>
                <input
                  required
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  placeholder="my-mcp"
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-emerald-300"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Transport Type
                </label>
                <select
                  value={transport}
                  onChange={(e) => {
                    const next = e.target.value as TransportType;
                    setTransport(next);
                    if (next === "stdio" && authMethod === "oauth") {
                      setAuthMethod("env");
                    }
                  }}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="stdio">Stdio (Local Subprocess)</option>
                  <option value="streamable-http">
                    Streamable HTTP (Remote URL)
                  </option>
                  <option value="sse">SSE (Legacy Remote URL)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Authentication Method
                </label>
                <select
                  value={authMethod}
                  onChange={(e) => setAuthMethod(e.target.value as AuthMethod)}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="none">None</option>
                  <option value="env">Environment Variables</option>
                  {transport !== "stdio" && (
                    <>
                      <option value="bearer">API Key / Bearer Token</option>
                      <option value="header">Custom HTTP Headers</option>
                      <option value="oauth">OAuth 2.1</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            {transport === "stdio" ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300">
                      Command
                    </label>
                    <input
                      required
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="npx"
                      className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300">
                      Working Directory (optional)
                    </label>
                    <input
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                      placeholder="/Users/me/project"
                      className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Arguments (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    placeholder={"-y\n@modelcontextprotocol/server-memory"}
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  MCP Server URL
                </label>
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                />
              </div>
            )}

            {(authMethod === "env" ||
              (transport === "stdio" && authMethod === "none")) && (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Environment Variables (`KEY=VALUE` per line, optional)
                </label>
                <textarea
                  rows={3}
                  value={envText}
                  onChange={(e) => setEnvText(e.target.value)}
                  placeholder={"API_TOKEN=secret_123\nTEAM_ID=abc"}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                />
              </div>
            )}

            {authMethod === "bearer" && (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  API Key / Bearer Token
                </label>
                <input
                  type="password"
                  required
                  value={bearerToken}
                  onChange={(e) => setBearerToken(e.target.value)}
                  placeholder="sk_live_..."
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                />
              </div>
            )}

            {authMethod === "header" && (
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Custom HTTP Headers (`Header: Value` per line)
                </label>
                <textarea
                  rows={3}
                  required
                  value={headersText}
                  onChange={(e) => setHeadersText(e.target.value)}
                  placeholder="X-API-Key: my_key_value"
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                />
              </div>
            )}

            {authMethod === "oauth" && (
              <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <p className="sm:col-span-2 text-xs text-zinc-400">
                  Roxy automatically discovers OAuth 2.1 endpoints & Dynamic
                  Client Registration (RFC 7591). Only fill Client ID/Secret if
                  your server requires pre-registered credentials.
                </p>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">
                    Client ID (optional)
                  </label>
                  <input
                    value={oauthClientId}
                    onChange={(e) => setOauthClientId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400">
                    Client Secret (optional)
                  </label>
                  <input
                    type="password"
                    value={oauthClientSecret}
                    onChange={(e) => setOauthClientSecret(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-400">
                    Scopes (optional)
                  </label>
                  <input
                    value={oauthScopes}
                    onChange={(e) => setOauthScopes(e.target.value)}
                    placeholder="read write"
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Adding…" : "Add MCP Server"}
              </button>
            </div>
          </form>
        )}

        {mode === "import" && (
          <form onSubmit={handleImportJson} className="mt-4 space-y-3.5">
            <p className="text-xs text-zinc-400">
              Paste your existing{" "}
              <code className="text-zinc-200">mcpServers</code> configuration
              from Claude Desktop, Cursor, Windsurf, or OpenCode. Roxy will
              import and connect all entries automatically.
            </p>
            <textarea
              rows={11}
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 font-mono text-xs leading-relaxed text-zinc-100 focus:border-emerald-500/50 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Importing…" : "Import MCP Servers"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function slugify(val: string): string {
  return (
    val
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || ""
  );
}
