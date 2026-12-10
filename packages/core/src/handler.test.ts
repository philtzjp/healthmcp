import assert from "node:assert/strict";
import { describe, it } from "node:test";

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

void describe("readConfigFromRecord", async () => {
  await it("parses valid configuration", () => {
    const config = readConfigFromRecord({
      OURA_CLIENT_ID: "cid",
      OURA_CLIENT_SECRET: "csecret",
      ALLOWED_OURA_EMAIL: "owner@example.com",
    });
    assert.equal(config.ouraClientId, "cid");
    assert.equal(config.ouraClientSecret, "csecret");
    assert.equal(config.allowedOuraEmail, "owner@example.com");
  });

  await it("throws when allowlist is missing", () => {
    assert.throws(
      () =>
        readConfigFromRecord({
          OURA_CLIENT_ID: "cid",
          OURA_CLIENT_SECRET: "csecret",
        }),
      /ALLOWED_OURA_EMAIL/,
    );
  });
});

void describe("createHealthMcpHandler", async () => {
  const baseConfig = {
    ouraClientId: "oura-client-id",
    ouraClientSecret: "oura-client-secret",
    allowedOuraEmail: "owner@example.com",
  };

  await it("returns health status and OAuth discovery metadata", async () => {
    const store = new MemoryStateStore();
    const handler = createHealthMcpHandler(baseConfig, store);

    const health = await handler(new Request("https://health.example.com/health"));
    assert.equal(health.status, 200);
    const healthBody = (await health.json()) as { status: string; mcp_endpoint: string };
    assert.equal(healthBody.status, "ok");
    assert.equal(healthBody.mcp_endpoint, "https://health.example.com/mcp");

    const prm = await handler(
      new Request("https://health.example.com/.well-known/oauth-protected-resource"),
    );
    assert.equal(prm.status, 200);
    const prmBody = (await prm.json()) as { resource: string; authorization_servers: string[] };
    assert.equal(prmBody.resource, "https://health.example.com/mcp");
    assert.deepEqual(prmBody.authorization_servers, ["https://health.example.com"]);

    const asMeta = await handler(
      new Request("https://health.example.com/.well-known/oauth-authorization-server"),
    );
    assert.equal(asMeta.status, 200);
    const asBody = (await asMeta.json()) as {
      token_endpoint: string;
      registration_endpoint: string;
    };
    assert.equal(asBody.token_endpoint, "https://health.example.com/oauth/token");
    assert.equal(asBody.registration_endpoint, "https://health.example.com/oauth/register");
  });

  await it("returns 401 with WWW-Authenticate when /mcp is called without a token", async () => {
    const store = new MemoryStateStore();
    const handler = createHealthMcpHandler(baseConfig, store);

    const response = await handler(
      new Request("https://health.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    assert.equal(response.status, 401);
    assert.match(
      response.headers.get("www-authenticate") ?? "",
      /resource_metadata="https:\/\/health\.example\.com\/\.well-known\/oauth-protected-resource"/,
    );
  });

  await it("completes OAuth 2.1 flow and serves Oura tools over MCP", async () => {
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
    assert.equal(registerRes.status, 201);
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
    assert.equal(authorizeRes.status, 302);
    const ouraLocation = new URL(authorizeRes.headers.get("location") ?? "");
    assert.equal(ouraLocation.origin, "https://cloud.ouraring.com");
    const ouraState = ouraLocation.searchParams.get("state") ?? "";
    assert.ok(ouraState.length > 0);

    const callbackUrl = new URL("https://health.example.com/oauth/callback");
    callbackUrl.searchParams.set("code", "oura-auth-code");
    callbackUrl.searchParams.set("state", ouraState);

    const callbackRes = await handler(new Request(callbackUrl.toString()));
    assert.equal(callbackRes.status, 302);
    const clientLocation = new URL(callbackRes.headers.get("location") ?? "");
    assert.equal(clientLocation.origin, "https://claude.ai");
    assert.equal(clientLocation.searchParams.get("state"), "client-state-xyz");
    const mcpCode = clientLocation.searchParams.get("code") ?? "";
    assert.ok(mcpCode.length > 0);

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
    assert.equal(tokenRes.status, 200);
    const tokens = (await tokenRes.json()) as { access_token: string; refresh_token: string };
    assert.ok(tokens.access_token.length > 0);
    assert.ok(tokens.refresh_token.length > 0);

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
    assert.equal(callToolRes.status, 200);
    const callText = await callToolRes.text();
    assert.match(callText, /sleep-1/);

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
    assert.equal(refreshRes.status, 200);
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
    assert.equal(refreshedToolRes.status, 200);
    assert.deepEqual(tokenGrants, ["authorization_code", "refresh_token"]);
  });

  await it("denies Oura accounts not matching the configured owner email", async () => {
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
    assert.equal(callbackRes.status, 302);
    const clientLocation = new URL(callbackRes.headers.get("location") ?? "");
    assert.equal(clientLocation.searchParams.get("error"), "access_denied");
  });
});
