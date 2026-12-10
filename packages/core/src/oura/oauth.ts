import type { OuraPersonalInfo, OuraTokenSet } from "./types.ts";

const OURA_AUTHORIZE_URL = "https://cloud.ouraring.com/oauth/authorize";
const OURA_TOKEN_URL = "https://api.ouraring.com/oauth/token";
const OURA_PERSONAL_INFO_URL = "https://api.ouraring.com/v2/usercollection/personal_info";

export const OURA_DEFAULT_SCOPES = [
  "email",
  "personal",
  "daily",
  "heartrate",
  "workout",
  "tag",
  "session",
  "spo2",
  "stress",
  "ring_configuration",
  "heart_health",
];

export interface OuraOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes?: string[] | undefined;
}

interface OuraTokenApiResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
}

export function buildOuraAuthorizeUrl(config: OuraOAuthConfig, state: string): string {
  const url = new URL(OURA_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", (config.scopes ?? OURA_DEFAULT_SCOPES).join(" "));
  url.searchParams.set("state", state);
  return url.toString();
}

function parseTokenResponse(
  raw: OuraTokenApiResponse,
  fallbackRefreshToken: string,
  nowMs: number,
): { accessToken: string; refreshToken: string; expiresAt: number; scope: string } {
  if (typeof raw.access_token !== "string" || raw.access_token.length === 0) {
    throw new Error("Oura token response is missing access_token");
  }
  const refreshToken =
    typeof raw.refresh_token === "string" && raw.refresh_token.length > 0
      ? raw.refresh_token
      : fallbackRefreshToken;
  if (refreshToken.length === 0) {
    throw new Error("Oura token response is missing refresh_token");
  }
  const expiresIn = typeof raw.expires_in === "number" ? raw.expires_in : 86400;
  const scope = typeof raw.scope === "string" ? raw.scope : OURA_DEFAULT_SCOPES.join(" ");
  return {
    accessToken: raw.access_token,
    refreshToken,
    expiresAt: nowMs + expiresIn * 1000,
    scope,
  };
}

async function requestOuraToken(
  params: URLSearchParams,
  fetchImpl: typeof fetch,
): Promise<OuraTokenApiResponse> {
  const response = await fetchImpl(OURA_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Oura token request failed with ${String(response.status)}: ${body}`);
  }
  return (await response.json()) as OuraTokenApiResponse;
}

export async function fetchOuraPersonalInfo(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OuraPersonalInfo> {
  const response = await fetchImpl(OURA_PERSONAL_INFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Oura personal_info request failed with ${String(response.status)}: ${body}`);
  }
  return (await response.json()) as OuraPersonalInfo;
}

export async function exchangeOuraCode(
  config: OuraOAuthConfig,
  code: string,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<OuraTokenSet> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const raw = await requestOuraToken(params, fetchImpl);
  const parsed = parseTokenResponse(raw, "", nowMs);
  const personalInfo = await fetchOuraPersonalInfo(parsed.accessToken, fetchImpl);
  return {
    ...parsed,
    userId: personalInfo.id,
    email: personalInfo.email ?? null,
  };
}

export async function refreshOuraToken(
  config: OuraOAuthConfig,
  current: OuraTokenSet,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<OuraTokenSet> {
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: current.refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const raw = await requestOuraToken(params, fetchImpl);
  const parsed = parseTokenResponse(raw, current.refreshToken, nowMs);
  return {
    ...parsed,
    userId: current.userId,
    email: current.email,
  };
}

export function isAllowedOuraUser(
  user: { userId: string; email: string | null },
  allowlist: { allowedEmail?: string | undefined; allowedUserId?: string | undefined },
): boolean {
  if (allowlist.allowedUserId && allowlist.allowedUserId.trim().length > 0) {
    if (user.userId !== allowlist.allowedUserId.trim()) {
      return false;
    }
  }
  if (allowlist.allowedEmail && allowlist.allowedEmail.trim().length > 0) {
    const normalizedAllowed = allowlist.allowedEmail.trim().toLowerCase();
    const normalizedActual = (user.email ?? "").trim().toLowerCase();
    if (normalizedActual !== normalizedAllowed) {
      return false;
    }
  }
  return Boolean(allowlist.allowedEmail?.trim() || allowlist.allowedUserId?.trim());
}
