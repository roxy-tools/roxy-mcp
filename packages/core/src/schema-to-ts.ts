const JS_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const JS_RESERVED = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "let",
  "static",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "await",
]);

export function isValidJsIdentifier(name: string): boolean {
  return JS_IDENTIFIER_RE.test(name) && !JS_RESERVED.has(name);
}

export function formatPropertyAccess(base: string, prop: string): string {
  if (isValidJsIdentifier(prop)) {
    return `${base}.${prop}`;
  }
  return `${base}[${JSON.stringify(prop)}]`;
}

export function formatToolCallPath(namespace: string, toolName: string): string {
  const nsExpr = formatPropertyAccess("tools", namespace);
  return formatPropertyAccess(nsExpr, toolName);
}

export function slugifyNamespace(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "mcp";
}

function formatObjectKey(key: string): string {
  return isValidJsIdentifier(key) ? key : JSON.stringify(key);
}

function buildJsDoc(schema: Record<string, unknown>, indent: string): string {
  const tags: string[] = [];
  const desc =
    typeof schema.description === "string" ? schema.description.trim() : "";

  if (schema.type === "integer") tags.push("@integer");
  if (typeof schema.minimum === "number") tags.push(`@minimum ${schema.minimum}`);
  if (typeof schema.maximum === "number") tags.push(`@maximum ${schema.maximum}`);
  if (typeof schema.minLength === "number") tags.push(`@minLength ${schema.minLength}`);
  if (schema.default !== undefined) {
    tags.push(`@default ${JSON.stringify(schema.default)}`);
  }

  if (!desc && tags.length === 0) return "";

  const combined = [desc, tags.join(" ")].filter(Boolean).join(" ").replace(/\*\//g, "*\\/");
  if (!combined.includes("\n") && combined.length <= 92) {
    return `${indent}/** ${combined} */\n`;
  }

  const lines = combined.split("\n").map((line) => `${indent} * ${line.trim()}`);
  return `${indent}/**\n${lines.join("\n")}\n${indent} */\n`;
}

export function jsonSchemaToTsType(
  schema: Record<string, unknown> | undefined,
  depth = 0
): string {
  if (!schema || typeof schema !== "object") return "unknown";
  if (depth > 5) return "unknown";

  if (schema.const !== undefined) {
    return JSON.stringify(schema.const);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((v) => JSON.stringify(v)).join(" | ");
  }

  const unionList = (schema.anyOf ?? schema.oneOf) as unknown[] | undefined;
  if (Array.isArray(unionList) && unionList.length > 0) {
    const parts = unionList.map((sub) =>
      jsonSchemaToTsType(sub as Record<string, unknown>, depth + 1)
    );
    return Array.from(new Set(parts)).join(" | ");
  }

  const rawType = schema.type;
  if (Array.isArray(rawType)) {
    return rawType
      .map((t) => jsonSchemaToTsType({ ...schema, type: t }, depth + 1))
      .join(" | ");
  }

  switch (rawType) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      const items = schema.items as Record<string, unknown> | undefined;
      const itemType = items ? jsonSchemaToTsType(items, depth + 1) : "unknown";
      return itemType.includes(" | ") ? `Array<${itemType}>` : `${itemType}[]`;
    }
    case "object":
    default: {
      const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
      if (!props || Object.keys(props).length === 0) {
        if (
          schema.additionalProperties &&
          typeof schema.additionalProperties === "object"
        ) {
          const valType = jsonSchemaToTsType(
            schema.additionalProperties as Record<string, unknown>,
            depth + 1
          );
          return `Record<string, ${valType}>`;
        }
        return rawType === "object" ? "Record<string, unknown>" : "unknown";
      }

      const requiredSet = new Set<string>(
        Array.isArray(schema.required)
          ? schema.required.filter((r): r is string => typeof r === "string")
          : []
      );

      const indent = "  ".repeat(depth + 1);
      const closeIndent = "  ".repeat(depth);
      const entries = Object.entries(props).map(([key, propSchema]) => {
        const doc = depth === 0 ? buildJsDoc(propSchema ?? {}, indent) : "";
        const opt = requiredSet.has(key) ? "" : "?";
        const propType = jsonSchemaToTsType(propSchema ?? {}, depth + 1);
        return `${doc}${indent}${formatObjectKey(key)}${opt}: ${propType};`;
      });

      return `{\n${entries.join("\n")}\n${closeIndent}}`;
    }
  }
}

export function buildToolSignature(
  namespace: string,
  toolName: string,
  inputSchema?: Record<string, unknown>
): string {
  const callPath = formatToolCallPath(namespace, toolName);
  const props = inputSchema?.properties as Record<string, unknown> | undefined;

  if (!props || Object.keys(props).length === 0) {
    return `${callPath}(): Promise<unknown>`;
  }

  const requiredList = Array.isArray(inputSchema?.required)
    ? inputSchema.required
    : [];
  const allOptional = requiredList.length === 0;
  const paramType = jsonSchemaToTsType(inputSchema, 0);

  return `${callPath}(input${allOptional ? "?" : ""}: ${paramType}): Promise<unknown>`;
}
