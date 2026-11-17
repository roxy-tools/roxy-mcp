import { getQuickJS, type QuickJSDeferredPromise, type QuickJSWASMModule } from "quickjs-emscripten";
import type {
  DiscoveredTool,
  ExecuteCodeResult,
  ExecuteSubCall,
  SearchToolItem,
  SearchToolsInput,
  SearchToolsResult,
} from "./types.js";

let quickJsPromise: Promise<QuickJSWASMModule> | null = null;

function getQuickJsSingleton(): Promise<QuickJSWASMModule> {
  if (!quickJsPromise) {
    quickJsPromise = getQuickJS();
  }
  return quickJsPromise;
}

export interface ToolProvider {
  getEnabledTools(workspaceId?: string): Array<{
    serverName: string;
    namespace: string;
    tool: DiscoveredTool;
  }>;
  getConnectedNamespacesSummary(workspaceId?: string): Array<{
    namespace: string;
    name: string;
    toolCount: number;
  }>;
  invokeUpstreamTool(
    namespace: string,
    toolName: string,
    args: Record<string, unknown>,
    workspaceId?: string
  ): Promise<unknown>;
}

export function searchCatalogTools(
  provider: ToolProvider,
  input: SearchToolsInput = {},
  workspaceId = "default"
): SearchToolsResult {
  const allEntries = provider.getEnabledTools(workspaceId);
  const connectedNamespaces = provider.getConnectedNamespacesSummary(workspaceId);

  const nsFilter = input.namespace?.trim().toLowerCase();
  const rawQuery = input.query?.trim().toLowerCase() ?? "";
  const queryTokens = rawQuery
    .split(/[\s._/-]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const scored: Array<{ score: number; item: SearchToolItem }> = [];

  for (const { serverName, namespace, tool } of allEntries) {
    if (nsFilter && namespace.toLowerCase() !== nsFilter) {
      continue;
    }

    const item: SearchToolItem = {
      server: serverName,
      namespace,
      name: tool.name,
      path: tool.callExpression,
      description: tool.description,
      signature: tool.signature,
    };

    if (queryTokens.length === 0) {
      scored.push({ score: 1, item });
      continue;
    }

    const nameLower = tool.name.toLowerCase();
    const nsLower = namespace.toLowerCase();
    const descLower = tool.description.toLowerCase();
    const sigLower = tool.signature.toLowerCase();

    let score = 0;
    if (nameLower === rawQuery) score += 100;
    else if (nameLower.includes(rawQuery)) score += 50;
    if (nsLower === rawQuery) score += 45;

    let matchedTokens = 0;
    for (const token of queryTokens) {
      let tokenHit = false;
      if (nameLower.includes(token)) {
        score += 25;
        tokenHit = true;
      }
      if (nsLower.includes(token)) {
        score += 18;
        tokenHit = true;
      }
      if (descLower.includes(token)) {
        score += 10;
        tokenHit = true;
      }
      if (sigLower.includes(token)) {
        score += 4;
        tokenHit = true;
      }
      if (tokenHit) matchedTokens++;
    }

    if (matchedTokens > 0) {
      // Bonus if all query tokens matched somewhere
      if (matchedTokens === queryTokens.length) {
        score += 30;
      }
      scored.push({ score, item });
    }
  }

  if (queryTokens.length > 0) {
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.item.namespace.localeCompare(b.item.namespace) ||
        a.item.name.localeCompare(b.item.name)
    );
  }

  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 20)));
  const total = scored.length;
  const sliced = scored.slice(offset, offset + limit).map((s) => s.item);
  const remaining = Math.max(0, total - (offset + sliced.length));

  return {
    items: sliced,
    total,
    remaining,
    next: remaining > 0 ? { offset: offset + sliced.length } : null,
    connectedNamespaces,
  };
}

const SANDBOX_BOOTSTRAP = `
(() => {
  const hostLog = globalThis.__roxy_log;
  const hostSearch = globalThis.__roxy_search;
  const hostCallTool = globalThis.__roxy_call_tool;
  delete globalThis.__roxy_log;
  delete globalThis.__roxy_search;
  delete globalThis.__roxy_call_tool;

  function formatArg(val) {
    if (typeof val === "string") return val;
    if (val instanceof Error) return val.stack || val.message || String(val);
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }

  globalThis.console = {
    log: (...args) => hostLog("log", args.map(formatArg).join(" ")),
    info: (...args) => hostLog("info", args.map(formatArg).join(" ")),
    warn: (...args) => hostLog("warn", args.map(formatArg).join(" ")),
    error: (...args) => hostLog("error", args.map(formatArg).join(" ")),
  };

  globalThis.search = (input = {}) => {
    const raw = hostSearch(JSON.stringify(input ?? {}));
    return JSON.parse(raw);
  };

  globalThis.tools = new Proxy(Object.create(null), {
    get(_target, nsProp) {
      if (typeof nsProp !== "string") return undefined;
      return new Proxy(Object.create(null), {
        get(_nsTarget, toolProp) {
          if (typeof toolProp !== "string") return undefined;
          return async (args = {}) => {
            const raw = await hostCallTool(
              nsProp,
              toolProp,
              JSON.stringify(args ?? {})
            );
            return raw === "undefined" ? undefined : JSON.parse(raw);
          };
        },
      });
    },
  });
})();
`;

export interface ExecuteCodeOptions {
  timeoutMs?: number;
  workspaceId?: string;
  onSubCall?: (subCall: ExecuteSubCall) => void;
}

const MIN_EXEC_TIMEOUT_MS = 1_000;
const MAX_EXEC_TIMEOUT_MS = 120_000;
const DEFAULT_EXEC_TIMEOUT_MS = 60_000;

export function clampExecutionTimeoutMs(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_EXEC_TIMEOUT_MS;
  }
  return Math.min(
    MAX_EXEC_TIMEOUT_MS,
    Math.max(MIN_EXEC_TIMEOUT_MS, Math.floor(raw))
  );
}

export async function executeCodeInSandbox(
  provider: ToolProvider,
  code: string,
  options: ExecuteCodeOptions = {}
): Promise<ExecuteCodeResult> {
  const startedAt = Date.now();
  const timeoutMs = clampExecutionTimeoutMs(options.timeoutMs);
  const workspaceId = options.workspaceId ?? "default";
  const deadline = startedAt + timeoutMs;

  const logs: string[] = [];
  const toolCalls: ExecuteSubCall[] = [];

  const QuickJS = await getQuickJsSingleton();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(64 * 1024 * 1024); // 64 MB
  runtime.setMaxStackSize(1024 * 1024); // 1 MB
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  let disposed = false;
  const activeDeferreds = new Set<QuickJSDeferredPromise>();
  const inFlightPromises = new Set<Promise<void>>();

  try {
    // 1. __roxy_log
    const logFn = vm.newFunction("__roxy_log", (levelHandle, msgHandle) => {
      if (logs.length >= 200) return;
      const level = vm.getString(levelHandle);
      const msg = vm.getString(msgHandle);
      logs.push(level === "log" ? msg : `[${level}] ${msg}`);
    });
    vm.setProp(vm.global, "__roxy_log", logFn);
    logFn.dispose();

    // 2. __roxy_search
    const searchFn = vm.newFunction("__roxy_search", (inputJsonHandle) => {
      const raw = vm.getString(inputJsonHandle);
      const parsed = raw ? (JSON.parse(raw) as SearchToolsInput) : {};
      const result = searchCatalogTools(provider, parsed, workspaceId);
      return vm.newString(JSON.stringify(result));
    });
    vm.setProp(vm.global, "__roxy_search", searchFn);
    searchFn.dispose();

    // 3. __roxy_call_tool
    const callToolFn = vm.newFunction(
      "__roxy_call_tool",
      (nsHandle, toolHandle, argsJsonHandle) => {
        const namespace = vm.getString(nsHandle);
        const toolName = vm.getString(toolHandle);
        const argsRaw = vm.getString(argsJsonHandle);

        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = argsRaw ? (JSON.parse(argsRaw) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }

        const deferred = vm.newPromise();
        activeDeferreds.add(deferred);
        const callStart = Date.now();

        const task = provider
          .invokeUpstreamTool(namespace, toolName, parsedArgs, workspaceId)
          .then((res) => {
            const subCall: ExecuteSubCall = {
              namespace,
              toolName,
              args: parsedArgs,
              durationMs: Date.now() - callStart,
              status: "ok",
              resultPreview: summarizeValue(res),
            };
            toolCalls.push(subCall);
            options.onSubCall?.(subCall);

            if (disposed || !deferred.alive) return;
            const serialized =
              res === undefined ? "undefined" : JSON.stringify(res);
            const strHandle = vm.newString(serialized);
            deferred.resolve(strHandle);
            strHandle.dispose();
          })
          .catch((err: unknown) => {
            const message =
              err instanceof Error ? err.message : String(err);
            const subCall: ExecuteSubCall = {
              namespace,
              toolName,
              args: parsedArgs,
              durationMs: Date.now() - callStart,
              status: "error",
              error: message,
            };
            toolCalls.push(subCall);
            options.onSubCall?.(subCall);

            if (disposed || !deferred.alive) return;
            const errHandle = vm.newError(message);
            deferred.reject(errHandle);
            errHandle.dispose();
          })
          .finally(() => {
            activeDeferreds.delete(deferred);
            inFlightPromises.delete(task);
          });

        inFlightPromises.add(task);
        return deferred.handle;
      }
    );
    vm.setProp(vm.global, "__roxy_call_tool", callToolFn);
    callToolFn.dispose();

    // Run bootstrap inside QuickJS
    const bootRes = vm.evalCode(SANDBOX_BOOTSTRAP, "roxy-bootstrap.js");
    if (bootRes.error) {
      const errObj = vm.dump(bootRes.error);
      bootRes.error.dispose();
      throw new Error(`Sandbox bootstrap failed: ${JSON.stringify(errObj)}`);
    }
    bootRes.value.dispose();

    // Determine whether user code is a single expression or statement block
    const trimmed = code.trim();
    const exprWrapper = `(async () => (\n${trimmed}\n))()`;
    const stmtWrapper = `(async () => {\n${trimmed}\n})()`;

    let chosenSource = stmtWrapper;
    const exprCompileCheck = vm.evalCode(exprWrapper, "check.js", {
      compileOnly: true,
    });
    if (!exprCompileCheck.error) {
      exprCompileCheck.value.dispose();
      chosenSource = exprWrapper;
    } else {
      exprCompileCheck.error.dispose();
    }

    const evalRes = vm.evalCode(chosenSource, "codemode.js");
    if (evalRes.error) {
      const dumped = vm.dump(evalRes.error);
      evalRes.error.dispose();
      return {
        ok: false,
        error: formatDumpedError(dumped),
        logs,
        durationMs: Date.now() - startedAt,
        toolCalls,
      };
    }

    const topPromiseHandle = evalRes.value;
    try {
      // Pump QuickJS microtasks + await any host tool calls concurrently
      while (true) {
        const jobsRes = runtime.executePendingJobs();
        if (jobsRes.error) {
          const dumped = vm.dump(jobsRes.error);
          jobsRes.error.dispose();
          return {
            ok: false,
            error: formatDumpedError(dumped),
            logs,
            durationMs: Date.now() - startedAt,
            toolCalls,
          };
        }

        const state = vm.getPromiseState(topPromiseHandle);
        if (state.type === "fulfilled") {
          const finalValue = vm.dump(state.value);
          if (!state.notAPromise) {
            state.value.dispose();
          }
          return {
            ok: true,
            result: finalValue,
            logs,
            durationMs: Date.now() - startedAt,
            toolCalls,
          };
        }

        if (state.type === "rejected") {
          const dumpedErr = vm.dump(state.error);
          state.error.dispose();
          return {
            ok: false,
            error: formatDumpedError(dumpedErr),
            logs,
            durationMs: Date.now() - startedAt,
            toolCalls,
          };
        }

        // Still pending
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          return {
            ok: false,
            error: `Code Mode execution timed out after ${timeoutMs}ms`,
            logs,
            durationMs: Date.now() - startedAt,
            toolCalls,
          };
        }

        if (inFlightPromises.size === 0) {
          return {
            ok: false,
            error:
              "Execution returned an unresolved Promise with no pending MCP tool calls",
            logs,
            durationMs: Date.now() - startedAt,
            toolCalls,
          };
        }

        await raceWithTimeout(inFlightPromises, remainingMs);
      }
    } finally {
      topPromiseHandle.dispose();
    }
  } finally {
    disposed = true;
    for (const d of activeDeferreds) {
      d.dispose();
    }
    activeDeferreds.clear();
    vm.dispose();
    runtime.dispose();
  }
}

async function raceWithTimeout(
  promises: Set<Promise<void>>,
  timeoutMs: number
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(1, timeoutMs));
  });
  try {
    await Promise.race([...promises, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatDumpedError(dumped: unknown): string {
  if (!dumped) return "Unknown execution error";
  if (typeof dumped === "string") return dumped;
  if (typeof dumped === "object") {
    const rec = dumped as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name : "Error";
    const message = typeof rec.message === "string" ? rec.message : "";
    const stack = typeof rec.stack === "string" ? rec.stack.trim() : "";
    if (message && stack) return `${name}: ${message}\n${stack}`;
    if (message) return `${name}: ${message}`;
    return JSON.stringify(dumped);
  }
  return String(dumped);
}

export function summarizeValue(val: unknown, maxLen = 400): string {
  if (val === undefined) return "undefined";
  try {
    const str = typeof val === "string" ? val : JSON.stringify(val);
    if (str.length <= maxLen) return str;
    return `${str.slice(0, maxLen)}…`;
  } catch {
    return String(val);
  }
}
