# Laconic AI Workspace quotation

Plans for Laconic AI Workspace, an enterprise quotation with one custom line, and credit bought on its own.

Change the amounts in `src/plans.ts`.

```bash
yarn
yarn dev
```

The quotation file is separate from this page:

```bash
yarn quotation
```

That writes `Laconic-AI-Workspace-quotation.pdf` in this folder.

## Deploy on Windows

On the server, from a clone of the repository, after `git pull`:

```bat
pricing\deploy\windows\deploy.bat
```

It installs, builds, and starts or reloads the page with PM2 as `laconic-ai-pricing` on port 4512 (`PRICING_PORT` overrides it). `ecosystem.config.cjs` is the PM2 process file. Apache must proxy the public address to `http://127.0.0.1:4512/`.
