import { slugifyNamespace } from "./schema-to-ts.js";
import type { AuthMethod, CreateServerInput, TransportType } from "./types.js";

const DEFAULT_REGISTRY_BASE_URL = "https://registry.modelcontextprotocol.io";
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface RegistryInputField {
  key: string;
  label: string;
  description?: string;
  placeholder?: string;
  defaultValue?: string;
  required: boolean;
  secret: boolean;
  target:
    | "url-var"
    | "bearer"
    | "header"
    | "header-template"
    | "env"
    | "runtime-arg"
    | "positional-arg"
    | "named-arg";
  headerName?: string;
  template?: string;
  argFlag?: string;
}

export interface RegistryInstallOption {
  id: string;
  label: string;
  kind: "remote" | "package";
  transport: TransportType;
  authMethod: AuthMethod;
  requiredBinary?: "npx" | "uvx" | "docker";
  preview: string;
  command?: string;
  baseArgs?: string[];
  urlTemplate?: string;
  fixedHeaders?: Record<string, string>;
  fixedEnv?: Record<string, string>;
  fields: RegistryInputField[];
}

export interface RegistryServerItem {
  name: string;
  title: string;
  suggestedNamespace: string;
  description: string;
  version: string;
  iconUrl: string | null;
  repositoryUrl: string | null;
  websiteUrl: string | null;
  deprecated: boolean;
  publishedAt: string | null;
  installOptions: RegistryInstallOption[];
}

export interface RegistrySearchResult {
  items: RegistryServerItem[];
  nextCursor: string | null;
}

const searchCache = new Map<
  string,
  { expiresAt: number; data: RegistrySearchResult }
>();

export async function searchOfficialMcpRegistry(options: {
  query?: string;
  cursor?: string;
  limit?: number;
  registryBaseUrl?: string;
}): Promise<RegistrySearchResult> {
  const baseUrl = (options.registryBaseUrl ?? DEFAULT_REGISTRY_BASE_URL).replace(
    /\/+$/,
    ""
  );
  const limit = Math.min(50, Math.max(1, options.limit ?? 24));
  const query = options.query?.trim() ?? "";
  const cursor = options.cursor?.trim() ?? "";

  const cacheKey = `${baseUrl}|${query.toLowerCase()}|${cursor}|${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const url = new URL(`${baseUrl}/v0.1/servers`);
  url.searchParams.set("version", "latest");
  url.searchParams.set("limit", String(limit));
  if (query) {
    url.searchParams.set("search", query);
  }
  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }

  const res = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    throw new Error(
      `Official MCP Registry returned HTTP ${res.status} (${res.statusText})`
    );
  }

  const payload = (await res.json()) as {
    servers?: Array<{
      server?: Record<string, unknown>;
      _meta?: Record<string, unknown>;
    }>;
    metadata?: { nextCursor?: string };
  };

  const items: RegistryServerItem[] = [];
  for (const wrapper of payload.servers ?? []) {
    const normalized = normalizeRegistryEntry(wrapper.server, wrapper._meta);
    if (normalized) {
      items.push(normalized);
    }
  }

  const result: RegistrySearchResult = {
    items,
    nextCursor: payload.metadata?.nextCursor || null,
  };

  if (searchCache.size > 100) {
    searchCache.clear();
  }
  searchCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: result,
  });

  return result;
}

export function normalizeRegistryEntry(
  server: Record<string, unknown> | undefined,
  metaWrapper?: Record<string, unknown>
): RegistryServerItem | null {
  if (!server || typeof server.name !== "string") return null;

  const officialMeta =
    metaWrapper &&
    typeof metaWrapper["io.modelcontextprotocol.registry/official"] === "object"
      ? (metaWrapper["io.modelcontextprotocol.registry/official"] as Record<
          string,
          unknown
        >)
      : undefined;

  const status =
    typeof officialMeta?.status === "string" ? officialMeta.status : "active";
  if (status === "deleted") return null;

  const fullName = server.name;
  const shortName = fullName.includes("/")
    ? fullName.split("/").slice(1).join("-")
    : fullName;
  const title =
    typeof server.title === "string" && server.title.trim()
      ? server.title.trim()
      : shortName;

  const installOptions: RegistryInstallOption[] = [];

  // 1. Remote options FIRST (default preference per Roxy design)
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  remotes.forEach((rawRemote, idx) => {
    if (!rawRemote || typeof rawRemote !== "object") return;
    const rem = rawRemote as Record<string, unknown>;
    if (typeof rem.url !== "string" || !rem.url) return;

    const transport: TransportType =
      rem.type === "sse" ? "sse" : "streamable-http";
    const fields: RegistryInputField[] = [];
    const fixedHeaders: Record<string, string> = {};

    // Extract URL {template_variables}
    const urlVarsMeta =
      rem.variables && typeof rem.variables === "object"
        ? (rem.variables as Record<string, Record<string, unknown>>)
        : {};
    for (const varName of extractTemplateVarNames(rem.url)) {
      const varSpec = urlVarsMeta[varName] ?? {};
      fields.push({
        key: `urlvar_${varName}`,
        label: varName,
        description: asString(varSpec.description),
        placeholder: asString(varSpec.placeholder),
        defaultValue: asString(varSpec.default),
        required: varSpec.isRequired !== false,
        secret: Boolean(varSpec.isSecret),
        target: "url-var",
        template: varName,
      });
    }

    let authMethod: AuthMethod = "none";
    const rawHeaders = Array.isArray(rem.headers) ? rem.headers : [];

    for (const rh of rawHeaders) {
      if (!rh || typeof rh !== "object") continue;
      const h = rh as Record<string, unknown>;
      const headerName = asString(h.name);
      if (!headerName) continue;
      const fixedVal = asString(h.value);
      const isAuthHeader = headerName.toLowerCase() === "authorization";

      if (fixedVal) {
        const templateVars = extractTemplateVarNames(fixedVal);
        if (templateVars.length > 0) {
          const hVarsMeta =
            h.variables && typeof h.variables === "object"
              ? (h.variables as Record<string, Record<string, unknown>>)
              : {};
          for (const tv of templateVars) {
            const tvSpec = hVarsMeta[tv] ?? h;
            fields.push({
              key: `hdrvar_${headerName}_${tv}`,
              label: tv.replace(/_/g, " "),
              description: asString(tvSpec.description) ?? asString(h.description),
              placeholder: asString(tvSpec.placeholder),
              defaultValue: asString(tvSpec.default),
              required: Boolean(tvSpec.isRequired ?? h.isRequired),
              secret:
                tvSpec.isSecret !== undefined
                  ? Boolean(tvSpec.isSecret)
                  : Boolean(h.isSecret ?? isAuthHeader),
              target: "header-template",
              headerName,
              template: fixedVal,
            });
          }
          authMethod = isAuthHeader ? "bearer" : "header";
        } else {
          fixedHeaders[headerName] = fixedVal;
          if (authMethod === "none") authMethod = "header";
        }
      } else if (isAuthHeader) {
        fields.push({
          key: "bearer_token",
          label: "API Key / Bearer Token",
          description: asString(h.description),
          placeholder: asString(h.placeholder) ?? "Token",
          defaultValue: asString(h.default),
          required: Boolean(h.isRequired),
          secret: true,
          target: "bearer",
        });
        if (h.isRequired) authMethod = "bearer";
      } else {
        fields.push({
          key: `hdr_${headerName}`,
          label: headerName,
          description: asString(h.description),
          placeholder: asString(h.placeholder),
          defaultValue: asString(h.default),
          required: Boolean(h.isRequired),
          secret: Boolean(h.isSecret),
          target: "header",
          headerName,
        });
        if (h.isRequired && authMethod === "none") authMethod = "header";
      }
    }

    installOptions.push({
      id: `remote-${idx}`,
      label: `Remote (${transport === "sse" ? "SSE" : "Streamable HTTP"})`,
      kind: "remote",
      transport,
      authMethod,
      preview: rem.url,
      urlTemplate: rem.url,
      fixedHeaders,
      fields,
    });
  });

  // 2. Local Stdio Package Options SECOND (`npm`, `pypi`, `oci`)
  const packages = Array.isArray(server.packages) ? server.packages : [];
  packages.forEach((rawPkg, idx) => {
    if (!rawPkg || typeof rawPkg !== "object") return;
    const pkg = rawPkg as Record<string, unknown>;
    const registryType = asString(pkg.registryType)?.toLowerCase();
    const identifier = asString(pkg.identifier);
    if (!registryType || !identifier) return;

    const pkgTransport =
      pkg.transport && typeof pkg.transport === "object"
        ? (pkg.transport as Record<string, unknown>)
        : { type: "stdio" };
    if (pkgTransport.type && pkgTransport.type !== "stdio") {
      return;
    }

    const version = asString(pkg.version);
    let command: string;
    let baseArgs: string[];
    let requiredBinary: "npx" | "uvx" | "docker";
    let runtimeLabel: string;

    if (registryType === "npm") {
      command = "npx";
      const spec = version ? `${identifier}@${version}` : identifier;
      baseArgs = ["-y", spec];
      requiredBinary = "npx";
      runtimeLabel = "Local npm (npx)";
    } else if (registryType === "pypi") {
      command = "uvx";
      baseArgs = [identifier];
      requiredBinary = "uvx";
      runtimeLabel = "Local Python (uvx)";
    } else if (registryType === "oci") {
      command = "docker";
      baseArgs = ["run", "-i", "--rm", identifier];
      requiredBinary = "docker";
      runtimeLabel = "Local Container (Docker)";
    } else {
      return;
    }

    const fields: RegistryInputField[] = [];
    const fixedEnv: Record<string, string> = {};

    // Environment variables
    const envVars = Array.isArray(pkg.environmentVariables)
      ? pkg.environmentVariables
      : [];
    for (const rawEv of envVars) {
      if (!rawEv || typeof rawEv !== "object") continue;
      const ev = rawEv as Record<string, unknown>;
      const envName = asString(ev.name);
      if (!envName) continue;
      const fixedValue = asString(ev.value);
      if (fixedValue && extractTemplateVarNames(fixedValue).length === 0) {
        fixedEnv[envName] = fixedValue;
        continue;
      }
      fields.push({
        key: `env_${envName}`,
        label: envName,
        description: asString(ev.description),
        placeholder: asString(ev.placeholder),
        defaultValue: asString(ev.default),
        required: Boolean(ev.isRequired),
        secret: Boolean(ev.isSecret),
        target: "env",
        headerName: envName,
      });
    }

    // Package arguments (`positional` and `named`)
    const pkgArgs = Array.isArray(pkg.packageArguments)
      ? pkg.packageArguments
      : [];
    pkgArgs.forEach((rawArg, argIdx) => {
      if (!rawArg || typeof rawArg !== "object") return;
      const arg = rawArg as Record<string, unknown>;
      const fixedVal = asString(arg.value);
      if (fixedVal && extractTemplateVarNames(fixedVal).length === 0) {
        if (arg.type === "named" && typeof arg.name === "string") {
          baseArgs.push(arg.name, fixedVal);
        } else {
          baseArgs.push(fixedVal);
        }
        return;
      }

      if (arg.type === "named" && typeof arg.name === "string") {
        fields.push({
          key: `arg_named_${argIdx}_${arg.name}`,
          label: arg.name,
          description: asString(arg.description),
          placeholder: asString(arg.placeholder),
          defaultValue: asString(arg.default),
          required: Boolean(arg.isRequired),
          secret: Boolean(arg.isSecret),
          target: "named-arg",
          argFlag: arg.name,
        });
      } else {
        const hint = asString(arg.valueHint) ?? `arg_${argIdx + 1}`;
        fields.push({
          key: `arg_pos_${argIdx}_${hint}`,
          label: hint,
          description: asString(arg.description),
          placeholder: asString(arg.placeholder),
          defaultValue: asString(arg.default),
          required: Boolean(arg.isRequired),
          secret: Boolean(arg.isSecret),
          target: "positional-arg",
        });
      }
    });

    const authMethod: AuthMethod = fields.some((f) => f.target === "env")
      ? "env"
      : "none";

    installOptions.push({
      id: `pkg-${idx}`,
      label: runtimeLabel,
      kind: "package",
      transport: "stdio",
      authMethod,
      requiredBinary,
      preview: `${command} ${baseArgs.join(" ")}`,
      command,
      baseArgs,
      fixedEnv,
      fields,
    });
  });

  if (installOptions.length === 0) {
    return null;
  }

  const icons = Array.isArray(server.icons) ? server.icons : [];
  const firstIcon =
    icons.length > 0 &&
    icons[0] &&
    typeof icons[0] === "object" &&
    typeof (icons[0] as { src?: unknown }).src === "string" &&
    String((icons[0] as { src: string }).src).startsWith("https://")
      ? String((icons[0] as { src: string }).src)
      : null;

  const repoObj =
    server.repository && typeof server.repository === "object"
      ? (server.repository as Record<string, unknown>)
      : undefined;

  return {
    name: fullName,
    title,
    suggestedNamespace: slugifyNamespace(shortName),
    description: asString(server.description) ?? "",
    version: asString(server.version) ?? "latest",
    iconUrl: firstIcon,
    repositoryUrl: asString(repoObj?.url) ?? null,
    websiteUrl: asString(server.websiteUrl) ?? null,
    deprecated: status === "deprecated",
    publishedAt: asString(officialMeta?.publishedAt) ?? null,
    installOptions,
  };
}

export function buildServerInputFromRegistryOption(
  item: RegistryServerItem,
  optionId: string,
  fieldValues: Record<string, string> = {},
  customNamespace?: string
): CreateServerInput {
  const option =
    item.installOptions.find((o) => o.id === optionId) ??
    item.installOptions[0];
  if (!option) {
    throw new Error(`No install option available for ${item.name}`);
  }

  for (const f of option.fields) {
    const val = (fieldValues[f.key] ?? f.defaultValue ?? "").trim();
    if (f.required && !val) {
      throw new Error(`Missing required field: ${f.label}`);
    }
  }

  if (option.kind === "remote") {
    let resolvedUrl = option.urlTemplate ?? "";
    const headers: Record<string, string> = { ...(option.fixedHeaders ?? {}) };
    let bearerToken: string | undefined;

    // Collect template substitutions per header
    const headerTemplates = new Map<string, string>();

    for (const f of option.fields) {
      const val = (fieldValues[f.key] ?? f.defaultValue ?? "").trim();
      if (!val) continue;

      if (f.target === "url-var" && f.template) {
        resolvedUrl = resolvedUrl.replaceAll(
          `{${f.template}}`,
          encodeURIComponent(val)
        );
      } else if (f.target === "bearer") {
        bearerToken = val.replace(/^Bearer\s+/i, "").trim();
      } else if (f.target === "header" && f.headerName) {
        headers[f.headerName] = val;
      } else if (
        f.target === "header-template" &&
        f.headerName &&
        f.template
      ) {
        const current = headerTemplates.get(f.headerName) ?? f.template;
        const varNames = extractTemplateVarNames(f.template);
        let updated = current;
        for (const vn of varNames) {
          if (f.key === `hdrvar_${f.headerName}_${vn}`) {
            updated = updated.replaceAll(`{${vn}}`, val);
          }
        }
        headerTemplates.set(f.headerName, updated);
      }
    }

    for (const [hName, hVal] of headerTemplates.entries()) {
      if (
        hName.toLowerCase() === "authorization" &&
        hVal.toLowerCase().startsWith("bearer ")
      ) {
        bearerToken = hVal.slice(7).trim();
      } else {
        headers[hName] = hVal;
      }
    }

    let authMethod: AuthMethod = option.authMethod;
    if (bearerToken) authMethod = "bearer";
    else if (Object.keys(headers).length > 0) authMethod = "header";

    return {
      name: item.title,
      namespace: slugifyNamespace(customNamespace || item.suggestedNamespace),
      description: item.description,
      enabled: true,
      transport: option.transport,
      authMethod,
      url: resolvedUrl,
      credentials: {
        ...(bearerToken ? { bearerToken } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      },
    };
  }

  // Package (`stdio`) option
  const args = [...(option.baseArgs ?? [])];
  const env: Record<string, string> = { ...(option.fixedEnv ?? {}) };

  for (const f of option.fields) {
    const val = (fieldValues[f.key] ?? f.defaultValue ?? "").trim();
    if (!val) continue;

    if (f.target === "env" && f.headerName) {
      env[f.headerName] = val;
    } else if (f.target === "named-arg" && f.argFlag) {
      args.push(f.argFlag, val);
    } else if (f.target === "positional-arg" || f.target === "runtime-arg") {
      args.push(val);
    }
  }

  return {
    name: item.title,
    namespace: slugifyNamespace(customNamespace || item.suggestedNamespace),
    description: item.description,
    enabled: true,
    transport: "stdio",
    authMethod: Object.keys(env).length > 0 ? "env" : "none",
    command: option.command ?? "npx",
    args,
    credentials: Object.keys(env).length > 0 ? { env } : undefined,
  };
}

function extractTemplateVarNames(template: string): string[] {
  const matches = template.matchAll(/\{([A-Za-z0-9_.-]+)\}/g);
  return Array.from(new Set(Array.from(matches, (m) => m[1])));
}

function asString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0
    ? val.trim()
    : undefined;
}
