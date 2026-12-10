export interface HealthMcpConfig {
  ouraClientId: string;
  ouraClientSecret: string;
  allowedOuraEmail?: string | undefined;
  allowedOuraUserId?: string | undefined;
  baseUrl?: string | undefined;
}

export interface RegisteredClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

export interface PendingAuthorization {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  clientState: string | null;
  scope: string;
  resource: string | null;
}

export interface AuthorizationCodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string | null;
  subject: string;
  expiresAt: number;
}

export interface AccessTokenRecord {
  clientId: string;
  scope: string;
  resource: string | null;
  subject: string;
  expiresAt: number;
}

export interface RefreshTokenRecord {
  clientId: string;
  scope: string;
  resource: string | null;
  subject: string;
  expiresAt: number;
}
