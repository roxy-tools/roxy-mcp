import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Loader2,
  Play,
  Plus,
  Search,
} from "lucide-react";
import {
  api,
  type ExecuteCodeResult,
  type McpServerState,
  type SearchToolsResult,
} from "../api";

interface PlaygroundViewProps {
  servers: McpServerState[];
  initialCode?: string;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

const DEFAULT_SNIPPET = `// Discover connected MCP namespaces & tools inside QuickJS Code Mode:
const catalog = search({ limit: 10 });
console.log("Connected namespaces:", catalog.connectedNamespaces);

return {
  connectedNamespaces: catalog.connectedNamespaces,
  sampleTools: catalog.items.map((t) => t.path),
};`;

export function PlaygroundView({
  servers,
  initialCode,
  notify,
}: PlaygroundViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchNs, setSearchNs] = useState("");
  const [searchRes, setSearchRes] = useState<SearchToolsResult | null>(null);
  const [searching, setSearching] = useState(false);

  const [code, setCode] = useState(initialCode || DEFAULT_SNIPPET);
  const [running, setRunning] = useState(false);
  const [execRes, setExecRes] = useState<ExecuteCodeResult | null>(null);

  useEffect(() => {
    if (initialCode) {
      setCode(initialCode);
    }
  }, [initialCode]);

  useEffect(() => {
    void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers.length]);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSearching(true);
    try {
      const res = await api.playgroundSearch({
        query: searchQuery || undefined,
        namespace: searchNs || undefined,
        limit: 30,
      });
      setSearchRes(res);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSearching(false);
    }
  };

  const runExecute = async () => {
    if (!code.trim()) return;
    setRunning(true);
    try {
      const res = await api.playgroundExecute(code);
      setExecRes(res);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRunning(false);
    }
  };

  const insertToolCall = (callPath: string) => {
    const snippet = `const res = await ${callPath}({});\nreturn res;`;
    setCode((prev) =>
      prev.trim() === DEFAULT_SNIPPET.trim() ? snippet : `${prev}\n\n${snippet}`
    );
  };

  const connectedServers = servers.filter((s) => s.status === "connected");

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left Pane: `search` Explorer */}
      <div className="lg:col-span-5 flex flex-col rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Search className="h-4 w-4 text-emerald-400" />
            1. Test `search` Tool
          </h3>
          <span className="text-[11px] text-zinc-500">
            {searchRes ? `${searchRes.total} tools indexed` : ""}
          </span>
        </div>

        <form onSubmit={runSearch} className="mt-3 flex flex-col gap-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search keywords (e.g. create, issue, graph)…"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
            <select
              value={searchNs}
              onChange={(e) => setSearchNs(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200"
            >
              <option value="">All namespaces</option>
              {connectedServers.map((s) => (
                <option key={s.id} value={s.namespace}>
                  {s.namespace}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={searching}
              className="rounded-xl bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-700 cursor-pointer"
            >
              {searching ? "…" : "Search"}
            </button>
          </div>
        </form>

        <div className="mt-3 max-h-[520px] flex-1 space-y-2 overflow-y-auto pr-1">
          {!searchRes || searchRes.items.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              No matching enabled tools. Connect an MCP server from the Library
              to explore its TypeScript signatures here.
            </div>
          ) : (
            searchRes.items.map((item) => (
              <div
                key={`${item.namespace}.${item.name}`}
                className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <code className="font-mono text-xs font-semibold text-emerald-300">
                    {item.path}
                  </code>
                  <button
                    onClick={() => insertToolCall(item.path)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                    title="Insert into execute editor"
                  >
                    <Plus className="h-3 w-3" />
                    Insert
                  </button>
                </div>
                {item.description && (
                  <p className="mt-1 text-[11px] text-zinc-400 line-clamp-2">
                    {item.description}
                  </p>
                )}
                <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-900/90 p-2 font-mono text-[10px] text-zinc-300">
                  {item.signature}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Pane: `execute` Sandbox Runner */}
      <div className="lg:col-span-7 flex flex-col gap-4">
        <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Code2 className="h-4 w-4 text-emerald-400" />
              2. Test `execute` Sandbox (QuickJS WASM)
            </h3>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCode(DEFAULT_SNIPPET)}
                className="rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Reset Example
              </button>
              <button
                onClick={runExecute}
                disabled={running}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                {running ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Running…
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Run Code (⌘+Enter)
                  </>
                )}
              </button>
            </div>
          </div>

          <textarea
            rows={12}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void runExecute();
              }
            }}
            spellCheck={false}
            className="mt-3 w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 font-mono text-xs leading-relaxed text-zinc-100 focus:border-emerald-500/50 focus:outline-none"
          />
        </div>

        {/* Execution Output */}
        {execRes && (
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {execRes.ok ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Success
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Execution Failed
                  </span>
                )}
                <span className="text-xs text-zinc-400">
                  {execRes.durationMs}ms · {execRes.toolCalls.length} upstream
                  MCP call(s)
                </span>
              </div>
            </div>

            {execRes.error && (
              <pre className="overflow-x-auto rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 font-mono text-xs text-rose-200">
                {execRes.error}
              </pre>
            )}

            {execRes.ok && (
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Return Value
                </div>
                <pre className="max-h-72 overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-emerald-200">
                  {execRes.result === undefined
                    ? "undefined"
                    : JSON.stringify(execRes.result, null, 2)}
                </pre>
              </div>
            )}

            {execRes.logs.length > 0 && (
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Console Output
                </div>
                <pre className="max-h-40 overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-300">
                  {execRes.logs.join("\n")}
                </pre>
              </div>
            )}

            {execRes.toolCalls.length > 0 && (
              <div>
                <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Upstream MCP Tool Calls ({execRes.toolCalls.length})
                </div>
                <div className="space-y-1.5">
                  {execRes.toolCalls.map((sub, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs"
                    >
                      <span className="text-zinc-200">
                        tools.{sub.namespace}.{sub.toolName}
                      </span>
                      <span
                        className={
                          sub.status === "ok"
                            ? "text-emerald-400"
                            : "text-rose-400"
                        }
                      >
                        {sub.status.toUpperCase()} · {sub.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
