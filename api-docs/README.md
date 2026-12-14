# Laconic API docs

Astro site for the LCN API. The only documented call is `GET /api/v1/ping`, which returns `{"message":"Pong"}` when the request includes an LCN API key.

```bash
yarn
yarn dev
```

```bash
yarn build
pm2 startOrReload ecosystem.config.cjs
```

PM2 serves `dist` on port `4511` (`API_DOCS_PORT` overrides it). The documented API host is `https://jetpcathzmail.laconic.co.th`.
