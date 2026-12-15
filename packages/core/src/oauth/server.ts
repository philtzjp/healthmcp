import { buildOuraAuthorizeUrl, exchangeOuraCode, isAllowedOuraUser } from "../oura/oauth.ts";
import type { OuraOAuthConfig } from "../oura/oauth.ts";
import type { OuraTokenSet } from "../oura/types.ts";
import type { StateStore } from "../store.ts";
import { randomToken, sha256Base64Url, timingSafeEqual } from "./crypto.ts";
import type {
  AccessTokenRecord,
  AuthorizationCodeRecord,
  HealthMcpConfig,
  PendingAuthorization,
  RefreshTokenRecord,
  RegisteredClient,
} from "./types.ts";

const MCP_SCOPE = "oura:read";
const PENDING_TTL_SECONDS = 600;
const AUTH_CODE_TTL_SECONDS = 300;
const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const OURA_TOKEN_KEY = "oura:tokens:owner";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function oauthError(error: string, description: string, status = 400): Response {
  return jsonResponse({ error, error_description: description }, status);
}

export function resolveOrigin(request: Request, configuredBaseUrl?: string): string {
  if (configuredBaseUrl && configuredBaseUrl.trim().length > 0) {
    return new URL(configuredBaseUrl.trim()).origin;
  }
  return new URL(request.url).origin;
}

export function buildOuraOAuthConfig(config: HealthMcpConfig, origin: string): OuraOAuthConfig {
  return {
    clientId: config.ouraClientId,
    clientSecret: config.ouraClientSecret,
    redirectUri: `${origin}/oauth/callback`,
  };
}

function isAllowedRedirectUri(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  }
  return false;
}

export function handleProtectedResourceMetadata(origin: string): Response {
  return jsonResponse({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [MCP_SCOPE],
  });
}

export function handleAuthorizationServerMetadata(origin: string): Response {
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [MCP_SCOPE],
  });
}

export async function handleClientRegistration(
  request: Request,
  store: StateStore,
  nowMs: number = Date.now(),
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Request body must be valid JSON");
  }

  const rawUris = body["redirect_uris"];
  if (!Array.isArray(rawUris) || rawUris.length === 0) {
    return oauthError("invalid_redirect_uri", "redirect_uris must be a non-empty array");
  }
  const redirectUris: string[] = [];
  for (const item of rawUris) {
    if (typeof item !== "string" || !isAllowedRedirectUri(item)) {
      return oauthError("invalid_redirect_uri", "Each redirect_uri must use https or localhost");
    }
    redirectUris.push(item);
  }

  const clientName =
    typeof body["client_name"] === "string" && body["client_name"].trim().length > 0
      ? body["client_name"].trim()
      : "MCP Client";
  const clientId = `mcp_${randomToken(18)}`;
  const record: RegisteredClient = {
    clientId,
    clientName,
    redirectUris,
    createdAt: Math.floor(nowMs / 1000),
  };
  await store.put(`oauth:client:${clientId}`, JSON.stringify(record));

  return jsonResponse(
    {
      client_id: record.clientId,
      client_id_issued_at: record.createdAt,
      client_name: record.clientName,
      redirect_uris: record.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

export async function handleAuthorize(
  request: Request,
  config: HealthMcpConfig,
  store: StateStore,
): Promise<Response> {
  const url = new URL(request.url);
  const clientId = url.searchParams.get("client_id");
  const redirectUri = url.searchParams.get("redirect_uri");
  const responseType = url.searchParams.get("response_type");
  const codeChallenge = url.searchParams.get("code_challenge");
  const codeChallengeMethod = url.searchParams.get("code_challenge_method");

  if (!clientId || !redirectUri) {
    return oauthError("invalid_request", "client_id and redirect_uri are required");
  }
  const rawClient = await store.get(`oauth:client:${clientId}`);
  if (!rawClient) {
    return oauthError("invalid_client", "Unknown client_id");
  }
  const client = JSON.parse(rawClient) as RegisteredClient;
  if (!client.redirectUris.includes(redirectUri) || !isAllowedRedirectUri(redirectUri)) {
    return oauthError("invalid_redirect_uri", "redirect_uri is not registered for this client");
  }
  if (responseType !== "code") {
    return oauthError("unsupported_response_type", "Only response_type=code is supported");
  }
  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return oauthError("invalid_request", "PKCE with code_challenge_method=S256 is required");
  }

  const ouraState = randomToken(24);
  const pending: PendingAuthorization = {
    clientId,
    redirectUri,
    codeChallenge,
    clientState: url.searchParams.get("state"),
    scope: url.searchParams.get("scope") ?? MCP_SCOPE,
    resource: url.searchParams.get("resource"),
  };
  await store.put(`oauth:pending:${ouraState}`, JSON.stringify(pending), PENDING_TTL_SECONDS);

  const origin = resolveOrigin(request, config.baseUrl);
  const ouraUrl = buildOuraAuthorizeUrl(buildOuraOAuthConfig(config, origin), ouraState);
  return Response.redirect(ouraUrl, 302);
}

function buildClientRedirect(redirectUri: string, params: Record<string, string | null>): Response {
  const destination = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) {
      destination.searchParams.set(key, value);
    }
  }
  return Response.redirect(destination.toString(), 302);
}

export async function handleOuraCallback(
  request: Request,
  config: HealthMcpConfig,
  store: StateStore,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  if (!state) {
    return oauthError("invalid_request", "Missing OAuth state");
  }
  const pendingKey = `oauth:pending:${state}`;
  const rawPending = await store.get(pendingKey);
  if (!rawPending) {
    return oauthError("invalid_request", "OAuth state is invalid or expired");
  }
  await store.delete(pendingKey);
  const pending = JSON.parse(rawPending) as PendingAuthorization;

  const ouraError = url.searchParams.get("error");
  if (ouraError) {
    return buildClientRedirect(pending.redirectUri, {
      error: "access_denied",
      error_description: url.searchParams.get("error_description") ?? ouraError,
      state: pending.clientState,
    });
  }

  const ouraCode = url.searchParams.get("code");
  if (!ouraCode) {
    return buildClientRedirect(pending.redirectUri, {
      error: "server_error",
      error_description: "Oura callback did not include an authorization code",
      state: pending.clientState,
    });
  }

  const origin = resolveOrigin(request, config.baseUrl);
  let tokenSet: OuraTokenSet;
  try {
    tokenSet = await exchangeOuraCode(
      buildOuraOAuthConfig(config, origin),
      ouraCode,
      fetchImpl,
      nowMs,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Oura token exchange failed";
    return buildClientRedirect(pending.redirectUri, {
      error: "server_error",
      error_description: message,
      state: pending.clientState,
    });
  }

  if (
    !isAllowedOuraUser(tokenSet, {
      allowedEmail: config.allowedOuraEmail,
      allowedUserId: config.allowedOuraUserId,
    })
  ) {
    return buildClientRedirect(pending.redirectUri, {
      error: "access_denied",
      error_description: "This Oura account is not authorized for this MCP server",
      state: pending.clientState,
    });
  }

  await store.put(OURA_TOKEN_KEY, JSON.stringify(tokenSet));

  const mcpCode = randomToken(32);
  const codeRecord: AuthorizationCodeRecord = {
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    codeChallenge: pending.codeChallenge,
    scope: MCP_SCOPE,
    resource: pending.resource,
    subject: tokenSet.userId,
    expiresAt: nowMs + AUTH_CODE_TTL_SECONDS * 1000,
  };
  await store.put(`oauth:code:${mcpCode}`, JSON.stringify(codeRecord), AUTH_CODE_TTL_SECONDS);

  return buildClientRedirect(pending.redirectUri, {
    code: mcpCode,
    state: pending.clientState,
  });
}

async function issueTokens(
  store: StateStore,
  details: { clientId: string; scope: string; resource: string | null; subject: string },
  nowMs: number,
): Promise<Response> {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const accessHash = await sha256Base64Url(accessToken);
  const refreshHash = await sha256Base64Url(refreshToken);

  const accessRecord: AccessTokenRecord = {
    ...details,
    expiresAt: nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000,
  };
  const refreshRecord: RefreshTokenRecord = {
    ...details,
    expiresAt: nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000,
  };

  await store.put(
    `oauth:access:${accessHash}`,
    JSON.stringify(accessRecord),
    ACCESS_TOKEN_TTL_SECONDS,
  );
  await store.put(
    `oauth:refresh:${refreshHash}`,
    JSON.stringify(refreshRecord),
    REFRESH_TOKEN_TTL_SECONDS,
  );

  return jsonResponse({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: details.scope,
  });
}

interface ParsedAuthCodeGrant {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}

function parseAuthCodeGrantParams(params: URLSearchParams): ParsedAuthCodeGrant | null {
  const code = params.get("code");
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const codeVerifier = params.get("code_verifier");
  if (!code || !clientId || !redirectUri || !codeVerifier) {
    return null;
  }
  return { code, clientId, redirectUri, codeVerifier };
}

function isMatchingAuthCode(
  record: AuthorizationCodeRecord,
  grant: ParsedAuthCodeGrant,
  nowMs: number,
): boolean {
  return (
    record.expiresAt > nowMs &&
    record.clientId === grant.clientId &&
    record.redirectUri === grant.redirectUri
  );
}

async function handleAuthorizationCodeGrant(
  params: URLSearchParams,
  store: StateStore,
  nowMs: number,
): Promise<Response> {
  const grant = parseAuthCodeGrantParams(params);
  if (!grant) {
    return oauthError(
      "invalid_request",
      "code, client_id, redirect_uri, and code_verifier are required",
    );
  }

  const codeKey = `oauth:code:${grant.code}`;
  const rawCode = await store.get(codeKey);
  if (!rawCode) {
    return oauthError("invalid_grant", "Authorization code is invalid or expired");
  }
  await store.delete(codeKey);
  const record = JSON.parse(rawCode) as AuthorizationCodeRecord;

  if (!isMatchingAuthCode(record, grant, nowMs)) {
    return oauthError("invalid_grant", "Authorization code validation failed");
  }

  const expectedChallenge = await sha256Base64Url(grant.codeVerifier);
  if (!timingSafeEqual(expectedChallenge, record.codeChallenge)) {
    return oauthError("invalid_grant", "PKCE code_verifier mismatch");
  }

  return issueTokens(
    store,
    {
      clientId: record.clientId,
      scope: record.scope,
      resource: record.resource,
      subject: record.subject,
    },
    nowMs,
  );
}

async function handleRefreshTokenGrant(
  params: URLSearchParams,
  store: StateStore,
  nowMs: number,
): Promise<Response> {
  const refreshToken = params.get("refresh_token");
  const clientId = params.get("client_id");
  if (!refreshToken || !clientId) {
    return oauthError("invalid_request", "refresh_token and client_id are required");
  }

  const refreshHash = await sha256Base64Url(refreshToken);
  const refreshKey = `oauth:refresh:${refreshHash}`;
  const rawRefresh = await store.get(refreshKey);
  if (!rawRefresh) {
    return oauthError("invalid_grant", "Refresh token is invalid or expired");
  }
  await store.delete(refreshKey);
  const record = JSON.parse(rawRefresh) as RefreshTokenRecord;

  if (record.expiresAt <= nowMs || record.clientId !== clientId) {
    return oauthError("invalid_grant", "Refresh token validation failed");
  }

  return issueTokens(
    store,
    {
      clientId: record.clientId,
      scope: record.scope,
      resource: record.resource,
      subject: record.subject,
    },
    nowMs,
  );
}

export async function handleToken(
  request: Request,
  store: StateStore,
  nowMs: number = Date.now(),
): Promise<Response> {
  const body = await request.text();
  const params = new URLSearchParams(body);
  const grantType = params.get("grant_type");

  if (grantType === "authorization_code") {
    return handleAuthorizationCodeGrant(params, store, nowMs);
  }
  if (grantType === "refresh_token") {
    return handleRefreshTokenGrant(params, store, nowMs);
  }
  return oauthError(
    "unsupported_grant_type",
    "Supported grant types are authorization_code and refresh_token",
  );
}

export async function handleRevoke(request: Request, store: StateStore): Promise<Response> {
  const body = await request.text();
  const params = new URLSearchParams(body);
  const token = params.get("token");
  if (token) {
    const hash = await sha256Base64Url(token);
    await store.delete(`oauth:access:${hash}`);
    await store.delete(`oauth:refresh:${hash}`);
  }
  return new Response(null, { status: 200 });
}

export async function verifyBearerToken(
  request: Request,
  store: StateStore,
  origin: string,
  nowMs: number = Date.now(),
): Promise<
  { ok: true; record: AccessTokenRecord; token: string } | { ok: false; response: Response }
> {
  const challengeHeader = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: jsonResponse(
        { error: "unauthorized", error_description: "Missing Bearer token" },
        401,
        { "www-authenticate": challengeHeader },
      ),
    };
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const hash = await sha256Base64Url(token);
  const raw = await store.get(`oauth:access:${hash}`);
  if (!raw) {
    return {
      ok: false,
      response: jsonResponse(
        { error: "invalid_token", error_description: "Access token is invalid or expired" },
        401,
        { "www-authenticate": challengeHeader },
      ),
    };
  }
  const record = JSON.parse(raw) as AccessTokenRecord;
  if (record.expiresAt <= nowMs) {
    await store.delete(`oauth:access:${hash}`);
    return {
      ok: false,
      response: jsonResponse(
        { error: "invalid_token", error_description: "Access token has expired" },
        401,
        { "www-authenticate": challengeHeader },
      ),
    };
  }

  return { ok: true, record, token };
}

export async function loadOwnerOuraTokens(store: StateStore): Promise<OuraTokenSet | null> {
  const raw = await store.get(OURA_TOKEN_KEY);
  if (!raw) {
    return null;
  }
  return JSON.parse(raw) as OuraTokenSet;
}

export async function saveOwnerOuraTokens(store: StateStore, tokens: OuraTokenSet): Promise<void> {
  await store.put(OURA_TOKEN_KEY, JSON.stringify(tokens));
}
