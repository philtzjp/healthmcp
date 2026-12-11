import type { StateStore } from "@healthmcp/core";

interface UpstashResponse {
  result?: unknown;
  error?: string;
}

export class UpstashRedisStore implements StateStore {
  private readonly restUrl: string;
  private readonly restToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    restUrl: string,
    restToken: string,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {
    this.restUrl = restUrl.replace(/\/+$/, "");
    this.restToken = restToken;
    this.fetchImpl = fetchImpl;
  }

  private async runCommand(command: (string | number)[]): Promise<unknown> {
    const doFetch = this.fetchImpl;
    const response = await doFetch(this.restUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.restToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(command),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Upstash Redis request failed with ${String(response.status)}: ${body}`);
    }
    const payload = (await response.json()) as UpstashResponse;
    if (payload.error) {
      throw new Error(`Upstash Redis error: ${payload.error}`);
    }
    return payload.result;
  }

  async get(key: string): Promise<string | null> {
    const result = await this.runCommand(["GET", key]);
    return typeof result === "string" ? result : null;
  }

  async put(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds !== undefined) {
      await this.runCommand(["SET", key, value, "EX", Math.max(1, Math.ceil(ttlSeconds))]);
      return;
    }
    await this.runCommand(["SET", key, value]);
  }

  async delete(key: string): Promise<void> {
    await this.runCommand(["DEL", key]);
  }
}
