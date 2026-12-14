<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/philtzjp/.github/main/images/philtz-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/philtzjp/.github/main/images/philtz-light.png">
  <img src="https://raw.githubusercontent.com/philtzjp/.github/main/images/philtz-outline.png" width="96" alt="Philtz">
</picture>

# healthmcp

A self-hosted remote MCP server for Oura Ring API v2 with OAuth 2.1, ready for Cloudflare Workers and Vercel.<br>
<sub>Oura Ring API v2 のデータを OAuth 2.1 経由で読み取れる、Cloudflare Workers と Vercel 対応のセルフホスト型リモート MCP サーバーです。</sub>

<p align="center"><a href="#en">Read more in English</a> · <a href="#ja">日本語で読む</a></p>

<a id="en"></a>

## English

<p align="center">
  <a href="https://github.com/philtzjp/healthmcp"><img src="https://img.shields.io/github/stars/philtzjp/healthmcp?style=social" alt="Star healthmcp on GitHub"></a><br>
  <sub>If healthmcp helps you, a star keeps us going.</sub>
</p>

> [!IMPORTANT]
> healthmcp is designed for personal self-hosting. It locks access to a single Oura account configured via `ALLOWED_OURA_EMAIL` or `ALLOWED_OURA_USER_ID`, and all 13 MCP tools are read-only.

### Quick start

1. Register an OAuth application in the [Oura Developer Portal](https://cloud.ouraring.com/oauth/applications). Add `https://<your-domain>/oauth/callback` as a Redirect URI, enable the scopes you want to read, and mark **Email** and **Personal** as Required.
2. Deploy the Cloudflare Workers template through GitHub Actions.

   - Create the KV namespace `OAUTH_KV` and put its `id` into `apps/cloudflare/wrangler.jsonc`.
   - In the GitHub Environment `cloudflare`, set the secrets `CLOUDFLARE_API_TOKEN`, `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET` and `ALLOWED_OURA_EMAIL`, and the variable `CLOUDFLARE_ACCOUNT_ID`.
   - Run the `deploy` workflow manually with `workflow_dispatch` from `main`. It has no push or scheduled trigger. The `deploy:production` script in `apps/cloudflare` starts with `startingpoint-require-ci`, which exits unless `GITHUB_ACTIONS=true` and `CLOUDFLARE_API_TOKEN` are set. It is not named `deploy` because pnpm 11 and later run a script named `deploy` instead of the built-in `pnpm deploy`; use `pnpm pm deploy` for the built-in.

3. Check that the Worker is running, then add `https://<your-domain>/mcp` as a custom connector in Claude (web, mobile, desktop, or Claude Code) with OAuth and Dynamic Client Registration enabled.

```sh
curl https://<your-domain>/health
```

> [!TIP]
> You can also run locally with `apps/cloudflare/.dev.vars` (copied from `.dev.vars.example`) and `pnpm --filter @healthmcp/cloudflare run dev`, using `http://localhost:8787/oauth/callback` as a Redirect URI.

Once connected, try asking:

- "How did my sleep and readiness trend over the past 7 days?"
- "Show my sleep stages, HRV, and average heart rate from last night."
- "Compare my daytime stress and workout sessions this week."

### Technology

<details>
<summary>Oura OAuth as the MCP identity provider</summary>
<br>

healthmcp implements an OAuth 2.1 Authorization Server with PKCE (`S256`) and Dynamic Client Registration (`POST /oauth/register`) directly inside the Worker. When an MCP client initiates authorization, healthmcp redirects to Oura's login screen, exchanges the code, fetches `/v2/usercollection/personal_info`, and verifies that the account matches `ALLOWED_OURA_EMAIL` or `ALLOWED_OURA_USER_ID`.

Any other Oura account is rejected with `access_denied`, so the endpoint stays private to the owner even on a public URL without an external Zero Trust gateway.

</details>

<details>
<summary>Automatic token refresh and storage abstraction</summary>
<br>

Oura access tokens are stored in a pluggable `StateStore` and refreshed automatically before expiration, with in-flight deduplication so concurrent tool calls (such as `get_health_summary`) trigger only a single refresh request.

- `apps/cloudflare` stores OAuth state and tokens in Cloudflare KV (`OAUTH_KV`).
- `apps/vercel` stores OAuth state and tokens via the Upstash Redis REST API with zero extra runtime dependencies.

</details>

<details>
<summary>Shared core across Cloudflare Workers and Vercel</summary>
<br>

The Oura API v2 client, OAuth 2.1 server, and Streamable HTTP MCP handler in `packages/core` rely only on Web Standard `Request`, `Response`, `fetch`, and Web Crypto APIs, so the same core runs identically on Cloudflare Workers and Vercel Functions.

</details>

### Specification

<details>
<summary>MCP tools</summary>
<br>

All 13 tools are read-only.

| Tool                   | Description                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `get_health_summary`   | Combined daily sleep, readiness, activity, stress, and resilience summary (defaults to the last 7 days) |
| `get_personal_info`    | User profile (age, weight, height, biological sex, email)                                               |
| `get_daily_sleep`      | Daily sleep scores and contributors                                                                     |
| `get_sleep_details`    | Detailed sleep sessions (stages, bedtime, HRV, heart rate, breathing rate)                              |
| `get_daily_readiness`  | Daily readiness scores, temperature deviation, and recovery contributors                                |
| `get_daily_activity`   | Daily activity scores, steps, calories, and movement metrics                                            |
| `get_daily_stress`     | Daily daytime stress and recovery minutes                                                               |
| `get_daily_resilience` | Daily resilience levels and contributors                                                                |
| `get_daily_spo2`       | Daily blood oxygen saturation (SpO2) averages                                                           |
| `get_heart_rate`       | Time-series heart rate measurements within an ISO 8601 datetime range                                   |
| `get_workouts`         | Recorded workout sessions                                                                               |
| `get_sessions`         | Meditation, breathing, and rest sessions                                                                |
| `get_tags`             | User-added enhanced tags and annotations                                                                |

</details>

<details>
<summary>Endpoints and environment variables</summary>
<br>

| Item                       | Value                                                                           |
| -------------------------- | ------------------------------------------------------------------------------- |
| MCP endpoint               | `https://<your-domain>/mcp` (Streamable HTTP)                                   |
| Health check               | `https://<your-domain>/health`                                                  |
| Oura Redirect URI          | `https://<your-domain>/oauth/callback`                                          |
| `OURA_CLIENT_ID`           | Oura OAuth application Client ID (required)                                     |
| `OURA_CLIENT_SECRET`       | Oura OAuth application Client Secret (required)                                 |
| `ALLOWED_OURA_EMAIL`       | Allowed owner email address (either this or `ALLOWED_OURA_USER_ID` is required) |
| `ALLOWED_OURA_USER_ID`     | Allowed owner Oura user ID                                                      |
| `BASE_URL`                 | Optional public base URL override                                               |
| `UPSTASH_REDIS_REST_URL`   | Upstash Redis REST URL (`apps/vercel` only)                                     |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST token (`apps/vercel` only)                                   |

</details>

<details>
<summary>Deploying to Vercel</summary>
<br>

1. Import this repository in Vercel and set the Root Directory to `apps/vercel`.
2. Add Upstash Redis from the Vercel Marketplace (or provide your own `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`).
3. Set the required environment variables shown in `apps/vercel/env.example`.
4. Add `https://<your-vercel-domain>/oauth/callback` to your Oura application's Redirect URIs.

</details>

<details>
<summary>Repository structure and license</summary>
<br>

```text
.
├── apps/
│   ├── cloudflare/   # Cloudflare Workers + KV template
│   └── vercel/       # Vercel Functions + Upstash Redis template
├── packages/
│   ├── core/         # Oura API v2 client, OAuth 2.1 server, and MCP tools
│   └── tsconfig/     # Shared TypeScript configuration
└── LICENSE           # MIT License © Arata Ouchi
```

Licensed under the [MIT License](LICENSE) © Arata Ouchi.

</details>

<a id="ja"></a>

## 日本語

<p align="center">
  <a href="https://github.com/philtzjp/healthmcp"><img src="https://img.shields.io/github/stars/philtzjp/healthmcp?style=social" alt="Star healthmcp on GitHub"></a><br>
  <sub>healthmcp が役に立ったら、スターを付けてもらえると励みになります。</sub>
</p>

> [!IMPORTANT]
> healthmcp は個人でのセルフホストを前提としています。`ALLOWED_OURA_EMAIL` または `ALLOWED_OURA_USER_ID` で指定した 1 つの Oura アカウントだけにアクセスを制限し、提供する 13 個の MCP ツールはすべて読み取り専用です。

### クイックスタート

1. [Oura Developer Portal](https://cloud.ouraring.com/oauth/applications) で新しい OAuth アプリケーションを登録します。Redirect URI に `https://<あなたのドメイン>/oauth/callback` を追加し、読み取りたいスコープを有効にします。所有者チェックのため、Email と Personal は Required に設定してください。
2. Cloudflare Workers 向けのテンプレートは GitHub Actions からデプロイします。Vercel 向けの手順は下の「仕様」にあります。

   - KV ネームスペース `OAUTH_KV` を作り、その `id` を `apps/cloudflare/wrangler.jsonc` に設定します。
   - GitHub の Environment `cloudflare` に、シークレット `CLOUDFLARE_API_TOKEN`、`OURA_CLIENT_ID`、`OURA_CLIENT_SECRET`、`ALLOWED_OURA_EMAIL` と、変数 `CLOUDFLARE_ACCOUNT_ID` を設定します。
   - `main` から `deploy` ワークフローを `workflow_dispatch` で手動実行します。push や定期実行では動きません。`apps/cloudflare` の `deploy:production` スクリプトは、先頭の `startingpoint-require-ci` が `GITHUB_ACTIONS=true` と `CLOUDFLARE_API_TOKEN` を確かめ、なければ止まります。pnpm 11 以降は `deploy` という名前のスクリプトを組み込みの `pnpm deploy` より先に実行するため、名前を `deploy` にしていません。組み込みの `pnpm deploy` は `pnpm pm deploy` で呼びます。

3. ヘルスチェックを確認したら、Claude の Web 版、モバイル版、Desktop 版、または Claude Code のカスタムコネクタに `https://<あなたのドメイン>/mcp` を追加します。サインイン方法は OAuth、OAuth クライアントは自動登録のままで接続できます。

```sh
curl https://<あなたのドメイン>/health
```

> [!TIP]
> ローカルで動かすときは、`apps/cloudflare/.dev.vars.example` を `apps/cloudflare/.dev.vars` にコピーして値を埋め、`pnpm --filter @healthmcp/cloudflare run dev` を実行します。Redirect URI には `http://localhost:8787/oauth/callback` を使います。

接続できたら、次のように聞いてみてください。

- 「直近 7 日間の睡眠スコアとレディネスの推移を教えて。」
- 「昨夜の睡眠ステージ、HRV、平均心拍数を詳しく見せて。」
- 「今週の日中ストレスとワークアウトの傾向をまとめて。」

### テクノロジー

<details>
<summary>Oura の OAuth を MCP の認証基盤として使います</summary>
<br>

healthmcp は、PKCE の `S256` と Dynamic Client Registration の `POST /oauth/register` に対応した OAuth 2.1 認可サーバーを Worker の中に備えています。MCP クライアントが接続すると Oura のログイン画面へ遷移し、コールバック時に `/v2/usercollection/personal_info` からユーザー情報を取得して、`ALLOWED_OURA_EMAIL` または `ALLOWED_OURA_USER_ID` との一致を確認します。

一致しない Oura アカウントは `access_denied` で拒否するため、外部の Zero Trust ゲートウェイを用意しなくても、公開 URL のまま所有者以外からのアクセスを防げます。

</details>

<details>
<summary>トークンの自動更新と保存先の分離</summary>
<br>

Oura のアクセストークンは抽象化された `StateStore` に保存され、期限切れの前にリフレッシュトークンで自動更新されます。`get_health_summary` のように複数の API を並列実行する際も、進行中の更新処理を 1 回にまとめるため、リフレッシュの競合が起きません。

- `apps/cloudflare` は Cloudflare KV の `OAUTH_KV` に OAuth 状態とトークンを保存します。
- `apps/vercel` は Upstash Redis の REST API を使い、追加のランタイム依存なしで保存します。

</details>

<details>
<summary>Cloudflare Workers と Vercel で同じコアを動かします</summary>
<br>

`packages/core` の Oura API v2 クライアント、OAuth 2.1 サーバー、Streamable HTTP 対応の MCP ハンドラは、Web 標準の `Request`、`Response`、`fetch`、Web Crypto API だけで構成しています。そのため Cloudflare Workers と Vercel Functions のどちらでも同じ実装をそのまま動かせます。

</details>

### 仕様

<details>
<summary>MCP ツール</summary>
<br>

13 個のツールはすべて読み取り専用です。

| ツール                 | 役割                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `get_health_summary`   | 指定期間の睡眠、レディネス、活動量、ストレス、レジリエンスをまとめて取得します。期間を省くと直近 7 日間を返します |
| `get_personal_info`    | 年齢、体重、身長、性別、メールアドレスなどのプロフィールを取得します                                              |
| `get_daily_sleep`      | 日次の睡眠スコアと内訳を取得します                                                                                |
| `get_sleep_details`    | 睡眠ステージ、就寝時刻、HRV、平均心拍数、呼吸数などの詳細を取得します                                             |
| `get_daily_readiness`  | 日次のレディネススコア、体温変化、回復指標を取得します                                                            |
| `get_daily_activity`   | 日次の活動量スコア、歩数、消費カロリーを取得します                                                                |
| `get_daily_stress`     | 日中のストレスと回復時間を取得します                                                                              |
| `get_daily_resilience` | 日次のレジリエンス指標を取得します                                                                                |
| `get_daily_spo2`       | 日次の血中酸素飽和度の平均を取得します                                                                            |
| `get_heart_rate`       | ISO 8601 形式の日時範囲で時系列の心拍数を取得します                                                               |
| `get_workouts`         | 記録されたワークアウト履歴を取得します                                                                            |
| `get_sessions`         | 瞑想、呼吸、休息セッションの履歴を取得します                                                                      |
| `get_tags`             | ユーザーが記録したタグとメモを取得します                                                                          |

</details>

<details>
<summary>エンドポイントと環境変数</summary>
<br>

| 項目                       | 値                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------- |
| MCP エンドポイント         | `https://<あなたのドメイン>/mcp`。Streamable HTTP で接続します                     |
| ヘルスチェック             | `https://<あなたのドメイン>/health`                                                |
| Oura Redirect URI          | `https://<あなたのドメイン>/oauth/callback`                                        |
| `OURA_CLIENT_ID`           | Oura OAuth アプリの Client ID。必須です                                            |
| `OURA_CLIENT_SECRET`       | Oura OAuth アプリの Client Secret。必須です                                        |
| `ALLOWED_OURA_EMAIL`       | 許可する所有者のメールアドレス。これか `ALLOWED_OURA_USER_ID` のどちらかが必須です |
| `ALLOWED_OURA_USER_ID`     | 許可する所有者の Oura ユーザー ID                                                  |
| `BASE_URL`                 | 公開ベース URL を明示したい場合に使います                                          |
| `UPSTASH_REDIS_REST_URL`   | Upstash Redis の REST URL。`apps/vercel` で必須です                                |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis の REST トークン。`apps/vercel` で必須です                           |

</details>

<details>
<summary>Vercel へデプロイする</summary>
<br>

1. Vercel でこのリポジトリを取り込み、Root Directory に `apps/vercel` を指定します。
2. Vercel Marketplace から Upstash Redis を追加するか、既存の `UPSTASH_REDIS_REST_URL` と `UPSTASH_REDIS_REST_TOKEN` を用意します。
3. `apps/vercel/env.example` に沿って Environment Variables を設定します。
4. デプロイ後に `https://<あなたの Vercel ドメイン>/oauth/callback` を Oura アプリの Redirect URIs に追加します。

</details>

<details>
<summary>リポジトリ構成とライセンス</summary>
<br>

```text
.
├── apps/
│   ├── cloudflare/   # Cloudflare Workers と KV を使うテンプレート
│   └── vercel/       # Vercel Functions と Upstash Redis を使うテンプレート
├── packages/
│   ├── core/         # Oura API v2 クライアント、OAuth 2.1 サーバー、MCP ツール本体
│   └── tsconfig/     # 共有 TypeScript 設定
└── LICENSE           # MIT License © Arata Ouchi
```

[MIT License](LICENSE) © Arata Ouchi で公開しています。

</details>
