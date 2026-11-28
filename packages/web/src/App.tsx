import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Blocks,
  Code2,
  FileJson,
  FolderSearch,
  Layers,
  Plus,
  Server,
} from "lucide-react";
import {
  api,
  type BinaryAvailability,
  type CallLogEntry,
  type DiscoveredTool,
  type McpServerState,
  type RoxyInfo,
} from "./api";
import { ConnectBanner } from "./components/ConnectBanner";
import { ServersView } from "./components/ServersView";
import { LibraryView } from "./components/LibraryView";
import { PlaygroundView } from "./components/PlaygroundView";
import { InspectorView } from "./components/InspectorView";
import {
  AddServerModal,
  type AddModalMode,
} from "./components/AddServerModal";

type ActiveTab = "servers" | "library" | "playground" | "inspector";

interface ToastItem {
  id: number;
  message: string;
  kind: "ok" | "error";
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("servers");
  const [info, setInfo] = useState<RoxyInfo | null>(null);
  const [servers, setServers] = useState<McpServerState[]>([]);
  const [binaries, setBinaries] = useState<BinaryAvailability | null>(null);
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>([]);

  const [addModalMode, setAddModalMode] = useState<AddModalMode | null>(
    null
  );
  const [playgroundSeedCode, setPlaygroundSeedCode] = useState<
    string | undefined
  >(undefined);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const refreshServersAndInfo = useCallback(async () => {
    try {
      const [infoRes, serversRes] = await Promise.all([
        api.getInfo(),
        api.getServers(),
      ]);
      setInfo(infoRes);
      setBinaries(infoRes.binaries);
      setServers(serversRes.servers);
    } catch {
      // ignore transient startup errors
    }
  }, []);

  const loadInitial = useCallback(async () => {
    try {
      const [infoRes, serversRes, logsRes] = await Promise.all([
        api.getInfo(),
        api.getServers(),
        api.getLogs(150),
      ]);
      setInfo(infoRes);
      setServers(serversRes.servers);
      setBinaries(infoRes.binaries);
      setCallLogs(logsRes.logs);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    }
  }, [notify]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Subscribe to real-time server & call inspector SSE stream
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          type: string;
          serverId?: string;
          line?: { timestamp: string; stream: "stderr" | "system"; message: string };
          entry?: CallLogEntry;
        };

        if (
          parsed.type === "servers_updated" ||
          parsed.type === "server_status"
        ) {
          void refreshServersAndInfo();
        } else if (
          parsed.type === "server_log" &&
          parsed.serverId &&
          parsed.line
        ) {
          const logLine = parsed.line;
          setServers((prev) =>
            prev.map((s) =>
              s.id === parsed.serverId
                ? { ...s, logs: [...s.logs.slice(-199), logLine] }
                : s
            )
          );
        } else if (parsed.type === "call_log" && parsed.entry) {
          const entry = parsed.entry;
          setCallLogs((prev) => [entry, ...prev].slice(0, 300));
        }
      } catch {
        // ignore malformed event
      }
    };
    return () => es.close();
  }, [refreshServersAndInfo]);

  // Listen for OAuth popup completion postMessage (pinned to local origin)
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      try {
        const parsed = new URL(event.origin);
        const isLocal =
          event.origin === window.location.origin ||
          parsed.hostname === "localhost" ||
          parsed.hostname === "127.0.0.1" ||
          parsed.hostname === "[::1]";
        if (!isLocal) return;
      } catch {
        return;
      }

      if (event.data?.type === "roxy-oauth-complete") {
        void refreshServersAndInfo();
        if (event.data.ok) {
          notify("OAuth authorization completed and server connected!");
        }
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [notify, refreshServersAndInfo]);

  const connectedCount = servers.filter((s) => s.status === "connected").length;
  const enabledTools = servers.reduce((acc, s) => acc + s.enabledToolCount, 0);

  const handleTryTool = (tool: DiscoveredTool) => {
    setPlaygroundSeedCode(
      `// Test ${tool.callExpression}\nconst result = await ${tool.callExpression}({});\nconsole.log("Result:", result);\nreturn result;`
    );
    setActiveTab("playground");
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-zinc-950 shadow-sm">
              <Layers className="h-5 w-5 stroke-[2.4]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-zinc-50">
                  Roxy
                </span>
                <span className="rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  OSS Local{info?.version && ` v${info.version}`}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                MCP Hub & Code Mode Gateway
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setAddModalMode("scan")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 cursor-pointer"
            >
              <FolderSearch className="h-3.5 w-3.5 text-emerald-400" />
              Scan Local Apps
            </button>
            <button
              onClick={() => setAddModalMode("import")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 cursor-pointer"
            >
              <FileJson className="h-3.5 w-3.5 text-emerald-400" />
              Import JSON
            </button>
            <button
              onClick={() => setAddModalMode("custom")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Custom MCP
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <ConnectBanner
          info={info}
          connectedCount={connectedCount}
          totalCount={servers.length}
          enabledTools={enabledTools}
          notify={notify}
        />

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800/80 pb-3">
          <TabButton
            active={activeTab === "servers"}
            onClick={() => setActiveTab("servers")}
            icon={<Server className="h-4 w-4" />}
            label="My MCPs"
            badge={String(servers.length)}
          />
          <TabButton
            active={activeTab === "library"}
            onClick={() => setActiveTab("library")}
            icon={<Blocks className="h-4 w-4" />}
            label="Official MCP Store"
          />
          <TabButton
            active={activeTab === "playground"}
            onClick={() => setActiveTab("playground")}
            icon={<Code2 className="h-4 w-4" />}
            label="Code Mode Playground"
          />
          <TabButton
            active={activeTab === "inspector"}
            onClick={() => setActiveTab("inspector")}
            icon={<Activity className="h-4 w-4" />}
            label="Live Call Inspector"
            badge={callLogs.length > 0 ? String(callLogs.length) : undefined}
          />
        </div>

        {/* Active View */}
        {activeTab === "servers" && (
          <ServersView
            servers={servers}
            onRefresh={refreshServersAndInfo}
            onGoToLibrary={() => setActiveTab("library")}
            onOpenAddModal={(mode) => setAddModalMode(mode)}
            onTryToolInPlayground={handleTryTool}
            notify={notify}
          />
        )}

        {activeTab === "library" && (
          <LibraryView
            binaries={binaries}
            installedServers={servers}
            onInstalled={refreshServersAndInfo}
            notify={notify}
          />
        )}

        {activeTab === "playground" && (
          <PlaygroundView
            servers={servers}
            initialCode={playgroundSeedCode}
            notify={notify}
          />
        )}

        {activeTab === "inspector" && (
          <InspectorView
            logs={callLogs}
            onCleared={() => setCallLogs([])}
            notify={notify}
          />
        )}
      </main>

      {addModalMode && (
        <AddServerModal
          initialMode={addModalMode}
          onClose={() => setAddModalMode(null)}
          onAdded={refreshServersAndInfo}
          notify={notify}
        />
      )}

      {/* Toasts */}
      <div className="fixed right-4 bottom-4 z-50 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
              t.kind === "error"
                ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                : "border-emerald-500/40 bg-zinc-900/95 text-emerald-200"
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
        active
          ? "bg-zinc-800 text-zinc-50 shadow-xs"
          : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
      }`}
    >
      <span className={active ? "text-emerald-400" : "text-zinc-500"}>
        {icon}
      </span>
      <span>{label}</span>
      {badge !== undefined && (
        <span
          className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${
            active
              ? "bg-emerald-500/20 text-emerald-300"
              : "bg-zinc-800 text-zinc-400"
          }`}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
