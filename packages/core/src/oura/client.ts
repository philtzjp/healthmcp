import { fetchOuraPersonalInfo, refreshOuraToken } from "./oauth.ts";
import type { OuraOAuthConfig } from "./oauth.ts";
import type {
  DateRangeParams,
  DatetimeRangeParams,
  OuraPaginatedResponse,
  OuraPersonalInfo,
  OuraTokenSet,
} from "./types.ts";

const OURA_API_BASE = "https://api.ouraring.com/v2/usercollection";
const REFRESH_BUFFER_MS = 60_000;
const MAX_PAGES = 20;

export interface OuraTokenProvider {
  getTokens(): Promise<OuraTokenSet | null>;
  saveTokens(tokens: OuraTokenSet): Promise<void>;
}

export class OuraClient {
  private readonly oauthConfig: OuraOAuthConfig;
  private readonly tokenProvider: OuraTokenProvider;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private refreshInFlight: Promise<string> | null = null;

  constructor(
    oauthConfig: OuraOAuthConfig,
    tokenProvider: OuraTokenProvider,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    now: () => number = () => Date.now(),
  ) {
    this.oauthConfig = oauthConfig;
    this.tokenProvider = tokenProvider;
    this.fetchImpl = fetchImpl;
    this.now = now;
  }

  private async getValidAccessToken(): Promise<string> {
    const current = await this.tokenProvider.getTokens();
    if (!current) {
      throw new Error("Oura account is not connected. Re-authenticate via OAuth.");
    }
    if (current.expiresAt - this.now() > REFRESH_BUFFER_MS) {
      return current.accessToken;
    }
    if (!this.refreshInFlight) {
      this.refreshInFlight = refreshOuraToken(this.oauthConfig, current, this.fetchImpl, this.now())
        .then(async (refreshed) => {
          await this.tokenProvider.saveTokens(refreshed);
          return refreshed.accessToken;
        })
        .finally(() => {
          this.refreshInFlight = null;
        });
    }
    return this.refreshInFlight;
  }

  private async fetchCollection(
    endpoint: string,
    query: Record<string, string | undefined>,
  ): Promise<Record<string, unknown>[]> {
    const accessToken = await this.getValidAccessToken();
    const items: Record<string, unknown>[] = [];
    let nextToken: string | null | undefined = undefined;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(`${OURA_API_BASE}/${endpoint}`);
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value.length > 0) {
          url.searchParams.set(key, value);
        }
      }
      if (nextToken) {
        url.searchParams.set("next_token", nextToken);
      }

      const doFetch = this.fetchImpl;
      const response = await doFetch(url.toString(), {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`Oura API ${endpoint} failed with ${String(response.status)}: ${body}`);
      }
      const payload = (await response.json()) as OuraPaginatedResponse<Record<string, unknown>>;
      if (Array.isArray(payload.data)) {
        items.push(...payload.data);
      }
      if (!payload.next_token) {
        break;
      }
      nextToken = payload.next_token;
    }

    return items;
  }

  async getPersonalInfo(): Promise<OuraPersonalInfo> {
    const accessToken = await this.getValidAccessToken();
    return fetchOuraPersonalInfo(accessToken, this.fetchImpl);
  }

  getDailySleep(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_sleep", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getSleepDetails(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("sleep", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getDailyReadiness(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_readiness", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getDailyActivity(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_activity", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getDailyStress(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_stress", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getDailyResilience(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_resilience", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getDailySpo2(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("daily_spo2", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getHeartRate(params: DatetimeRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("heartrate", {
      start_datetime: params.startDatetime,
      end_datetime: params.endDatetime,
    });
  }

  getWorkouts(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("workout", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getSessions(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("session", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }

  getTags(params: DateRangeParams): Promise<Record<string, unknown>[]> {
    return this.fetchCollection("enhanced_tag", {
      start_date: params.startDate,
      end_date: params.endDate,
    });
  }
}
