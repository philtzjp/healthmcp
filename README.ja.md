# healthmcp

[English](README.md) | [日本語](README.ja.md)

Oura Ring API v2 から睡眠、レディネス、活動量、心拍、ストレス、ワークアウトなどのデータを取得できる、個人向けセルフホスト型リモート MCP サーバーです。

Oura の OAuth 2.0 認証をそのまま MCP の OAuth 2.1 認可フローに組み込んでいるため、外部の認証ゲートウェイを追加しなくても、指定した自分の Oura アカウントだけにアクセスを限定できます。Cloudflare Workers と Vercel の両方のデプロイテンプレートを同梱しています。

## 特徴

- Streamable HTTP に対応し、Claude の Web 版、モバイル版、Desktop 版、Claude Code などから直接接続できます。
- OAuth 2.1 と PKCE、Dynamic Client Registration に対応しています。
- `ALLOWED_OURA_EMAIL` または `ALLOWED_OURA_USER_ID` で所有者アカウントを厳密に制限します。
- Oura のアクセストークンが期限切れになった場合、リフレッシュトークンを使って自動で更新します。
- 共通ロジックを `packages/core` に集約し、デプロイ先ごとの差分を `apps/cloudflare` と `apps/vercel` に分離しています。

## 構成

```text
.
├── apps/
│   ├── cloudflare/   Cloudflare Workers と KV を使うテンプレート
│   └── vercel/       Vercel Functions と Upstash Redis を使うテンプレート
└── packages/
    ├── core/         Oura API v2 クライアント、OAuth 2.1 サーバー、MCP ツール本体
    └── tsconfig/     共有 TypeScript 設定
```

## 提供する MCP ツール

すべてのツールは読み取り専用です。

| ツール名               | 内容                                                                           |
| ---------------------- | ------------------------------------------------------------------------------ |
| `get_health_summary`   | 指定期間の睡眠、レディネス、活動量、ストレス、レジリエンスをまとめて取得します |
| `get_personal_info`    | 年齢、身長、体重、メールアドレスなどのプロフィールを取得します                 |
| `get_daily_sleep`      | 日次の睡眠スコアと内訳を取得します                                             |
| `get_sleep_details`    | 睡眠ステージ、就寝時刻、HRV、心拍、呼吸数などの詳細を取得します                |
| `get_daily_readiness`  | 日次のレディネススコアと回復指標を取得します                                   |
| `get_daily_activity`   | 日次の活動量スコア、歩数、消費カロリーを取得します                             |
| `get_daily_stress`     | 日中のストレスと回復時間を取得します                                           |
| `get_daily_resilience` | 日次のレジリエンス指標を取得します                                             |
| `get_daily_spo2`       | 日次の血中酸素飽和度を取得します                                               |
| `get_heart_rate`       | 指定した日時の範囲の時系列心拍数を取得します                                   |
| `get_workouts`         | ワークアウト履歴を取得します                                                   |
| `get_sessions`         | 瞑想や呼吸セッションの履歴を取得します                                         |
| `get_tags`             | ユーザーが記録したタグを取得します                                             |

## 1. Oura Developer Console でアプリを登録する

1. [Oura Developer Portal](https://cloud.ouraring.com/oauth/applications) を開き、新しい OAuth アプリケーションを作成します。
2. Redirect URI にデプロイ先のコールバック URL を登録します。
   - 本番環境の例: `https://<あなたのドメイン>/oauth/callback`
   - ローカル開発用: `http://localhost:8787/oauth/callback`
3. 読み取りたいスコープを有効にします。所有者チェックのため、`Email` と `Personal` は Required にしておくことを推奨します。
4. 発行された `Client ID` と `Client Secret` を控えておきます。

## 2. Cloudflare Workers へデプロイする

1. 依存関係をインストールします。

   ```sh
   pnpm install
   ```

2. OAuth 状態とトークンを保存する KV Namespace を作成します。

   ```sh
   pnpm --filter @philtz/cloudflare exec wrangler kv namespace create OAUTH_KV
   ```

3. 出力された `id` を `apps/cloudflare/wrangler.jsonc` の `kv_namespaces` に設定します。
4. 必要なシークレットを Worker に登録します。

   ```sh
   pnpm --filter @philtz/cloudflare exec wrangler secret put OURA_CLIENT_ID
   pnpm --filter @philtz/cloudflare exec wrangler secret put OURA_CLIENT_SECRET
   pnpm --filter @philtz/cloudflare exec wrangler secret put ALLOWED_OURA_EMAIL
   ```

   メールアドレスの代わりに Oura のユーザー ID で制限する場合は、`ALLOWED_OURA_USER_ID` を設定します。独自ドメインを使う場合は必要に応じて `BASE_URL` も設定します。

5. デプロイします。

   ```sh
   pnpm --filter @philtz/cloudflare run deploy
   ```

### ローカルで動かす

`apps/cloudflare/.dev.vars.example` を `apps/cloudflare/.dev.vars` にコピーして値を埋め、次を実行します。

```sh
pnpm --filter @philtz/cloudflare run dev
```

## 3. Vercel へデプロイする

Vercel 版はトークンと OAuth 状態の保存に Upstash Redis の REST API を使います。

1. Vercel のプロジェクト設定で Root Directory を `apps/vercel` に指定します。
2. Marketplace から Upstash Redis を追加するか、既存の Upstash Redis の `UPSTASH_REDIS_REST_URL` と `UPSTASH_REDIS_REST_TOKEN` を用意します。
3. `apps/vercel/env.example` を参考に、Vercel の Environment Variables へ次を設定します。
   - `OURA_CLIENT_ID`
   - `OURA_CLIENT_SECRET`
   - `ALLOWED_OURA_EMAIL` または `ALLOWED_OURA_USER_ID`
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
4. デプロイ後、発行された URL の `/oauth/callback` を Oura Developer Console の Redirect URI に登録します。

## 4. Claude などの MCP クライアントから接続する

コネクター設定に次の URL を追加します。サインイン方法は OAuth、OAuth クライアントは自動登録のままで接続できます。

```text
https://<あなたのドメイン>/mcp
```

接続すると OAuth 2.1 の認可フローが自動で始まり、Oura のログイン画面へ遷移します。`ALLOWED_OURA_EMAIL` または `ALLOWED_OURA_USER_ID` に一致するアカウントで許可すると接続が完了します。

## 開発と検証

```sh
vp install
pnpm test
vp run verify
```

## ライセンス

[MIT](LICENSE) © Arata Ouchi
