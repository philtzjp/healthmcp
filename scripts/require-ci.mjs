const missing = [];

if (process.env.GITHUB_ACTIONS !== "true") {
  missing.push("GITHUB_ACTIONS=true");
}

if (!process.env.CLOUDFLARE_API_TOKEN) {
  missing.push("CLOUDFLARE_API_TOKEN");
}

if (missing.length > 0) {
  console.error(
    `本番デプロイは GitHub Actions の Environment cloudflare からだけ実行できます。足りないもの: ${missing.join(", ")}`,
  );
  process.exit(1);
}
