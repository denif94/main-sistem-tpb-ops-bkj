# Worker Static Assets versus Cloudflare Pages — Architecture Decision (I-02)

**Status:** Recommended current architecture; hosted deployment not performed.

## Decision

Use the **single Cloudflare Worker with Static Assets** for the Phase 1 application:

- `app/src/index.js` serves `/api/*` and the Worker `scheduled()` handler.
- `app/public/` contains the vanilla ES-module SPA, served as static assets by the Worker assets binding when `env.ASSETS` is configured (`wrangler.jsonc`).
- Security headers for static assets are declared in `app/public/_headers`; API JSON responses set equivalent headers in `app/src/lib/response.js` plus `Cache-Control: no-store`.
- The SPA and API share one origin, which simplifies `SameSite=Strict` session cookies, Origin/Referer checks (L-01), CSP, and deployment configuration.

## Why not Cloudflare Pages now

- The application already has a Worker fetch handler, D1/R2 bindings, and a Cron Trigger. Splitting the SPA onto Pages adds a second deployment, separate domain/CORS/cookie configuration, and duplicated header/security configuration without an Rp0 benefit.
- Pages Functions or a separate API host would require cross-origin session cookies and CORS/CSRF coordination. That increases security configuration risk for no current requirement.
- The static SPA uses no Pages-only feature; it runs as static assets unchanged.

## Constraints

- Do not place secrets in `public/`; all business data is served by authenticated `/api/*` endpoints.
- Keep API responses non-cacheable; static assets may be cached by Cloudflare according to normal asset behavior.
- If a future requirement needs Pages-specific preview/deploy workflows, treat the move as a separate authorized architecture change and re-verify cookies, CSP, CORS, headers, and backups.
- The `_headers` file must be supported by the chosen asset hosting. Verify header delivery in an authorized staging deployment before production.
