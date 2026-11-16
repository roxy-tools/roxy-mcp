import crypto from "node:crypto";
import {
  auth,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { RoxyDatabase } from "./db.js";

interface PendingOAuthState {
  serverId: string;
  workspaceId: string;
  createdAt: number;
}

export class RoxyOAuthProvider implements OAuthClientProvider {
  public lastAuthorizationUrl: string | null = null;
  private readonly pendingState: string;

  constructor(
    private readonly db: RoxyDatabase,
    private readonly coordinator: OAuthCoordinator,
    public readonly serverId: string,
    private readonly callbackUrl: string,
    private readonly scopes?: string | null,
    private readonly workspaceId = "default"
  ) {
    this.pendingState = this.coordinator.issueState(serverId, workspaceId);
  }

  get redirectUrl(): string {
    return this.callbackUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    const hasSecret = Boolean(creds.oauthClientSecret);
    return {
      client_name: "Roxy MCP Hub",
      redirect_uris: [this.callbackUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: hasSecret ? "client_secret_post" : "none",
      ...(this.scopes ? { scope: this.scopes } : {}),
    };
  }

  state(): string {
    return this.pendingState;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    if (creds.oauthClientId) {
      return {
        ...(creds.oauthClientInfo ?? {}),
        client_id: creds.oauthClientId,
        ...(creds.oauthClientSecret
          ? { client_secret: creds.oauthClientSecret }
          : {}),
      };
    }
    return creds.oauthClientInfo;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    this.db.saveCredentials(
      this.serverId,
      {
        ...creds,
        oauthClientInfo: clientInformation,
      },
      this.workspaceId
    );
  }

  tokens(): OAuthTokens | undefined {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    return creds.oauthTokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    this.db.saveCredentials(
      this.serverId,
      {
        ...creds,
        oauthTokens: tokens,
      },
      this.workspaceId
    );
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.lastAuthorizationUrl = authorizationUrl.toString();
  }

  saveCodeVerifier(codeVerifier: string): void {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    this.db.saveCredentials(
      this.serverId,
      {
        ...creds,
        oauthCodeVerifier: codeVerifier,
      },
      this.workspaceId
    );
  }

  codeVerifier(): string {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    if (!creds.oauthCodeVerifier) {
      throw new Error("Missing PKCE code verifier for OAuth session");
    }
    return creds.oauthCodeVerifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    this.db.saveCredentials(
      this.serverId,
      {
        ...creds,
        oauthDiscovery: state,
      },
      this.workspaceId
    );
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    return creds.oauthDiscovery;
  }

  invalidateCredentials(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery"
  ): void {
    const creds = this.db.getCredentials(this.serverId, this.workspaceId);
    if (scope === "all") {
      delete creds.oauthTokens;
      delete creds.oauthClientInfo;
      delete creds.oauthCodeVerifier;
      delete creds.oauthDiscovery;
    } else if (scope === "client") {
      delete creds.oauthClientInfo;
    } else if (scope === "tokens") {
      delete creds.oauthTokens;
    } else if (scope === "verifier") {
      delete creds.oauthCodeVerifier;
    } else if (scope === "discovery") {
      delete creds.oauthDiscovery;
    }
    this.db.saveCredentials(this.serverId, creds, this.workspaceId);
  }
}

export class OAuthCoordinator {
  private readonly states = new Map<string, PendingOAuthState>();

  constructor(
    private readonly db: RoxyDatabase,
    private getCallbackUrl: () => string
  ) {}

  createProvider(
    serverId: string,
    scopes?: string | null,
    workspaceId = "default"
  ): RoxyOAuthProvider {
    this.pruneExpired();
    return new RoxyOAuthProvider(
      this.db,
      this,
      serverId,
      this.getCallbackUrl(),
      scopes,
      workspaceId
    );
  }

  issueState(serverId: string, workspaceId = "default"): string {
    const state = crypto.randomBytes(24).toString("hex");
    this.states.set(state, {
      serverId,
      workspaceId,
      createdAt: Date.now(),
    });
    return state;
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [key, val] of this.states.entries()) {
      if (val.createdAt < cutoff) {
        this.states.delete(key);
      }
    }
  }

  async startAuthorizationUrl(
    serverId: string,
    workspaceId = "default"
  ): Promise<{ status: "authorized" | "redirect"; authorizationUrl?: string }> {
    const server = this.db.getServer(serverId, workspaceId);
    if (!server || !server.url) {
      throw new Error("Server does not have a valid remote URL for OAuth");
    }

    const provider = this.createProvider(
      serverId,
      server.oauthScopes,
      workspaceId
    );
    const result = await auth(provider, {
      serverUrl: server.url,
      scope: server.oauthScopes ?? undefined,
    });

    if (result === "AUTHORIZED") {
      return { status: "authorized" };
    }
    if (!provider.lastAuthorizationUrl) {
      throw new Error("OAuth provider did not produce an authorization URL");
    }
    return {
      status: "redirect",
      authorizationUrl: provider.lastAuthorizationUrl,
    };
  }

  async completeCallback(
    code: string,
    state: string
  ): Promise<{ serverId: string; workspaceId: string }> {
    this.pruneExpired();
    const pending = this.states.get(state);
    if (!pending) {
      throw new Error("Invalid or expired OAuth state parameter");
    }
    this.states.delete(state);

    const server = this.db.getServer(pending.serverId, pending.workspaceId);
    if (!server || !server.url) {
      throw new Error("Target MCP server no longer exists");
    }

    const provider = this.createProvider(
      pending.serverId,
      server.oauthScopes,
      pending.workspaceId
    );
    await auth(provider, {
      serverUrl: server.url,
      authorizationCode: code,
      scope: server.oauthScopes ?? undefined,
    });

    return { serverId: pending.serverId, workspaceId: pending.workspaceId };
  }
}
