import { useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Trash2,
} from "lucide-react";
import { api, type CallLogEntry } from "../api";

interface InspectorViewProps {
  logs: CallLogEntry[];
  onCleared: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

export function InspectorView({
  logs,
  onCleared,
  notify,
}: InspectorViewProps) {
  const [sourceFilter, setSourceFilter] = useState<"all" | "mcp" | "playground">(
    "all"
  );
  const [kindFilter, setKindFilter] = useState<
    "all" | "execute" | "search" | "upstream_tool"
  >("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleClear = async () => {
    try {
      await api.clearLogs();
      onCleared();
      notify("Cleared call inspector history");
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const filtered = logs.filter((entry) => {
    if (sourceFilter !== "all" && entry.source !== sourceFilter) return false;
    if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sourceFilter}
            onChange={(e) =>
              setSourceFilter(e.target.value as typeof sourceFilter)
            }
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200"
          >
            <option value="all">All Sources</option>
            <option value="mcp">External AI Clients (/mcp)</option>
            <option value="playground">Admin Playground</option>
          </select>

          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200"
          >
            <option value="all">All Event Types</option>
            <option value="execute">execute (Sandbox Script)</option>
            <option value="search">search (Catalog Lookup)</option>
            <option value="upstream_tool">Upstream MCP Tool Calls</option>
          </select>
        </div>

        <button
          onClick={handleClear}
          disabled={logs.length === 0}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 disabled:opacity-40 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear Logs
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 py-16 text-center">
          <Activity className="h-8 w-8 text-zinc-600" />
          <p className="mt-3 text-sm font-medium text-zinc-300">
            Waiting for Code Mode activity…
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Every `search`, `execute`, and upstream MCP call streams here in
            real time.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((entry) => {
            const expanded = Boolean(expandedIds[entry.id]);
            return (
              <div
                key={entry.id}
                className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-900/60"
              >
                <div
                  onClick={() => toggleExpand(entry.id)}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-zinc-800/30"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
                    )}
                    {entry.status === "ok" ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    )}

                    <KindBadge kind={entry.kind} />

                    <code className="truncate font-mono text-xs text-zinc-200">
                      {entry.kind === "upstream_tool"
                        ? `tools.${entry.namespace}.${entry.toolName}`
                        : entry.toolName}
                    </code>

                    <span className="hidden sm:inline truncate max-w-md text-xs text-zinc-500">
                      {entry.inputSummary}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                    <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] uppercase">
                      {entry.source}
                    </span>
                    <span className="font-mono">{entry.durationMs}ms</span>
                    <span className="text-zinc-500">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-zinc-800 bg-zinc-950/80 p-4 space-y-3 text-xs">
                    <div>
                      <div className="mb-1 text-[11px] font-medium uppercase text-zinc-500">
                        Input / Script
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 p-2.5 font-mono text-zinc-200">
                        {entry.inputSummary}
                      </pre>
                    </div>

                    <div>
                      <div className="mb-1 text-[11px] font-medium uppercase text-zinc-500">
                        {entry.status === "ok" ? "Result Summary" : "Error"}
                      </div>
                      <pre
                        className={`overflow-x-auto rounded-lg border p-2.5 font-mono ${
                          entry.status === "ok"
                            ? "border-zinc-800 bg-zinc-900 text-emerald-200"
                            : "border-rose-500/30 bg-rose-950/30 text-rose-200"
                        }`}
                      >
                        {entry.error || entry.outputSummary}
                      </pre>
                    </div>

                    {entry.logs.length > 0 && (
                      <div>
                        <div className="mb-1 text-[11px] font-medium uppercase text-zinc-500">
                          Console Logs
                        </div>
                        <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 p-2.5 font-mono text-zinc-300">
                          {entry.logs.join("\n")}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function KindBadge({ kind }: { kind: CallLogEntry["kind"] }) {
  switch (kind) {
    case "execute":
      return (
        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
          execute
        </span>
      );
    case "search":
      return (
        <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-300">
          search
        </span>
      );
    case "upstream_tool":
      return (
        <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-violet-300">
          mcp.call
        </span>
      );
  }
}
