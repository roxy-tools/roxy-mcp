import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { slugifyNamespace } from "./schema-to-ts.js";
import type { AuthMethod, CreateServerInput, TransportType } from "./types.js";

export type SupportedClientId =
  | "opencode"
  | "cursor"
  | "claude-code"
  | "claude-desktop"
  | "windsurf"
  | "vscode";

export interface DetectedClientServer {
  entryId: string;
  clientId: SupportedClientId;
  clientName: string;
  name: string;
  suggestedNamespace: string;
  transport: TransportType;
  authMethod: AuthMethod;
  commandOrUrl: string;
  secretEnvKeys: string[];
  secretHeaderKeys: string[];
  enabledInClient: boolean;
  alreadyInRoxy: boolean;
  projectScope?: string;
}

export interface DetectedClientApp {
  clientId: SupportedClientId;
  clientName: string;
  configPath: string;
  detected: boolean;
  configExists: boolean;
  roxyConnected: boolean;
  parseError: string | null;
  servers: DetectedClientServer[];
}

export interface ClientConfigScanOptions {
  homeDir?: string;
  platform?: NodeJS.Platform;
  appDataDir?: string;
}

interface ClientSpec {
  id: SupportedClientId;
  name: string;
  configPath: string;
  appDirToCheck: string;
}

function resolveClientSpecs(opts: ClientConfigScanOptions = {}): ClientSpec[] {
  const home = opts.homeDir ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const appData =
    opts.appDataDir ??
    process.env.APPDATA ??
    path.join(home, "AppData", "Roaming");

  const claudeDesktopDir =
    platform === "darwin"
      ? path.join(home, "Library", "Application Support", "Claude")
      : platform === "win32"
        ? path.join(appData, "Claude")
        : path.join(home, ".config", "Claude");

  const vscodeUserDir =
    platform === "darwin"
      ? path.join(home, "Library", "Application Support", "Code", "User")
      : platform === "win32"
        ? path.join(appData, "Code", "User")
        : path.join(home, ".config", "Code", "User");

  const opencodeDir = path.join(home, ".config", "opencode");
  const opencodeJsonc = path.join(opencodeDir, "opencode.jsonc");
  const opencodeJson = path.join(opencodeDir, "opencode.json");
  const chosenOpencodePath = fs.existsSync(opencodeJsonc)
    ? opencodeJsonc
    : opencodeJson;

  return [
    {
      id: "opencode",
      name: "OpenCode",
      configPath: chosenOpencodePath,
      appDirToCheck: opencodeDir,
    },
    {
      id: "cursor",
      name: "Cursor",
      configPath: path.join(home, ".cursor", "mcp.json"),
      appDirToCheck: path.join(home, ".cursor"),
    },
    {
      id: "claude-code",
      name: "Claude Code",
      configPath: path.join(home, ".claude.json"),
      appDirToCheck: path.join(home, ".claude"),
    },
    {
      id: "claude-desktop",
      name: "Claude Desktop",
      configPath: path.join(claudeDesktopDir, "claude_desktop_config.json"),
      appDirToCheck: claudeDesktopDir,
    },
    {
      id: "windsurf",
      name: "Windsurf",
      configPath: path.join(home, ".codeium", "windsurf", "mcp_config.json"),
      appDirToCheck: path.join(home, ".codeium", "windsurf"),
    },
    {
      id: "vscode",
      name: "VS Code",
      configPath: path.join(vscodeUserDir, "mcp.json"),
      appDirToCheck: vscodeUserDir,
    },
  ];
}

/**
 * Safely strips `//` and `/* ... * /` comments and trailing commas from JSONC
 * without corrupting URLs (`https://...`) inside string literals.
 */
export function parseJsoncObject(raw: string): Record<string, unknown> {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < raw.length && raw[i] !== "\n") i++;
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Strip trailing commas before `}` or `]`
  const withoutTrailingCommas = out.replace(/,\s*([}\]])/g, "$1");
  const parsed = JSON.parse(withoutTrailingCommas || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Config root is not a JSON object");
  }
  return parsed as Record<string, unknown>;
}

interface ParsedEntryInternal {
  entryId: string;
  key: string;
  projectScope?: string;
  createInput: CreateServerInput;
  commandOrUrl: string;
  secretEnvKeys: string[];
  secretHeaderKeys: string[];
  enabledInClient: boolean;
}

function isRoxySelfEntry(
  key: string,
  url: string | null,
  args: string[],
  roxyBaseUrl: string
): boolean {
  if (key.trim().toLowerCase() === "roxy") return true;
  const normBase = roxyBaseUrl.replace(/\/+$/, "").toLowerCase();
  const altBase = normBase.replace("localhost", "127.0.0.1");
  const candidates = [url, ...args]
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.toLowerCase());

  return candidates.some(
    (c) =>
      c.startsWith(`${normBase}/mcp`) ||
      c.startsWith(`${normBase}/sse`) ||
      c.startsWith(`${altBase}/mcp`) ||
      c.startsWith(`${altBase}/sse`)
  );
}

function parseSingleEntry(
  clientId: SupportedClientId,
  key: string,
  rawCfg: Record<string, unknown>,
  roxyBaseUrl: string,
  projectScope?: string
): { isSelf: boolean; parsed?: ParsedEntryInternal } {
  // OpenCode uses command: ["npx", "-y", ...] while others use command: "npx", args: [...]
  const commandArray = Array.isArray(rawCfg.command)
    ? rawCfg.command.filter((x): x is string => typeof x === "string")
    : null;

  const command =
    typeof rawCfg.command === "string"
      ? rawCfg.command
      : commandArray && commandArray.length > 0
        ? commandArray[0]
        : null;

  const args = Array.isArray(rawCfg.args)
    ? rawCfg.args.filter((x): x is string => typeof x === "string")
    : commandArray && commandArray.length > 1
      ? commandArray.slice(1)
      : [];

  const url =
    typeof rawCfg.url === "string"
      ? rawCfg.url
      : typeof rawCfg.serverUrl === "string"
        ? rawCfg.serverUrl
        : null;

  const enabledInClient = !(
    rawCfg.disabled === true || rawCfg.enabled === false
  );

  if (isRoxySelfEntry(key, url, args, roxyBaseUrl)) {
    return { isSelf: enabledInClient };
  }

  let transport: TransportType = "stdio";
  if (url) {
    const rawType =
      typeof rawCfg.type === "string" ? rawCfg.type.toLowerCase() : "";
    transport =
      rawType === "sse" || url.toLowerCase().endsWith("/sse")
        ? "sse"
        : "streamable-http";
  } else if (!command) {
    return { isSelf: false };
  }

  const envSource =
    (rawCfg.env && typeof rawCfg.env === "object"
      ? (rawCfg.env as Record<string, unknown>)
      : rawCfg.environment && typeof rawCfg.environment === "object"
        ? (rawCfg.environment as Record<string, unknown>)
        : undefined) ?? {};

  const cleanEnv: Record<string, string> = {};
  for (const [ek, ev] of Object.entries(envSource)) {
    if (typeof ev === "string" && ev.length > 0) {
      cleanEnv[ek] = ev;
    }
  }

  const headersSource =
    rawCfg.headers && typeof rawCfg.headers === "object"
      ? (rawCfg.headers as Record<string, unknown>)
      : {};

  const cleanHeaders: Record<string, string> = {};
  let bearerToken: string | undefined;
  for (const [hk, hv] of Object.entries(headersSource)) {
    if (typeof hv !== "string" || !hv) continue;
    if (
      hk.toLowerCase() === "authorization" &&
      hv.toLowerCase().startsWith("bearer ")
    ) {
      bearerToken = hv.slice(7).trim();
    } else {
      cleanHeaders[hk] = hv;
    }
  }

  let authMethod: AuthMethod = "none";
  if (rawCfg.oauth) authMethod = "oauth";
  else if (bearerToken) authMethod = "bearer";
  else if (Object.keys(cleanHeaders).length > 0) authMethod = "header";
  else if (Object.keys(cleanEnv).length > 0) authMethod = "env";

  const scopePrefix = projectScope ? `${projectScope}::` : "";
  const entryId = `${clientId}::${scopePrefix}${key}`;
  const commandOrUrl =
    transport === "stdio" ? `${command} ${args.join(" ")}`.trim() : url ?? "";

  return {
    isSelf: false,
    parsed: {
      entryId,
      key,
      projectScope,
      enabledInClient,
      commandOrUrl,
      secretEnvKeys: Object.keys(cleanEnv),
      secretHeaderKeys: [
        ...(bearerToken ? ["Authorization"] : []),
        ...Object.keys(cleanHeaders),
      ],
      createInput: {
        name: key,
        namespace: slugifyNamespace(key),
        enabled: true,
        transport,
        authMethod,
        command,
        args,
        cwd: typeof rawCfg.cwd === "string" ? rawCfg.cwd : null,
        url,
        credentials: {
          ...(Object.keys(cleanEnv).length > 0 ? { env: cleanEnv } : {}),
          ...(bearerToken ? { bearerToken } : {}),
          ...(Object.keys(cleanHeaders).length > 0
            ? { headers: cleanHeaders }
            : {}),
        },
      },
    },
  };
}

function extractEntriesFromRoot(
  clientId: SupportedClientId,
  root: Record<string, unknown>,
  roxyBaseUrl: string
): { roxyConnected: boolean; entries: ParsedEntryInternal[] } {
  let roxyConnected = false;
  const entries: ParsedEntryInternal[] = [];

  const inspectMap = (
    mapObj: unknown,
    projectScope?: string
  ): void => {
    if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj)) return;
    for (const [key, val] of Object.entries(mapObj as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const res = parseSingleEntry(
        clientId,
        key,
        val as Record<string, unknown>,
        roxyBaseUrl,
        projectScope
      );
      if (res.isSelf) {
        roxyConnected = true;
      } else if (res.parsed) {
        entries.push(res.parsed);
      }
    }
  };

  if (clientId === "opencode") {
    inspectMap(root.mcp);
  } else if (clientId === "vscode") {
    inspectMap(root.servers ?? root.mcpServers);
  } else if (clientId === "claude-code") {
    inspectMap(root.mcpServers);
    if (root.projects && typeof root.projects === "object") {
      for (const [projPath, projCfg] of Object.entries(
        root.projects as Record<string, unknown>
      )) {
        if (projCfg && typeof projCfg === "object") {
          inspectMap(
            (projCfg as Record<string, unknown>).mcpServers,
            projPath
          );
        }
      }
    }
  } else {
    inspectMap(root.mcpServers);
  }

  return { roxyConnected, entries };
}

export function scanLocalClientConfigs(
  roxyBaseUrl: string,
  existingNamespaces: Set<string>,
  opts: ClientConfigScanOptions = {}
): DetectedClientApp[] {
  const specs = resolveClientSpecs(opts);

  return specs.map((spec) => {
    const configExists = fs.existsSync(spec.configPath);
    const detected = configExists || fs.existsSync(spec.appDirToCheck);

    if (!configExists) {
      return {
        clientId: spec.id,
        clientName: spec.name,
        configPath: spec.configPath,
        detected,
        configExists: false,
        roxyConnected: false,
        parseError: null,
        servers: [],
      };
    }

    try {
      const raw = fs.readFileSync(spec.configPath, "utf8");
      const root = parseJsoncObject(raw);
      const { roxyConnected, entries } = extractEntriesFromRoot(
        spec.id,
        root,
        roxyBaseUrl
      );

      const servers: DetectedClientServer[] = entries.map((e) => {
        const ns = slugifyNamespace(e.key);
        return {
          entryId: e.entryId,
          clientId: spec.id,
          clientName: spec.name,
          name: e.key,
          suggestedNamespace: ns,
          transport: e.createInput.transport,
          authMethod: e.createInput.authMethod ?? "none",
          commandOrUrl: e.commandOrUrl,
          secretEnvKeys: e.secretEnvKeys,
          secretHeaderKeys: e.secretHeaderKeys,
          enabledInClient: e.enabledInClient,
          alreadyInRoxy: existingNamespaces.has(ns),
          projectScope: e.projectScope,
        };
      });

      return {
        clientId: spec.id,
        clientName: spec.name,
        configPath: spec.configPath,
        detected: true,
        configExists: true,
        roxyConnected,
        parseError: null,
        servers,
      };
    } catch (err: unknown) {
      return {
        clientId: spec.id,
        clientName: spec.name,
        configPath: spec.configPath,
        detected: true,
        configExists: true,
        roxyConnected: false,
        parseError: err instanceof Error ? err.message : String(err),
        servers: [],
      };
    }
  });
}

export function resolveSelectedClientEntries(
  entryIds: string[],
  roxyBaseUrl: string,
  opts: ClientConfigScanOptions = {}
): Map<SupportedClientId, ParsedEntryInternal[]> {
  const wanted = new Set(entryIds);
  const selected = new Map<SupportedClientId, ParsedEntryInternal[]>();

  for (const spec of resolveClientSpecs(opts)) {
    if (!fs.existsSync(spec.configPath)) continue;
    let root: Record<string, unknown>;
    try {
      root = parseJsoncObject(fs.readFileSync(spec.configPath, "utf8"));
    } catch {
      continue;
    }

    const { entries } = extractEntriesFromRoot(spec.id, root, roxyBaseUrl);
    const matched = entries.filter((e) => wanted.has(e.entryId));
    if (matched.length > 0) selected.set(spec.id, matched);
  }

  return selected;
}

function disableEntryInConfigObject(
  clientId: SupportedClientId,
  root: Record<string, unknown>,
  key: string,
  projectScope?: string
): void {
  if (clientId === "opencode") {
    const mcp = root.mcp as Record<string, Record<string, unknown>> | undefined;
    if (mcp?.[key]) {
      mcp[key].enabled = false;
    }
    return;
  }

  if (clientId === "vscode") {
    const map = (root.servers ?? root.mcpServers) as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (map?.[key]) {
      delete map[key];
    }
    return;
  }

  if (clientId === "claude-code" && projectScope) {
    const projects = root.projects as Record<string, Record<string, unknown>> | undefined;
    const projServers = projects?.[projectScope]?.mcpServers as
      | Record<string, unknown>
      | undefined;
    if (projServers && key in projServers) {
      delete projServers[key];
    }
    return;
  }

  const mcpServers = root.mcpServers as
    | Record<string, Record<string, unknown>>
    | undefined;
  if (mcpServers?.[key]) {
    // Remove from client's active mcpServers (original is preserved in .roxy.bak)
    delete mcpServers[key];
  }
}

export function connectClientAppToRoxy(
  clientId: SupportedClientId,
  roxyBaseUrl: string,
  opts: ClientConfigScanOptions = {}
): { configPath: string; backupPath: string | null } {
  const { configPath, backupPath } = updateClientAppConfig(clientId, roxyBaseUrl, {
    connect: true,
    scanOptions: opts,
  });
  return { configPath, backupPath };
}

export function updateClientAppConfig(
  clientId: SupportedClientId,
  roxyBaseUrl: string,
  options: {
    connect: boolean;
    disableEntries?: ParsedEntryInternal[];
    scanOptions?: ClientConfigScanOptions;
  }
): { configPath: string; backupPath: string | null; disabledCount: number } {
  const spec = resolveClientSpecs(options.scanOptions).find((s) => s.id === clientId);
  if (!spec) {
    throw new Error(`Unsupported client ID: ${clientId}`);
  }

  const { configPath } = spec;
  const exists = fs.existsSync(configPath);
  const targetPath = exists ? fs.realpathSync(configPath) : configPath;
  const original = exists ? fs.readFileSync(targetPath) : null;
  const root = original ? parseJsoncObject(original.toString("utf8")) : {};
  const before = JSON.stringify(root);
  let disabledCount = 0;

  if (options.disableEntries?.length) {
    const { entries } = extractEntriesFromRoot(clientId, root, roxyBaseUrl);
    const importedEntries = new Map(
      options.disableEntries.map((entry) => [entry.entryId, entry])
    );
    for (const entry of entries) {
      if (isDeepStrictEqual(entry, importedEntries.get(entry.entryId))) {
        disableEntryInConfigObject(clientId, root, entry.key, entry.projectScope);
        disabledCount++;
      }
    }
  }

  if (options.connect) {
    setRoxyEntry(clientId, root, `${roxyBaseUrl.replace(/\/+$/, "")}/mcp`);
  }
  if (JSON.stringify(root) === before) {
    return { configPath, backupPath: null, disabledCount };
  }

  const targetDir = path.dirname(targetPath);
  fs.mkdirSync(targetDir, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(targetDir, ".roxy-"));
  const tempFile = path.join(tempDir, "config");
  try {
    const mode = original ? fs.statSync(targetPath).mode & 0o777 : 0o600;
    fs.writeFileSync(tempFile, JSON.stringify(root, null, 2) + "\n", { mode });
    fs.chmodSync(tempFile, mode);
    const backupPath = original ? backupClientConfig(configPath, original) : null;
    fs.renameSync(tempFile, targetPath);
    return { configPath, backupPath, disabledCount };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function backupClientConfig(configPath: string, contents: Buffer): string {
  const base = `${configPath}.roxy.bak`;
  for (let index = 0; ; index++) {
    const backupPath = index === 0 ? base : `${base}.${index}`;
    try {
      fs.writeFileSync(backupPath, contents, { flag: "wx", mode: 0o600 });
      return backupPath;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

function setRoxyEntry(
  clientId: SupportedClientId,
  root: Record<string, unknown>,
  mcpUrl: string
): void {
  switch (clientId) {
    case "opencode": {
      if (!root.$schema) {
        root.$schema = "https://opencode.ai/config.json";
      }
      const mcp =
        root.mcp && typeof root.mcp === "object" && !Array.isArray(root.mcp)
          ? (root.mcp as Record<string, unknown>)
          : {};
      mcp.roxy = {
        type: "remote",
        url: mcpUrl,
        enabled: true,
      };
      root.mcp = mcp;
      break;
    }
    case "cursor": {
      const mcpServers = ensureSubMap(root, "mcpServers");
      mcpServers.roxy = { url: mcpUrl };
      break;
    }
    case "claude-code": {
      const mcpServers = ensureSubMap(root, "mcpServers");
      mcpServers.roxy = { type: "http", url: mcpUrl };
      break;
    }
    case "claude-desktop": {
      const mcpServers = ensureSubMap(root, "mcpServers");
      mcpServers.roxy = {
        command: "npx",
        args: ["-y", "mcp-remote", mcpUrl],
      };
      break;
    }
    case "windsurf": {
      const mcpServers = ensureSubMap(root, "mcpServers");
      mcpServers.roxy = { serverUrl: mcpUrl };
      break;
    }
    case "vscode": {
      const servers = ensureSubMap(root, "servers");
      servers.roxy = { type: "http", url: mcpUrl };
      break;
    }
  }
}

function ensureSubMap(
  root: Record<string, unknown>,
  key: string
): Record<string, unknown> {
  if (root[key] && typeof root[key] === "object" && !Array.isArray(root[key])) {
    return root[key] as Record<string, unknown>;
  }
  const fresh: Record<string, unknown> = {};
  root[key] = fresh;
  return fresh;
}
