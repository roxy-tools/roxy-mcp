import { useEffect, useState } from "react";
import {
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Search,
  Terminal,
  X,
} from "lucide-react";
import {
  api,
  type BinaryAvailability,
  type McpServerState,
  type RegistryServerItem,
} from "../api";

interface LibraryViewProps {
  binaries: BinaryAvailability | null;
  installedServers: McpServerState[];
  onInstalled: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

const QUICK_TOPICS = [
  { label: "All", query: "" },
  { label: "GitHub", query: "github" },
  { label: "Playwright", query: "playwright" },
  { label: "Supabase", query: "supabase" },
  { label: "Postgres", query: "postgres" },
  { label: "Sentry", query: "sentry" },
  { label: "Slack", query: "slack" },
  { label: "Notion", query: "notion" },
  { label: "Linear", query: "linear" },
  { label: "Cloudflare", query: "cloudflare" },
  { label: "Stripe", query: "stripe" },
  { label: "Docker", query: "docker" },
] as const;

export function LibraryView({
  binaries,
  installedServers,
  onInstalled,
  notify,
}: LibraryViewProps) {
  const [regQuery, setRegQuery] = useState("");
  const [activeChip, setActiveChip] = useState("");
  const [regItems, setRegItems] = useState<RegistryServerItem[]>([]);
  const [regNextCursor, setRegNextCursor] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  const [activeRegItem, setActiveRegItem] = useState<RegistryServerItem | null>(
    null
  );
  const [selectedOptionId, setSelectedOptionId] = useState<string>("");
  const [regFieldValues, setRegFieldValues] = useState<Record<string, string>>(
    {}
  );
  const [regCustomNs, setRegCustomNs] = useState("");
  const [regInstalling, setRegInstalling] = useState(false);

  const installedNamespaces = new Set(
    installedServers.map((s) => s.namespace.toLowerCase())
  );

  const fetchRegistry = async (queryText: string, cursor?: string) => {
    setRegLoading(true);
    setRegError(null);
    try {
      const res = await api.searchRegistry({
        query: queryText.trim() || undefined,
        cursor,
        limit: 24,
      });
      setRegItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
      setRegNextCursor(res.nextCursor);
    } catch (err: unknown) {
      setRegError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegLoading(false);
    }
  };

  useEffect(() => {
    void fetchRegistry("");
  }, []);

  const handleSelectChip = (chipQuery: string) => {
    setActiveChip(chipQuery);
    setRegQuery(chipQuery);
    void fetchRegistry(chipQuery);
  };

  const handlePostInstallAuth = async (
    server: McpServerState,
    displayName: string
  ) => {
    if (server.status === "needs_auth") {
      if (server.authUrl) {
        window.open(server.authUrl, "roxy_oauth", "width=620,height=740");
        notify(`Added ${displayName} — complete sign-in in the OAuth window.`);
        return;
      }
      if (server.authMethod === "oauth" || server.transport !== "stdio") {
        try {
          const oauthRes = await api.startOAuth(server.id);
          if (oauthRes.authorizationUrl) {
            window.open(
              oauthRes.authorizationUrl,
              "roxy_oauth",
              "width=620,height=740"
            );
            notify(
              `Added ${displayName} — complete sign-in in the OAuth window.`
            );
            return;
          }
        } catch {
          // Server requires manual API token rather than OAuth; configurable in My MCPs
        }
      }
      notify(
        `Added ${displayName} — authentication required (configure in My MCPs).`
      );
    } else if (server.status === "connected") {
      notify(
        `Installed & connected ${displayName} (${server.toolCount} tools)!`
      );
    } else if (server.status === "error") {
      notify(
        `Added ${displayName}, but connection failed: ${server.error}`,
        "error"
      );
    } else {
      notify(`Added ${displayName}`);
    }
  };

  const openRegistryInstallModal = (item: RegistryServerItem) => {
    const firstOpt = item.installOptions[0];
    if (!firstOpt) return;

    const defaults: Record<string, string> = {};
    for (const opt of item.installOptions) {
      for (const f of opt.fields) {
        if (f.defaultValue) defaults[f.key] = f.defaultValue;
      }
    }
    setSelectedOptionId(firstOpt.id);
    setRegFieldValues(defaults);
    setRegCustomNs(item.suggestedNamespace);
    setActiveRegItem(item);
  };

  const performRegistryInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRegItem) return;
    setRegInstalling(true);
    try {
      const { server } = await api.installFromRegistry(
        activeRegItem,
        selectedOptionId,
        regFieldValues,
        regCustomNs.trim() || undefined
      );
      const title = activeRegItem.title;
      setActiveRegItem(null);
      onInstalled();
      await handlePostInstallAuth(server, title);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRegInstalling(false);
    }
  };

  const activeRegOption =
    activeRegItem?.installOptions.find((o) => o.id === selectedOptionId) ??
    activeRegItem?.installOptions[0];

  const activeRegMissingBin =
    activeRegOption?.requiredBinary &&
    binaries &&
    !binaries[activeRegOption.requiredBinary];

  return (
    <div className="space-y-5">
      {/* Search Bar + Local Runtimes Row */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveChip(regQuery.trim().toLowerCase());
            void fetchRegistry(regQuery);
          }}
          className="flex flex-1 max-w-xl items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-zinc-500" />
            <input
              type="text"
              value={regQuery}
              onChange={(e) => setRegQuery(e.target.value)}
              placeholder="Search Official MCP Registry (registry.modelcontextprotocol.io)…"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pr-3 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/50 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={regLoading}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
          >
            {regLoading ? "Searching…" : "Search"}
          </button>
        </form>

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

      {/* Quick-Search Topic Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_TOPICS.map((chip) => {
          const isSelected = activeChip === chip.query;
          return (
            <button
              key={chip.label}
              onClick={() => handleSelectChip(chip.query)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                isSelected
                  ? "bg-emerald-500 text-zinc-950 font-semibold"
                  : "border border-zinc-800/90 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {regError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-300">
          Failed to reach Official MCP Registry: {regError}
        </div>
      )}

      {regLoading && regItems.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
          Fetching servers from Official MCP Registry…
        </div>
      ) : regItems.length === 0 && !regError ? (
        <div className="py-14 text-center text-xs text-zinc-500">
          No installable MCP servers matched "{regQuery}". Try another keyword.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {regItems.map((item) => {
            const alreadyHasNs = installedNamespaces.has(
              item.suggestedNamespace.toLowerCase()
            );
            const docLink = item.websiteUrl || item.repositoryUrl;

            return (
              <div
                key={item.name}
                className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-5 transition hover:border-zinc-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {item.iconUrl ? (
                        <img
                          src={item.iconUrl}
                          alt=""
                          className="mt-0.5 h-6 w-6 shrink-0 rounded-md object-contain bg-zinc-800"
                        />
                      ) : (
                        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" />
                      )}
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold text-zinc-100">
                          {item.title}
                        </h3>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          {item.name} · v{item.version}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {item.deprecated && (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          Deprecated
                        </span>
                      )}
                      {alreadyHasNs && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                          <Check className="h-3 w-3" />
                          Added
                        </span>
                      )}
                      {docLink && (
                        <a
                          href={docLink}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
                          title="Repository / Website"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-zinc-400 line-clamp-3">
                    {item.description}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-zinc-800/70 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 text-[10px] text-zinc-400">
                    {item.installOptions.map((opt) => (
                      <span
                        key={opt.id}
                        className="rounded-md bg-zinc-800 px-2 py-0.5 uppercase"
                      >
                        {opt.kind === "remote"
                          ? "remote"
                          : opt.requiredBinary ?? "stdio"}
                      </span>
                    ))}
                  </div>

                  <button
                    onClick={() => openRegistryInstallModal(item)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Install
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {regNextCursor && (
        <div className="flex justify-center pt-2">
          <button
            onClick={() => void fetchRegistry(regQuery, regNextCursor)}
            disabled={regLoading}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            {regLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </>
            ) : (
              "Load More from Official Registry"
            )}
          </button>
        </div>
      )}

      {/* Official MCP Registry Install Modal */}
      {activeRegItem && activeRegOption && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div>
                <h3 className="text-base font-semibold text-zinc-100">
                  Install {activeRegItem.title}
                </h3>
                <p className="font-mono text-[11px] text-zinc-500">
                  {activeRegItem.name} · v{activeRegItem.version}
                </p>
              </div>
              <button
                onClick={() => setActiveRegItem(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={performRegistryInstall} className="mt-4 space-y-3.5">
              {activeRegItem.installOptions.length > 1 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Connection Method (Remote selected by default)
                  </label>
                  <select
                    value={activeRegOption.id}
                    onChange={(e) => setSelectedOptionId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                  >
                    {activeRegItem.installOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-400">
                  Namespace in Code Mode (`tools.&lt;namespace&gt;`)
                </label>
                <input
                  value={regCustomNs}
                  onChange={(e) => setRegCustomNs(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-emerald-300"
                />
              </div>

              {/* Transparent Endpoint / Command Preview */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  {activeRegOption.kind === "remote" ? (
                    <>
                      <Globe className="h-3.5 w-3.5 text-emerald-400" />
                      Remote MCP Endpoint
                    </>
                  ) : (
                    <>
                      <Terminal className="h-3.5 w-3.5 text-amber-400" />
                      Local Subprocess Command (Community Package)
                    </>
                  )}
                </div>
                <code className="mt-1 block break-all font-mono text-xs text-zinc-200">
                  {activeRegOption.preview}
                </code>
              </div>

              {activeRegMissingBin && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-200">
                  Requires{" "}
                  <code className="font-mono">
                    {activeRegOption.requiredBinary}
                  </code>{" "}
                  installed locally to run this package.
                </div>
              )}

              {activeRegOption.fields.map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-zinc-300">
                    {field.label}{" "}
                    {!field.required && (
                      <span className="text-zinc-500">(optional)</span>
                    )}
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
                    value={regFieldValues[field.key] ?? ""}
                    onChange={(e) =>
                      setRegFieldValues((prev) => ({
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
                  onClick={() => setActiveRegItem(null)}
                  className="rounded-xl border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={regInstalling || Boolean(activeRegMissingBin)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
                >
                  {regInstalling ? "Installing…" : "Install & Connect"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
