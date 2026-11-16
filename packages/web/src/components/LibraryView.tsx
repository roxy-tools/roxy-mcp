import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  api,
  type BinaryAvailability,
  type CatalogEntry,
  type McpServerState,
} from "../api";

interface LibraryViewProps {
  items: CatalogEntry[];
  categories: string[];
  binaries: BinaryAvailability | null;
  installedServers: McpServerState[];
  onInstalled: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

export function LibraryView({
  items,
  categories,
  binaries,
  installedServers,
  onInstalled,
  notify,
}: LibraryViewProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [activePromptItem, setActivePromptItem] = useState<CatalogEntry | null>(
    null
  );
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [customNs, setCustomNs] = useState("");

  const installedCatalogIds = new Set(
    installedServers.map((s) => s.catalogId).filter(Boolean)
  );

  const filtered = items.filter((item) => {
    if (category !== "All" && item.category !== category) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.namespace.toLowerCase().includes(q)
    );
  });

  const performInstall = async (
    entry: CatalogEntry,
    values: Record<string, string>,
    ns?: string
  ) => {
    setInstallingId(entry.id);
    try {
      const { server } = await api.addFromCatalog(
        entry.id,
        values,
        ns?.trim() || undefined
      );
      setActivePromptItem(null);
      onInstalled();

      if (entry.authMethod === "oauth" && server.status === "needs_auth") {
        if (server.authUrl) {
          window.open(server.authUrl, "roxy_oauth", "width=620,height=740");
          notify(
            `Added ${entry.name} — complete sign-in in the OAuth window.`
          );
        } else {
          const oauthRes = await api.startOAuth(server.id);
          if (oauthRes.authorizationUrl) {
            window.open(
              oauthRes.authorizationUrl,
              "roxy_oauth",
              "width=620,height=740"
            );
            notify(
              `Added ${entry.name} — complete sign-in in the OAuth window.`
            );
          }
        }
      } else if (server.status === "connected") {
        notify(
          `Installed & connected ${entry.name} (${server.toolCount} tools)!`
        );
      } else if (server.status === "error") {
        notify(
          `Added ${entry.name}, but connection failed: ${server.error}`,
          "error"
        );
      } else {
        notify(`Added ${entry.name}`);
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInstallingId(null);
    }
  };

  const handleOneClick = (entry: CatalogEntry) => {
    if (entry.fields && entry.fields.length > 0) {
      const defaults: Record<string, string> = {};
      for (const f of entry.fields) {
        defaults[f.key] = f.defaultValue ?? "";
      }
      setFieldValues(defaults);
      setCustomNs(entry.namespace);
      setActivePromptItem(entry);
      return;
    }
    void performInstall(entry, {});
  };

  return (
    <div className="space-y-5">
      {/* Search + Runtimes Row */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search 1-click MCP library…"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pr-3 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/50 focus:outline-none"
          />
        </div>

        {binaries && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <span>Local runtimes:</span>
            {(["npx", "uvx", "docker"] as const).map((bin) => (
              <span
                key={bin}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] ${
                  binaries[bin]
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-800 bg-zinc-900 text-zinc-500"
                }`}
              >
                {bin} {binaries[bin] ? "✓" : "–"}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              category === cat
                ? "bg-emerald-500 text-zinc-950"
                : "border border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Catalog Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((item) => {
          const isInstalled = installedCatalogIds.has(item.id);
          const isInstalling = installingId === item.id;
          const missingBin =
            item.requiredBinary &&
            binaries &&
            !binaries[item.requiredBinary as keyof BinaryAvailability];

          return (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-5 transition hover:border-zinc-700"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: item.accentColor }}
                      />
                      <h3 className="font-semibold text-zinc-100">
                        {item.name}
                      </h3>
                    </div>
                    <code className="mt-1 inline-block font-mono text-[11px] text-emerald-400/90">
                      tools.{item.namespace}
                    </code>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isInstalled && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        <Check className="h-3 w-3" />
                        Added
                      </span>
                    )}
                    {item.homepageUrl && (
                      <a
                        href={item.homepageUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
                        title="Documentation"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-zinc-400">
                  {item.description}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-zinc-800/70 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                  <span className="rounded-md bg-zinc-800 px-2 py-0.5 uppercase">
                    {item.transport === "stdio"
                      ? item.requiredBinary ?? "stdio"
                      : "remote"}
                  </span>
                  {item.authMethod === "oauth" && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-indigo-300">
                      <KeyRound className="h-3 w-3" />
                      OAuth
                    </span>
                  )}
                  {item.authMethod !== "none" &&
                    item.authMethod !== "oauth" && (
                      <span className="rounded-md bg-zinc-800 px-2 py-0.5">
                        API Key
                      </span>
                    )}
                </div>

                <button
                  onClick={() => handleOneClick(item)}
                  disabled={isInstalling || Boolean(missingBin)}
                  title={
                    missingBin
                      ? `Requires "${item.requiredBinary}" installed locally`
                      : undefined
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  {isInstalling ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Adding…
                    </>
                  ) : missingBin ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Needs {item.requiredBinary}
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      {isInstalled ? "Add Another" : "1-Click Add"}
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Required Fields Setup Modal */}
      {activePromptItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-base font-semibold text-zinc-100">
                Configure {activePromptItem.name}
              </h3>
              <button
                onClick={() => setActivePromptItem(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void performInstall(activePromptItem, fieldValues, customNs);
              }}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label className="block text-xs font-medium text-zinc-400">
                  Namespace in Code Mode
                </label>
                <input
                  value={customNs}
                  onChange={(e) => setCustomNs(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-emerald-300"
                />
              </div>

              {(activePromptItem.fields ?? []).map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-zinc-300">
                    {field.label}
                  </label>
                  {field.description && (
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      {field.description}
                    </p>
                  )}
                  <input
                    type={field.secret ? "password" : "text"}
                    required={field.required}
                    placeholder={field.placeholder}
                    value={fieldValues[field.key] ?? ""}
                    onChange={(e) =>
                      setFieldValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="mt-1.5 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500/50 focus:outline-none"
                  />
                </div>
              ))}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActivePromptItem(null)}
                  className="rounded-xl border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={installingId === activePromptItem.id}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                >
                  {installingId === activePromptItem.id
                    ? "Connecting…"
                    : "Add & Connect"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
