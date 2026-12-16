# Laconic downloads

A small site where people download the desktop installers, and the API the build uses to publish them.
One Node process serves the page, the list API and the downloads. GitHub Actions uploads each build
here instead of keeping it in GitHub artifact storage.

```
downloads/
  src/      the page (Vite, React, TypeScript)
  server/   the API: upload, list, download
  test/     API tests (node --test)
  deploy/   deploy scripts for Windows and Linux
```

## How it works

| Request | What it does |
| --- | --- |
| `PUT /api/builds/<run number>/<file>` | Upload one installer. Needs `Authorization: Bearer <token>`. Optional `X-Commit` and `X-Version` headers. |
| `GET /api/builds` | The builds, newest first, with files, sizes and SHA-256. |
| `GET /api/builds/<run number>/<file>` | Download an installer (resumable). |
| `GET /api/health` | `{"ok": true}` |

Builds are keyed by the GitHub run number, because the app version stays the same across many commits.
Only the newest `KEEP_BUILDS` builds are kept. Only `.exe .dmg .zip .AppImage .deb` files are accepted,
with plain names. Anyone with the link can download; only the token can upload.

## Set it up on the server

Needs Node.js 22 or later and PM2 (`npm install -g pm2`). It runs the same on Windows and Linux.

1. Pull the repository and make `downloads/.env` from `.env.example`. Make the token with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Set `DATA_DIR` to a folder with enough space (about 1 GB per kept build).

2. Start it.

   Linux:

   ```bash
   ./downloads/deploy/linux/deploy.sh
   pm2 startup   # once, so it starts after a reboot; run the command it prints
   ```

   Windows:

   ```powershell
   .\downloads\deploy\windows\deploy.bat
   ```

3. Put it behind your web server, inside the virtual host that already serves the main site, then reload.
   The page is then at `https://<your site>/downloads/`.

   Apache (needs `mod_proxy` and `mod_proxy_http`):

   ```apache
   RedirectMatch ^/downloads$ /downloads/
   ProxyPass        /downloads/ http://127.0.0.1:4520/
   ProxyPassReverse /downloads/ http://127.0.0.1:4520/
   # Installers are large. Allow a long upload and a big body.
   ProxyTimeout 900
   LimitRequestBody 0
   ```

   Nginx:

   ```nginx
   location = /downloads { return 301 /downloads/; }
   location /downloads/ {
       proxy_pass http://127.0.0.1:4520/;
       client_max_body_size 700m;
       proxy_request_buffering off;   # stream the upload instead of storing it twice
       proxy_read_timeout 900s;
       proxy_send_timeout 900s;
   }
   ```

   If a firewall is on (for example `ufw`), nothing new needs opening: the server listens on `127.0.0.1` only.

4. Tell GitHub where to upload. Run these yourself so the token never passes through a chat:

   ```powershell
   gh variable set DOWNLOADS_URL --body "https://<your site>/downloads"
   gh secret set DOWNLOADS_TOKEN
   ```

   `gh secret set` asks you to paste the token. Use the same value as `UPLOAD_TOKEN` in `.env`.

Set the variable and secret before the next push to `main`, or the build fails at the publish step.
Pull requests build but never publish.

## Develop

```powershell
cd downloads
corepack yarn install
$env:UPLOAD_TOKEN = "dev-token-dev-token-dev-token-dev-token"; node server/index.mjs   # API on 4520
corepack yarn dev                                                                       # page on 5173
corepack yarn test
```
