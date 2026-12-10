# healthmcp

[English](README.md) | [日本語](README.ja.md)

A self-hosted remote [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for the **Oura Ring API v2**. Query your sleep, readiness, activity, heart rate, stress, resilience, SpO2, workouts, guided sessions, and tags directly from Claude (web, mobile, desktop, Claude Code) or any MCP client that supports Streamable HTTP and OAuth 2.1.

Oura OAuth 2.0 is built directly into the MCP OAuth 2.1 authorization flow, so you can lock your personal deployment down to your own Oura account without an external Zero Trust gateway. Ready-to-deploy templates are included for both **Cloudflare Workers** and **Vercel**.

## Features

- **Remote Streamable HTTP MCP**: Works on Claude.ai (web & mobile), Claude Desktop, Claude Code, and other MCP clients.
- **Built-in OAuth 2.1 + PKCE + Dynamic Client Registration**: Zero extra auth proxy required.
- **Owner-only access control**: Restricts access to a single Oura account via `ALLOWED_OURA_EMAIL` or `ALLOWED_OURA_USER_ID`.
- **Automatic Oura token refresh**: Automatically refreshes expired Oura access tokens with in-flight deduplication.
- **Multi-platform templates**: Shared core in `packages/core`, thin deployable adapters in `apps/cloudflare` (Cloudflare Workers + KV) and `apps/vercel` (Vercel Functions + Upstash Redis).

## Repository Structure

```text
.
├── apps/
│   ├── cloudflare/   Cloudflare Workers + KV template
│   └── vercel/       Vercel Functions + Upstash Redis template
└── packages/
    ├── core/         Oura API v2 client, OAuth 2.1 server, and MCP tools
    └── tsconfig/     Shared TypeScript configuration
```

## Available MCP Tools

All tools are read-only.

| Tool                   | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `get_health_summary`   | Combined summary of daily sleep, readiness, activity, stress, and resilience (defaults to the last 7 days) |
| `get_personal_info`    | User profile (age, weight, height, biological sex, email)                                                  |
| `get_daily_sleep`      | Daily sleep scores and contributors                                                                        |
| `get_sleep_details`    | Detailed sleep sessions (stages, bedtime, HRV, heart rate, breathing rate)                                 |
| `get_daily_readiness`  | Daily readiness scores, temperature deviation, and recovery contributors                                   |
| `get_daily_activity`   | Daily activity scores, steps, calories, and movement metrics                                               |
| `get_daily_stress`     | Daily daytime stress and recovery minutes                                                                  |
| `get_daily_resilience` | Daily resilience levels and contributors                                                                   |
| `get_daily_spo2`       | Daily blood oxygen saturation (SpO2) averages                                                              |
| `get_heart_rate`       | Time-series heart rate measurements within an ISO 8601 datetime range                                      |
| `get_workouts`         | Recorded workout sessions                                                                                  |
| `get_sessions`         | Meditation, breathing, and rest sessions                                                                   |
| `get_tags`             | User-added enhanced tags and annotations                                                                   |

## 1. Register an Oura Developer Application

1. Open the [Oura Developer Portal](https://cloud.ouraring.com/oauth/applications) and create a new OAuth application.
2. Add your deployment's callback URL to **Redirect URIs**:
   - Production: `https://<your-domain>/oauth/callback`
   - Local development (optional): `http://localhost:8787/oauth/callback`
3. Enable all scopes you plan to read (mark **Email** and **Personal** as Required so owner verification always succeeds).
4. Save the generated **Client ID** and **Client Secret**.

## 2. Deploy to Cloudflare Workers

1. Install dependencies:

   ```sh
   pnpm install
   ```

2. Create a KV Namespace for OAuth state and tokens:

   ```sh
   pnpm --filter @philtz/cloudflare exec wrangler kv namespace create OAUTH_KV
   ```

3. Set the returned `id` in `apps/cloudflare/wrangler.jsonc` under `kv_namespaces`.
4. Configure Worker secrets:

   ```sh
   pnpm --filter @philtz/cloudflare exec wrangler secret put OURA_CLIENT_ID
   pnpm --filter @philtz/cloudflare exec wrangler secret put OURA_CLIENT_SECRET
   pnpm --filter @philtz/cloudflare exec wrangler secret put ALLOWED_OURA_EMAIL
   ```

   You can use `ALLOWED_OURA_USER_ID` instead of (or in addition to) `ALLOWED_OURA_EMAIL`. Set `BASE_URL` if you serve the Worker behind a custom domain or proxy.

5. Deploy:

   ```sh
   pnpm --filter @philtz/cloudflare run deploy
   ```

### Local Development

Copy `apps/cloudflare/.dev.vars.example` to `apps/cloudflare/.dev.vars`, fill in your values, and run:

```sh
pnpm --filter @philtz/cloudflare run dev
```

## 3. Deploy to Vercel

The Vercel template stores OAuth state and tokens using the Upstash Redis REST API.

1. Import this repository in Vercel and set the **Root Directory** to `apps/vercel`.
2. Add Upstash Redis from the Vercel Marketplace (or provide your own `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`).
3. Configure Environment Variables (see `apps/vercel/env.example`):
   - `OURA_CLIENT_ID`
   - `OURA_CLIENT_SECRET`
   - `ALLOWED_OURA_EMAIL` (or `ALLOWED_OURA_USER_ID`)
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
4. After deploying, add `https://<your-vercel-domain>/oauth/callback` to your Oura application's Redirect URIs.

## 4. Connect from Claude or Any MCP Client

Add the following URL as a custom connector (keep OAuth + Dynamic Client Registration enabled):

```text
https://<your-domain>/mcp
```

When connecting, the MCP client automatically runs OAuth 2.1 discovery and redirects you to Oura's login screen. Only the account matching `ALLOWED_OURA_EMAIL` / `ALLOWED_OURA_USER_ID` is granted access.

## Development & Verification

```sh
vp install
pnpm test
vp run verify
```

## License

[MIT](LICENSE) © Arata Ouchi
