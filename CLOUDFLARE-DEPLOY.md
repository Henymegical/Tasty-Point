# Deploying МЗС on Cloudflare Workers

This repository is prepared for Cloudflare Workers with Static Assets.

## Worker settings

Connect the GitHub repository `Henymegical/Tasty-Point` to a new Worker named `mzs-map`, using `main` as its production branch. The Worker name must match `wrangler.jsonc`.

In **Workers & Pages → mzs-map → Settings → Builds**, use:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Root directory: leave empty (the repository root)

Use Node.js 22 for the build environment.

## Build environment variables

Add these two variables to the production build environment:

- `SUPABASE_URL`: the existing Supabase project URL.
- `SUPABASE_PUBLISHABLE_KEY`: the existing Supabase publishable key.

These are the public browser credentials already used by the Vite build. Do not add a Supabase service-role/secret key to build variables.

The Worker runtime variables `API_ORIGIN` and `VAPID_PUBLIC_KEY` are set in `wrangler.jsonc`. The Worker serves `/api/push/public-key` directly from its public VAPID setting, without an extra trip through Vercel; the remaining same-origin `/api/*` routes are proxied to the existing Vercel production API. Proxy responses include `X-MZS-API-Proxy: cloudflare-worker` for route diagnostics. The private VAPID key and Supabase service-role credentials remain exclusively on Vercel.

## First launch checklist

1. Authorize the Cloudflare GitHub App for this repository and create the Worker.
2. Add the two build variables above and run the first production build.
3. Open the generated `workers.dev` URL and verify sign-in, map loading, address search, place search, chat and push subscription.
4. Add the new `workers.dev` origin to Supabase Auth's allowed redirect URLs and Site URL as appropriate for the app's auth flow.
5. Keep the existing Vercel project and production alias online until the Cloudflare URL has passed those checks.

The app's Supabase database and Storage are not migrated or modified by this deployment change.
