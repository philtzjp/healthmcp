import { createMcpHandler } from "@modelcontextprotocol/server";

import { createOuraMcpServer } from "./mcp/server.ts";
import {
  buildOuraOAuthConfig,
  handleAuthorizationServerMetadata,
  handleAuthorize,
  handleClientRegistration,
  handleOuraCallback,
  handleProtectedResourceMetadata,
  handleRevoke,
  handleToken,
  loadOwnerOuraTokens,
  resolveOrigin,
  saveOwnerOuraTokens,
  verifyBearerToken,
} from "./oauth/server.ts";
import type { HealthMcpConfig } from "./oauth/types.ts";
import { OuraClient } from "./oura/client.ts";
import type { StateStore } from "./store.ts";

export interface HandlerOptions {
  fetchImpl?: typeof fetch | undefined;
  now?: (() => number) | undefined;
}

export function readConfigFromRecord(record: Record<string, string | undefined>): HealthMcpConfig {
  const ouraClientId = record["OURA_CLIENT_ID"]?.trim();
  const ouraClientSecret = record["OURA_CLIENT_SECRET"]?.trim();
  const allowedOuraEmail = record["ALLOWED_OURA_EMAIL"]?.trim();
  const allowedOuraUserId = record["ALLOWED_OURA_USER_ID"]?.trim();
  const baseUrl = record["BASE_URL"]?.trim();

  if (!ouraClientId || !ouraClientSecret) {
    throw new Error("OURA_CLIENT_ID and OURA_CLIENT_SECRET must be configured");
  }
  if (!allowedOuraEmail && !allowedOuraUserId) {
    throw new Error("Either ALLOWED_OURA_EMAIL or ALLOWED_OURA_USER_ID must be configured");
  }

  return {
    ouraClientId,
    ouraClientSecret,
    allowedOuraEmail: allowedOuraEmail || undefined,
    allowedOuraUserId: allowedOuraUserId || undefined,
    baseUrl: baseUrl || undefined,
  };
}

type RouteHandler = () => Promise<Response> | Response;

function createOAuthRoutes(
  request: Request,
  config: HealthMcpConfig,
  store: StateStore,
  origin: string,
  fetchImpl: typeof fetch,
  nowMs: number,
): Record<string, RouteHandler> {
  return {
    "GET /.well-known/oauth-protected-resource": () => handleProtectedResourceMetadata(origin),
    "GET /.well-known/oauth-protected-resource/mcp": () => handleProtectedResourceMetadata(origin),
    "GET /.well-known/oauth-authorization-server": () => handleAuthorizationServerMetadata(origin),
    "POST /oauth/register": () => handleClientRegistration(request, store, nowMs),
    "GET /oauth/authorize": () => handleAuthorize(request, config, store),
    "GET /oauth/callback": () => handleOuraCallback(request, config, store, fetchImpl, nowMs),
    "POST /oauth/token": () => handleToken(request, store, nowMs),
    "POST /oauth/revoke": () => handleRevoke(request, store),
  };
}

function handleOAuthRoute(
  pathname: string,
  method: string,
  request: Request,
  config: HealthMcpConfig,
  store: StateStore,
  origin: string,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<Response> | Response | null {
  const routes = createOAuthRoutes(request, config, store, origin, fetchImpl, nowMs);
  const matched = routes[`${method} ${pathname}`];
  return matched ? matched() : null;
}

export function createHealthMcpHandler(
  config: HealthMcpConfig,
  store: StateStore,
  options: HandlerOptions = {},
): (request: Request) => Promise<Response> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const origin = resolveOrigin(request, config.baseUrl);
    const { pathname } = url;

    if (request.method === "GET" && (pathname === "/" || pathname === "/health")) {
      return new Response(
        JSON.stringify({
          name: "healthmcp",
          status: "ok",
          mcp_endpoint: `${origin}/mcp`,
        }),
        {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      );
    }

    const oauthResponse = await handleOAuthRoute(
      pathname,
      request.method,
      request,
      config,
      store,
      origin,
      fetchImpl,
      now(),
    );
    if (oauthResponse) {
      return oauthResponse;
    }

    if (pathname === "/mcp") {
      const verified = await verifyBearerToken(request, store, origin, now());
      if (!verified.ok) {
        return verified.response;
      }

      const ouraClient = new OuraClient(
        buildOuraOAuthConfig(config, origin),
        {
          getTokens: () => loadOwnerOuraTokens(store),
          saveTokens: (tokens) => saveOwnerOuraTokens(store, tokens),
        },
        fetchImpl,
        now,
      );

      const mcpHandler = createMcpHandler(() => createOuraMcpServer(ouraClient));
      return mcpHandler.fetch(request, {
        authInfo: {
          token: verified.token,
          clientId: verified.record.clientId,
          scopes: verified.record.scope.split(" ").filter(Boolean),
          expiresAt: Math.floor(verified.record.expiresAt / 1000),
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  };
}
