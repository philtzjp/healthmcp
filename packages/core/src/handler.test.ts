import { describe, expect, it } from "vite-plus/test";

import { createHealthMcpHandler, readConfigFromRecord } from "./handler.ts";
import { sha256Base64Url } from "./oauth/crypto.ts";
import type { StateStore } from "./store.ts";

class MemoryStateStore implements StateStore {
  private readonly entries = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.entries.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

function createMockOuraFetch(
  options: {
    email?: string;
    userId?: string;
    sleepData?: Record<string, unknown>[];
    onTokenRequest?: (params: URLSearchParams) => void;
  } = {},
): typeof fetch {
  const email = options.email ?? "owner@example.com";
  const userId = options.userId ?? "oura-user-1";
  const sleepData = options.sleepData ?? [{ id: "sleep-1", day: "2026-12-10", score: 88 }];

  return async function mockFetch(
    this: unknown,
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Illegal invocation: function called with incorrect `this` reference");
    }
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url === "https://api.ouraring.com/oauth/token") {
      const body = typeof init?.body === "string" ? init.body : "";
      const params = new URLSearchParams(body);
      options.onTokenRequest?.(params);
      const grantType = params.get("grant_type");
      return new Response(
        JSON.stringify({
          access_token: grantType === "refresh_token" ? "oura-access-refreshed" : "oura-access-1",
          refresh_token: grantType === "refresh_token" ? "oura-refresh-2" : "oura-refresh-1",
          expires_in: 3600,
          scope: "email personal daily",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url === "https://api.ouraring.com/v2/usercollection/personal_info") {
      return new Response(JSON.stringify({ id: userId, email, age: 30 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.startsWith("https://api.ouraring.com/v2/usercollection/daily_sleep")) {
      return new Response(JSON.stringify({ data: sleepData, next_token: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.startsWith("https://api.ouraring.com/v2/usercollection/")) {
      return new Response(JSON.stringify({ data: [], next_token: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  } as typeof fetch;
}

describe("readConfigFromRecord", () => {
  it("parses valid configuration", () => {
    const config = readConfigFromRecord({
      OURA_CLIENT_ID: "cid",
      OURA_CLIENT_SECRET: "csecret",
      ALLOWED_OURA_EMAIL: "owner@example.com",
    });
    expect(config.ouraClientId).toBe("cid");
    expect(config.ouraClientSecret).toBe("csecret");
    expect(config.allowedOuraEmail).toBe("owner@example.com");
  });

  it("throws when allowlist is missing", () => {
    expect(() =>
      readConfigFromRecord({
        OURA_CLIENT_ID: "cid",
        OURA_CLIENT_SECRET: "csecret",
      }),
    ).toThrow(/ALLOWED_OURA_EMAIL/);
  });
});

describe("createHealthMcpHandler", () => {
  const baseConfig = {
    ouraClientId: "oura-client-id",
    ouraClientSecret: "oura-client-secret",
    allowedOuraEmail: "owner@example.com",
  };

  it("returns health status and OAuth discovery metadata", async () => {
    const store = new MemoryStateStore();
    const handler = createHealthMcpHandler(baseConfig, store);

    const health = await handler(new Request("https://health.example.com/health"));
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { status: string; mcp_endpoint: string };
    expect(healthBody.status).toBe("ok");
    expect(healthBody.mcp_endpoint).toBe("https://health.example.com/mcp");

    const prm = await handler(
      new Request("https://health.example.com/.well-known/oauth-protected-resource"),
    );
    expect(prm.status).toBe(200);
    const prmBody = (await prm.json()) as { resource: string; authorization_servers: string[] };
    expect(prmBody.resource).toBe("https://health.example.com/mcp");
    expect(prmBody.authorization_servers).toEqual(["https://health.example.com"]);

    const asMeta = await handler(
      new Request("https://health.example.com/.well-known/oauth-authorization-server"),
    );
    expect(asMeta.status).toBe(200);
    const asBody = (await asMeta.json()) as {
      token_endpoint: string;
      registration_endpoint: string;
    };
    expect(asBody.token_endpoint).toBe("https://health.example.com/oauth/token");
    expect(asBody.registration_endpoint).toBe("https://health.example.com/oauth/register");
  });

  it("returns 401 with WWW-Authenticate when /mcp is called without a token", async () => {
    const store = new MemoryStateStore();
    const handler = createHealthMcpHandler(baseConfig, store);

    const response = await handler(
      new Request("https://health.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate") ?? "").toMatch(
      /resource_metadata="https:\/\/health\.example\.com\/\.well-known\/oauth-protected-resource"/,
    );
  });

  it("completes OAuth 2.1 flow and serves Oura tools over MCP", async () => {
    const store = new MemoryStateStore();
    let nowMs = 1_700_000_000_000;
    const tokenGrants: string[] = [];
    const mockFetch = createMockOuraFetch({
      onTokenRequest: (params) => {
        tokenGrants.push(params.get("grant_type") ?? "");
      },
    });
    const handler = createHealthMcpHandler(baseConfig, store, {
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    const registerRes = await handler(
      new Request("https://health.example.com/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Test",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        }),
      }),
    );
    expect(registerRes.status).toBe(201);
    const registered = (await registerRes.json()) as { client_id: string };

    const codeVerifier = "test-pkce-verifier-value-with-sufficient-entropy-123456";
    const codeChallenge = await sha256Base64Url(codeVerifier);

    const authorizeUrl = new URL("https://health.example.com/oauth/authorize");
    authorizeUrl.searchParams.set("client_id", registered.client_id);
    authorizeUrl.searchParams.set("redirect_uri", "https://claude.ai/api/mcp/auth_callback");
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    authorizeUrl.searchParams.set("state", "client-state-xyz");

    const authorizeRes = await handler(new Request(authorizeUrl.toString()));
    expect(authorizeRes.status).toBe(302);
    const ouraLocation = new URL(authorizeRes.headers.get("location") ?? "");
    expect(ouraLocation.origin).toBe("https://cloud.ouraring.com");
    const ouraState = ouraLocation.searchParams.get("state") ?? "";
    expect(ouraState.length).toBeGreaterThan(0);

    const callbackUrl = new URL("https://health.example.com/oauth/callback");
    callbackUrl.searchParams.set("code", "oura-auth-code");
    callbackUrl.searchParams.set("state", ouraState);

    const callbackRes = await handler(new Request(callbackUrl.toString()));
    expect(callbackRes.status).toBe(302);
    const clientLocation = new URL(callbackRes.headers.get("location") ?? "");
    expect(clientLocation.origin).toBe("https://claude.ai");
    expect(clientLocation.searchParams.get("state")).toBe("client-state-xyz");
    const mcpCode = clientLocation.searchParams.get("code") ?? "";
    expect(mcpCode.length).toBeGreaterThan(0);

    const tokenRes = await handler(
      new Request("https://health.example.com/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: mcpCode,
          client_id: registered.client_id,
          redirect_uri: "https://claude.ai/api/mcp/auth_callback",
          code_verifier: codeVerifier,
        }).toString(),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const tokens = (await tokenRes.json()) as { access_token: string; refresh_token: string };
    expect(tokens.access_token.length).toBeGreaterThan(0);
    expect(tokens.refresh_token.length).toBeGreaterThan(0);

    const callToolRes = await handler(
      new Request("https://health.example.com/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokens.access_token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "get_daily_sleep",
            arguments: { start_date: "2026-12-01", end_date: "2026-12-10" },
          },
        }),
      }),
    );
    expect(callToolRes.status).toBe(200);
    const callText = await callToolRes.text();
    expect(callText).toMatch(/sleep-1/);

    nowMs += 3_600_000;
    const refreshRes = await handler(
      new Request("https://health.example.com/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: registered.client_id,
        }).toString(),
      }),
    );
    expect(refreshRes.status).toBe(200);
    const refreshedMcp = (await refreshRes.json()) as { access_token: string };

    const refreshedToolRes = await handler(
      new Request("https://health.example.com/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${refreshedMcp.access_token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "get_health_summary",
            arguments: { start_date: "2026-12-01", end_date: "2026-12-10" },
          },
        }),
      }),
    );
    expect(refreshedToolRes.status).toBe(200);
    expect(tokenGrants).toEqual(["authorization_code", "refresh_token"]);
  });

  it("denies Oura accounts not matching the configured owner email", async () => {
    const store = new MemoryStateStore();
    const handler = createHealthMcpHandler(baseConfig, store, {
      fetchImpl: createMockOuraFetch({ email: "intruder@example.com" }),
    });

    const registerRes = await handler(
      new Request("https://health.example.com/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        }),
      }),
    );
    const registered = (await registerRes.json()) as { client_id: string };
    const codeChallenge = await sha256Base64Url("verifier-12345");

    const authorizeUrl = new URL("https://health.example.com/oauth/authorize");
    authorizeUrl.searchParams.set("client_id", registered.client_id);
    authorizeUrl.searchParams.set("redirect_uri", "https://claude.ai/api/mcp/auth_callback");
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");

    const authorizeRes = await handler(new Request(authorizeUrl.toString()));
    const ouraState =
      new URL(authorizeRes.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const callbackUrl = new URL("https://health.example.com/oauth/callback");
    callbackUrl.searchParams.set("code", "oura-code");
    callbackUrl.searchParams.set("state", ouraState);

    const callbackRes = await handler(new Request(callbackUrl.toString()));
    expect(callbackRes.status).toBe(302);
    const clientLocation = new URL(callbackRes.headers.get("location") ?? "");
    expect(clientLocation.searchParams.get("error")).toBe("access_denied");
  });
});
