import { z } from "zod";

export const TransportTypeSchema = z.enum(["stdio", "streamable-http", "sse"]);
export type TransportType = z.infer<typeof TransportTypeSchema>;

export const AuthMethodSchema = z.enum(["none", "env", "bearer", "header", "oauth"]);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export interface CatalogInputField {
  key: string;
  label: string;
  description?: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  defaultValue?: string;
  /** How this field maps into server config */
  target: "env" | "arg" | "header" | "bearer" | "url";
}

export interface CatalogEntry {
  id: string;
  name: string;
  namespace: string;
  description: string;
  category:
    | "Developer Tools"
    | "Databases & Cloud"
    | "Productivity"
    | "Search & Browser"
    | "Utilities";
  icon: string; // Brand/Lucide icon identifier or emoji badge
  accentColor: string;
  transport: TransportType;
  authMethod: AuthMethod;
  /** Required CLI binary for stdio servers */
  requiredBinary?: "npx" | "uvx" | "docker" | "node";
  /** For stdio servers */
  command?: string;
  args?: string[];
  /** For HTTP / SSE servers */
  url?: string;
  /** Default headers */
  headers?: Record<string, string>;
  /** Default OAuth scopes if applicable */
  oauthScopes?: string;
  /** User-prompted fields during 1-click install */
  fields?: CatalogInputField[];
  homepageUrl?: string;
  featured?: boolean;
}

export const ROXY_CATALOG: CatalogEntry[] = [
  {
    id: "memory",
    name: "Memory (Knowledge Graph)",
    namespace: "memory",
    description:
      "Persistent local memory using a knowledge graph of entities, relations, and observations. Zero config required.",
    category: "Utilities",
    icon: "brain",
    accentColor: "#8b5cf6",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
    featured: true,
  },
  {
    id: "context7",
    name: "Context7 Docs",
    namespace: "context7",
    description:
      "Up-to-date, version-specific documentation and code examples for thousands of libraries and frameworks.",
    category: "Developer Tools",
    icon: "book-open",
    accentColor: "#10b981",
    transport: "streamable-http",
    authMethod: "none",
    url: "https://mcp.context7.com/mcp",
    homepageUrl: "https://context7.com",
    featured: true,
  },
  {
    id: "playwright",
    name: "Playwright Browser",
    namespace: "playwright",
    description:
      "Browser automation via Playwright accessibility snapshots — navigate pages, click, fill forms, and inspect UI.",
    category: "Search & Browser",
    icon: "globe",
    accentColor: "#22c55e",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
    homepageUrl: "https://github.com/microsoft/playwright-mcp",
    featured: true,
  },
  {
    id: "github",
    name: "GitHub",
    namespace: "github",
    description:
      "Manage repositories, issues, pull requests, code search, workflows, and branches via GitHub's official remote MCP.",
    category: "Developer Tools",
    icon: "git-branch",
    accentColor: "#f8fafc",
    transport: "streamable-http",
    authMethod: "bearer",
    url: "https://api.githubcopilot.com/mcp/",
    fields: [
      {
        key: "GITHUB_PAT",
        label: "GitHub Personal Access Token",
        description: "Create a fine-grained or classic PAT with repo/read permissions.",
        placeholder: "github_pat_...",
        secret: true,
        required: true,
        target: "bearer",
      },
    ],
    homepageUrl: "https://github.com/github/github-mcp-server",
    featured: true,
  },
  {
    id: "linear",
    name: "Linear",
    namespace: "linear",
    description:
      "Search, create, and update Linear issues, projects, cycles, and comments with 1-click OAuth.",
    category: "Productivity",
    icon: "layers",
    accentColor: "#5e6ad2",
    transport: "streamable-http",
    authMethod: "oauth",
    url: "https://mcp.linear.app/mcp",
    homepageUrl: "https://linear.app/docs/mcp",
    featured: true,
  },
  {
    id: "notion",
    name: "Notion",
    namespace: "notion",
    description:
      "Search workspaces, read pages, query databases, and create structured Notion docs via official Notion OAuth MCP.",
    category: "Productivity",
    icon: "file-text",
    accentColor: "#e2e8f0",
    transport: "streamable-http",
    authMethod: "oauth",
    url: "https://mcp.notion.com/mcp",
    homepageUrl: "https://developers.notion.com/docs/mcp",
    featured: true,
  },
  {
    id: "supabase",
    name: "Supabase",
    namespace: "supabase",
    description:
      "Inspect tables, run SQL queries, manage migrations, edge functions, and branches across Supabase projects.",
    category: "Databases & Cloud",
    icon: "database",
    accentColor: "#3ecf8e",
    transport: "streamable-http",
    authMethod: "oauth",
    url: "https://mcp.supabase.com/mcp",
    homepageUrl: "https://supabase.com/docs/guides/getting-started/mcp",
    featured: true,
  },
  {
    id: "sentry",
    name: "Sentry",
    namespace: "sentry",
    description:
      "Investigate production errors, stack traces, releases, and Seer root-cause analyses using Sentry's official MCP.",
    category: "Developer Tools",
    icon: "shield-alert",
    accentColor: "#f43f5e",
    transport: "streamable-http",
    authMethod: "oauth",
    url: "https://mcp.sentry.dev/mcp",
    homepageUrl: "https://docs.sentry.io/product/sentry-mcp/",
    featured: true,
  },
  {
    id: "vercel",
    name: "Vercel",
    namespace: "vercel",
    description:
      "Manage Vercel deployments, build logs, domains, environment variables, and projects via OAuth.",
    category: "Databases & Cloud",
    icon: "triangle",
    accentColor: "#ffffff",
    transport: "streamable-http",
    authMethod: "oauth",
    url: "https://mcp.vercel.com",
    homepageUrl: "https://vercel.com/docs/mcp",
  },
  {
    id: "filesystem",
    name: "Filesystem",
    namespace: "filesystem",
    description:
      "Read, search, and edit local files within an explicitly allowed directory path.",
    category: "Utilities",
    icon: "folder",
    accentColor: "#f59e0b",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem"],
    fields: [
      {
        key: "ALLOWED_DIR",
        label: "Allowed Directory Path",
        description: "Absolute local path that this MCP server is allowed to access.",
        placeholder: "/Users/me/Projects",
        required: true,
        target: "arg",
      },
    ],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    namespace: "postgres",
    description:
      "Inspect database schemas and execute read-only SQL queries against any PostgreSQL connection string.",
    category: "Databases & Cloud",
    icon: "database",
    accentColor: "#38bdf8",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-postgres"],
    fields: [
      {
        key: "DATABASE_URL",
        label: "PostgreSQL Connection URL",
        placeholder: "postgresql://user:password@localhost:5432/mydb",
        secret: true,
        required: true,
        target: "arg",
      },
    ],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "brave-search",
    name: "Brave Web Search",
    namespace: "brave-search",
    description:
      "Fast web search and local business search powered by the Brave Search API.",
    category: "Search & Browser",
    icon: "search",
    accentColor: "#fb923c",
    transport: "stdio",
    authMethod: "env",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-brave-search"],
    fields: [
      {
        key: "BRAVE_API_KEY",
        label: "Brave Search API Key",
        placeholder: "BSA...",
        secret: true,
        required: true,
        target: "env",
      },
    ],
    homepageUrl: "https://brave.com/search/api/",
  },
  {
    id: "slack",
    name: "Slack",
    namespace: "slack",
    description:
      "List channels, read thread history, search messages, and post updates to Slack workspaces.",
    category: "Productivity",
    icon: "message-square",
    accentColor: "#ec4899",
    transport: "stdio",
    authMethod: "env",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-slack"],
    fields: [
      {
        key: "SLACK_BOT_TOKEN",
        label: "Slack Bot Token",
        placeholder: "xoxb-...",
        secret: true,
        required: true,
        target: "env",
      },
      {
        key: "SLACK_TEAM_ID",
        label: "Slack Team / Workspace ID",
        placeholder: "T01234567",
        required: true,
        target: "env",
      },
    ],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    namespace: "thinking",
    description:
      "Structured step-by-step reflective problem solving with branching and revision support.",
    category: "Utilities",
    icon: "sparkles",
    accentColor: "#a855f7",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "fetch",
    name: "Web Fetch (Markdown)",
    namespace: "fetch",
    description:
      "Fetches web URLs and converts HTML pages cleanly into LLM-friendly Markdown via uvx.",
    category: "Search & Browser",
    icon: "download",
    accentColor: "#06b6d4",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "uvx",
    command: "uvx",
    args: ["mcp-server-fetch"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "git",
    name: "Local Git",
    namespace: "git",
    description:
      "Read, search, diff, log, and inspect local Git repositories via Python's official mcp-server-git.",
    category: "Developer Tools",
    icon: "git-commit",
    accentColor: "#f97316",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "uvx",
    command: "uvx",
    args: ["mcp-server-git"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "time",
    name: "Time & Timezones",
    namespace: "time",
    description:
      "Current time lookup and IANA timezone conversions via uvx mcp-server-time.",
    category: "Utilities",
    icon: "clock",
    accentColor: "#eab308",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "uvx",
    command: "uvx",
    args: ["mcp-server-time"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "everything",
    name: "Everything (MCP Test Suite)",
    namespace: "everything",
    description:
      "Official MCP reference test server with sample tools (echo, add, math, annotations) — great for testing Code Mode.",
    category: "Utilities",
    icon: "flask-conical",
    accentColor: "#14b8a6",
    transport: "stdio",
    authMethod: "none",
    requiredBinary: "npx",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-everything"],
    homepageUrl: "https://github.com/modelcontextprotocol/servers",
  },
];

export const CATALOG_CATEGORIES = [
  "All",
  "Developer Tools",
  "Databases & Cloud",
  "Productivity",
  "Search & Browser",
  "Utilities",
] as const;

export function getCatalogEntry(id: string): CatalogEntry | undefined {
  return ROXY_CATALOG.find((item) => item.id === id);
}
