# Vacancy Truth Engine (PixelProTech)
## Deploy (Cloudflare Workers + D1)
1. `npx wrangler d1 create vte` and paste the id into wrangler.toml
2. `npx wrangler d1 execute vte --remote --file=schema.sql`
3. `npx wrangler secret put ADMIN_TOKEN` (long random value), then OPENCALL_API_KEY and GOVPOSTS_API_KEY
4. `npx wrangler deploy`
## Team admins
`ADMIN_TOKEN` is the owner sign-in. For the team, set one secret with `npx wrangler secret put ADMIN_TEAM`, as `name:token,name:token`. Make each token with `openssl rand -hex 32` (32 characters minimum). To remove someone, set the secret again without them. Saved evidence records who made it.
Keep GOVPOSTS_COMMERCIAL_PERMISSION "false" until you have written permission.
## GitHub Pages
Pages only serves the screens. Set SERVER in app.js to your Worker address and deploy worker.js, or the Pages site shows test data only.
## Working
PWA, verified and listed feeds, search, province filter, reports, admin evidence and counts, sync and link checks every 4 hours, expiry, GovPosts gate.
## Not built yet
Gemini extraction, matching and fraud detection; user accounts and alerts; duplicate review (a key is stored only); city, category, salary and other filters; pagination and ETags; source toggles, record editing and history viewer; roles (every admin has full access); privacy policy and data deletion.
## Unconfirmed
OpenCall documentation could not be read: the endpoint path and field names are assumptions. GovPosts field names are also assumed. Check one real response from each.
## Security limits
All admins have full access, only a global daily cap on reports, no backups or monitoring set up.
