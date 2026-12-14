## 開発ルール

作業を始める前に、https://raw.githubusercontent.com/philtzjp/startingpoint/main/START.md を curl で取得して全文を読み、書かれている手順に従ってください。

`vp` コマンドがなければ、[Vite+](https://viteplus.dev/) を入れてください。

スキルは `vp install` のたびに入り直します。入れるスキルは `package.json` の `skills` に書きます。`vp install` をせずに入れ直すときは、リポジトリの直下で次を実行します。

```sh
vp run skills
```

## コメント

コードにコメントを書きません。`vite.config.ts` の `no-comments/disallowComments` が、lint の抑制や fallow の除外などの指示コメントを除いて止めます。

## デプロイ

本番へのデプロイは GitHub Actions の `deploy` ワークフローと Environment `cloudflare` だけで行い、`workflow_dispatch` による手動実行だけで動かします。push や定期実行では動かしません。手元からのデプロイと、リモートへのマイグレーションは行いません。方針は `deploy-safety` スキルに従います。

ロールバック不可能な作業のみ確認を行う。ビルドステップがデプロイを含む場合などに注意し、意図せぬ変更によるダウンタイムを発生させないように心がけつつ、コンテキスト的に、自律的な作業を求められている・包括的な許可を与えられていると判断できる場合は作業を継続する。

`apps/cloudflare` の `deploy:production` スクリプトは、先頭の `startingpoint-require-ci` が `GITHUB_ACTIONS=true` と `CLOUDFLARE_API_TOKEN` を確かめ、なければ止まります。pnpm 11 以降は `deploy` という名前のスクリプトを組み込みの `pnpm deploy` より先に実行するため、`deploy` という名前のスクリプトは追加しません。組み込みの `pnpm deploy` は `pnpm pm deploy` で呼びます。

`wrangler.jsonc` に `account_id` を書きません。アカウントは CI の `CLOUDFLARE_ACCOUNT_ID` で渡します。
