import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Gauge,
  Link2,
  Loader2,
  PlugZap,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import {
  api,
  type DetectedClientApp,
  type RoxyInfo,
  type SupportedClientId,
} from "../api";

interface ConnectBannerProps {
  info: RoxyInfo | null;
  connectedCount: number;
  totalCount: number;
  enabledTools: number;
  notify?: (msg: string, kind?: "ok" | "error") => void;
}

const CLIENT_TABS: Array<{ id: SupportedClientId; label: string }> = [
  { id: "opencode", label: "OpenCode" },
  { id: "claude-code", label: "Claude Code" },
  { id: "cursor", label: "Cursor" },
  { id: "claude-desktop", label: "Claude Desktop" },
  { id: "windsurf", label: "Windsurf" },
  { id: "vscode", label: "VS Code" },
];

export function ConnectBanner({
  info,
  connectedCount,
  totalCount,
  enabledTools,
  notify,
}: ConnectBannerProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [activeClient, setActiveClient] =
    useState<SupportedClientId>("opencode");
  const [scannedApps, setScannedApps] = useState<DetectedClientApp[]>([]);
  const [connectingClient, setConnectingClient] = useState(false);

  const mcpUrl = info?.mcpUrl ?? "http://localhost:4123/mcp";
  const sseUrl = info?.sseUrl ?? "http://localhost:4123/sse";

  useEffect(() => {
    if (!showModal) return;
    api
      .scanClients()
      .then((res) => setScannedApps(res.clients))
      .catch(() => {});
  }, [showModal]);

  const copyText = (text: string, setter: (v: boolean) => void) => {
    navigator.clipboard.writeText(text);
    setter(true);
    setTimeout(() => setter(false), 1800);
  };

  const handleOneClickConnectApp = async (clientId: SupportedClientId) => {
    setConnectingClient(true);
    try {
      const res = await api.connectClientApp(clientId);
      const refreshed = await api.scanClients();
      setScannedApps(refreshed.clients);
      notify?.(
        `Connected Roxy in ${res.configPath}${
          res.backupPath ? " (backup saved as .roxy.bak)" : ""
        }`
      );
    } catch (err: unknown) {
      notify?.(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setConnectingClient(false);
    }
  };

  const getSnippet = (clientId: SupportedClientId): string => {
    switch (clientId) {
      case "opencode":
        return JSON.stringify(
          {
            $schema: "https://opencode.ai/config.json",
            mcp: {
              roxy: {
                type: "remote",
                url: mcpUrl,
                enabled: true,
              },
            },
          },
          null,
          2
        );
      case "claude-code":
        return `claude mcp add --transport http roxy ${mcpUrl}`;
      case "cursor":
        return JSON.stringify(
          {
            mcpServers: {
              roxy: {
                url: mcpUrl,
              },
            },
          },
          null,
          2
        );
      case "claude-desktop":
        return JSON.stringify(
          {
            mcpServers: {
              roxy: {
                command: "npx",
                args: ["-y", "mcp-remote", mcpUrl],
              },
            },
          },
          null,
          2
        );
      case "windsurf":
        return JSON.stringify(
          {
            mcpServers: {
              roxy: {
                serverUrl: mcpUrl,
              },
            },
          },
          null,
          2
        );
      case "vscode":
        return JSON.stringify(
          {
            servers: {
              roxy: {
                type: "http",
                url: mcpUrl,
              },
            },
          },
          null,
          2
        );
    }
  };

  const currentAppStatus = scannedApps.find((a) => a.clientId === activeClient);

  return (
    <>
      <div className="rounded-2xl border border-zinc-800/90 bg-gradient-to-br from-zinc-900/95 via-zinc-900/70 to-emerald-950/20 p-5 shadow-lg">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                Unified Code Mode Endpoint
              </span>
              <span className="text-xs text-zinc-400">
                {connectedCount}/{totalCount} MCPs online · {enabledTools} tools
                indexed behind 2 Code Mode tools (`search` + `execute`)
              </span>
            </div>
            <p className="text-sm text-zinc-400">
              Connect this single URL to your AI coding agent — every enabled MCP
              server is available automatically without bloating context.
            </p>

            {/* Context Token Usage Comparison */}
            {info?.contextStats && (
              <div className="pt-1.5">
                {enabledTools > 0 ? (
                  <div className="inline-flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/75 px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-zinc-400">
                      <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Direct tools (est.):</span>
                      <span className="font-mono font-medium text-rose-300/90 line-through decoration-rose-400/60">
                        ~{formatTokens(info.contextStats.withoutCodeModeTokens)}{" "}
                        tokens
                      </span>
                    </span>

                    <ArrowRight className="h-3.5 w-3.5 text-zinc-600" />

                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <span>With Code Mode:</span>
                      <span className="font-mono font-semibold text-emerald-300">
                        ~{formatTokens(info.contextStats.withCodeModeTokens)}{" "}
                        tokens
                      </span>
                    </span>

                    {info.contextStats.savedTokens > 0 && (
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                        ~{info.contextStats.savingsPercent}% less context (~
                        {formatTokens(info.contextStats.savedTokens)} saved)
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-1.5 text-xs text-zinc-500">
                    <Gauge className="h-3.5 w-3.5 text-zinc-500" />
                    <span>
                      Estimated Code Mode context:{" "}
                      <span className="font-mono text-zinc-300">
                        ~{formatTokens(info.contextStats.withCodeModeTokens)}{" "}
                        tokens
                      </span>{" "}
                      · Connect an MCP server to see estimated savings
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center rounded-xl border border-zinc-800 bg-zinc-950/90 px-3 py-2 font-mono text-xs sm:text-sm text-zinc-100">
              <Link2 className="mr-2 h-4 w-4 shrink-0 text-emerald-400" />
              <span className="select-all">{mcpUrl}</span>
              <button
                onClick={() => copyText(mcpUrl, setCopiedUrl)}
                className="ml-3 inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 font-sans text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
                title="Copy Streamable HTTP MCP URL"
              >
                {copiedUrl ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy URL
                  </>
                )}
              </button>
            </div>

            <button
              onClick={() => setShowModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-zinc-900 px-3.5 py-2.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 cursor-pointer"
            >
              <Terminal className="h-4 w-4 text-emerald-400" />
              Client Configs
            </button>
          </div>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
              <div className="flex items-center gap-2.5">
                <Code2 className="h-5 w-5 text-emerald-400" />
                <h2 className="text-base font-semibold text-zinc-100">
                  Connect Roxy to Your AI Client
                </h2>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              {CLIENT_TABS.map((tab) => {
                const status = scannedApps.find((a) => a.clientId === tab.id);
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveClient(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                      activeClient === tab.id
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        : "bg-zinc-800/70 text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {status?.roxyConnected && (
                      <Check className="h-3 w-3 text-emerald-400" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* 1-Click Auto-Connect Strip */}
            {currentAppStatus && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5">
                <div className="min-w-0 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-200">
                      {currentAppStatus.roxyConnected
                        ? `${currentAppStatus.clientName} is connected to Roxy`
                        : `1-Click Setup for ${currentAppStatus.clientName}`}
                    </span>
                    {currentAppStatus.roxyConnected && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Connected
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                    {currentAppStatus.configPath}
                  </div>
                </div>

                <button
                  onClick={() => handleOneClickConnectApp(activeClient)}
                  disabled={connectingClient}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                >
                  {connectingClient ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Writing…
                    </>
                  ) : (
                    <>
                      <PlugZap className="h-3.5 w-3.5" />
                      {currentAppStatus.roxyConnected
                        ? "Update Roxy Entry"
                        : `Connect ${currentAppStatus.clientName} to Roxy`}
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="mt-4 relative">
              <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-200">
                {getSnippet(activeClient)}
              </pre>
              <button
                onClick={() =>
                  copyText(getSnippet(activeClient), setCopiedSnippet)
                }
                className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
              >
                {copiedSnippet ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-1 rounded-xl border border-zinc-800/70 bg-zinc-950/60 px-3.5 py-2.5 text-xs text-zinc-400">
              <div>
                <span className="font-medium text-zinc-300">
                  Streamable HTTP (Recommended):
                </span>{" "}
                <code className="text-emerald-300">{mcpUrl}</code>
              </div>
              <div>
                <span className="font-medium text-zinc-300">
                  Legacy SSE Fallback:
                </span>{" "}
                <code className="text-zinc-300">{sseUrl}</code>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(2)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  return count.toLocaleString();
}
