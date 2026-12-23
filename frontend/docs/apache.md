# Serving the Frontend with Apache (Native Windows)

In production, **Laconic AI Workspace** runs without a Node.js server. Build static assets with `yarn build` (output in `frontend/dist/`) and serve them from the existing Apache HTTP Server while reverse-proxying `/api/v1/` (HTTP and WebSockets) to the FastAPI backend on `127.0.0.1:8000`.

## Required Apache Modules

Ensure the following modules are enabled in `httpd.conf`:

```apache
LoadModule rewrite_module       modules/mod_rewrite.so
LoadModule headers_module       modules/mod_headers.so
LoadModule expires_module       modules/mod_expires.so
LoadModule proxy_module         modules/mod_proxy.so
LoadModule proxy_http_module    modules/mod_proxy_http.so
LoadModule proxy_wstunnel_module modules/mod_proxy_wstunnel.so
```

## Production Build (`trusted_header` Mode)

Build with `VITE_AUTH_MODE=trusted_header` so the UI relies on Apache SSO and never shows the dev login screen:

```powershell
cd frontend
$env:VITE_AUTH_MODE = "trusted_header"
yarn install --immutable
yarn build
```

Deploy the contents of `frontend\dist\` to Apache's `DocumentRoot` (for example `C:/Apache24/htdocs/laconic`).

## VirtualHost Configuration Example

```apache
<VirtualHost *:443>
    ServerName laconic.company.internal

    SSLEngine on
    SSLCertificateFile    "C:/Apache24/conf/ssl/server.crt"
    SSLCertificateKeyFile "C:/Apache24/conf/ssl/server.key"

    DocumentRoot "C:/Apache24/htdocs/laconic"

    # ---- Security Headers ----
    Header always set X-Content-Type-Options "nosniff"
    Header always set X-Frame-Options "DENY"
    Header always set Referrer-Policy "strict-origin-when-cross-origin"
    Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-src https: http:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

    # ---- Static Assets & SPA Fallback ----
    <Directory "C:/Apache24/htdocs/laconic">
        Options -Indexes +FollowSymLinks
        AllowOverride None
        Require all granted

        # SPA fallback: route non-API, non-file paths to index.html
        RewriteEngine On
        RewriteBase /
        RewriteCond %{REQUEST_URI} !^/api/
        RewriteCond %{REQUEST_FILENAME} !-f
        RewriteCond %{REQUEST_FILENAME} !-d
        RewriteRule ^ /index.html [L]
    </Directory>

    # Cache hashed Vite assets aggressively; never cache index.html
    <LocationMatch "^/assets/.*\.(js|css|woff2?|svg|png|wasm)$">
        Header set Cache-Control "public, max-age=31536000, immutable"
    </LocationMatch>

    <Files "index.html">
        Header set Cache-Control "no-cache, no-store, must-revalidate"
    </Files>

    # ---- Backend Reverse Proxy (HTTP + WebSockets) ----
    # Never trust a client-supplied identity header
    RequestHeader unset X-Remote-User early
    RequestHeader unset X-Remote-Email early

    # Example corporate SSO authentication block (configure for your IdP/Kerberos/OIDC module):
    # <Location "/">
    #     AuthType ...
    #     Require valid-user
    #     RequestHeader set X-Remote-User "%{REMOTE_USER}s"
    # </Location>

    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"
    ProxyTimeout 900

    # WebSocket endpoints MUST precede the general /api/v1/ ProxyPass rule
    ProxyPass        "/api/v1/agent/"    "ws://127.0.0.1:8000/api/v1/agent/"
    ProxyPass        "/api/v1/terminal/" "ws://127.0.0.1:8000/api/v1/terminal/"

    # Streaming LLM proxy for local ("On this computer") Claude Code desktop sessions.
    # Must disable response buffering so SSE chunks stream live without stalling.
    <Location "/api/v1/llm/">
        SetEnv proxy-sendchunked 1
        SetEnv no-gzip 1
        Header always set X-Accel-Buffering "no"
        Header always set Cache-Control "no-cache, no-store, must-revalidate"
    </Location>
    ProxyPass        "/api/v1/llm/"      "http://127.0.0.1:8000/api/v1/llm/" flushpackets=on connectiontimeout=30 timeout=900
    ProxyPassReverse "/api/v1/llm/"      "http://127.0.0.1:8000/api/v1/llm/"

    ProxyPass        "/api/v1/"          "http://127.0.0.1:8000/api/v1/"
    ProxyPassReverse "/api/v1/"          "http://127.0.0.1:8000/api/v1/"
</VirtualHost>
```

## Notes

1. **Same-Origin URLs**: All frontend REST (`/api/v1/...`) and WebSocket (`ws(s)://<host>/api/v1/...`) requests are relative to the current origin, so no CORS configuration is needed behind Apache.
2. **Backend `TRUSTED_PROXY_IPS`**: Ensure `.env` on the backend sets `AUTH_MODE=trusted_header` and `TRUSTED_PROXY_IPS=["127.0.0.1"]` (or the Apache host IP).
3. **LLM Proxy Auth Behind SSO**: `/api/v1/llm/` authenticates requests from the Laconic Desktop local agent using short-lived opaque device tokens (`Authorization: Bearer lac_dev_...` / `x-api-key`) validated by FastAPI. If Apache enforces interactive SSO on `/`, exclude `/api/v1/llm/` from interactive login redirects so the desktop agent does not receive HTML redirect pages instead of SSE streams.
4. **Alias Deployment**: If serving under a subpath (e.g. `/laconic/`) instead of `DocumentRoot`, build with `vite build --base=/laconic/` and adjust `RewriteBase` and `ProxyPass` paths accordingly.
