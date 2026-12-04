# Hosting on Vercel

How the hosted arcade is built and served (`docs/PRD.md`, "v2: the hosted
arcade"). The Mac's dev server is unchanged: `npm run dev`.

## What ships

`npm run vercel:build` (`scripts/vercel-build.mjs`) builds the app and
writes Vercel's Build Output API (v3) into `.vercel/output/` (gitignored),
which Vercel deploys as it is:

| Path | What |
|---|---|
| `static/` | the built app (`web/dist`): `index.html`, `assets/` (hashed, cached a year), `speech/` (cached a day) |
| `functions/api.func/` | one Node function, `web/server/vercel.ts` bundled by esbuild into `index.mjs`, Node 22 |
| `config.json` | the routes: every `/api` path to the function before any file; then files; then any other path gets `index.html` |

The function serves the same `apiDispatch()` (`web/server/api.ts`) as the
dev server: each route behind `wrap()`, mounted as connect mounts it, and
the 404 envelope for anything else under `/api`.

Why bundled, not Vercel's own Node builder: that builder compiles
TypeScript a file at a time and leaves import specifiers as written, and
this code imports with explicit `.ts` extensions and from `scripts/db/`,
outside `web/`. One bundled file has nothing left to resolve. Vercel's
request helpers are off for the function (`shouldAddHelpers: false`), so
`readJsonBody()` reads the raw body as it does in dev.

## Project settings (when importing the repo)

`vercel.json` sets these, so the defaults on import are right:

- Root directory: the repository root (not `web/`)
- Framework preset: Other (`"framework": null`)
- Install command: `npm ci && npm --prefix web ci`
- Build command: `npm run vercel:build`
- Output directory: none (the build writes `.vercel/output`)
- Node.js version: 22.x (Project Settings → Build and Deployment)

## Environment

The function reads (Production only; a preview gets none of them and saves
nothing):

| Variable | What |
|---|---|
| `DATABASE_URL` | Supabase → Connect → Transaction pooler (port 6543), with the password. One connection per function instance; nothing leans on a session. Without it every database route answers 503 ("this copy of the arcade has no database") |
| `VERCEL` | set by Vercel; selects the hosted pool (`poolConfig()` in `web/server/db.ts`) |

Grown-up sign-in (arc-vhp.5) needs three more, set for **Production and
Build**: the build bakes them into the page (Vite), and the function reads
the URL to verify sessions. All three are public; none is a secret.

| Variable | What |
|---|---|
| `VITE_ARCADE_SUPABASE_URL` | `https://ebplefhspcjqiistvqax.supabase.co`. The function verifies each request's `Authorization: Bearer` token against `<url>/auth/v1/.well-known/jwks.json` (issuer `<url>/auth/v1`, audience `authenticated`). Hosted without it, every route answers 503: a deploy never falls back to the Mac's one arcade |
| `VITE_ARCADE_SUPABASE_KEY` | Supabase → Project Settings → API Keys → the publishable key (`sb_publishable_…`) |
| `VITE_ARCADE_GOOGLE_CLIENT_ID` | the Google Web client id (`1083058938329-0tn9h8pj8322gfkgo0govi76dosajm1g.apps.googleusercontent.com`). Its Authorized JavaScript origins must list the site's origin; unset, the page offers only the emailed code |

Named for this arcade on purpose: a `SUPABASE_URL` another project left in a
shell never turns sign-in on. Locally they go in the checkout's `.env.local`
(see `.env.example`); unset, the Mac at home is one arcade with no accounts.

In Supabase → Authentication: Google enabled with the same client id;
Site URL and Redirect URLs list the site's origin (the emailed link comes
back to `/?code=…`); the email template shows `{{ .Token }}` as well as the
link, so a tablet whose Mail opens another browser can type the code.

The round clock's secret adds one more; its bead says which.

No boot check runs in the function: migrations reach production from CI
before the code that needs them (arc-vhp.10).

## Not yet

Until the public wall lands (arc-vhp.6), `wrap()` still admits only this
Mac's names and the home network, so a deployed copy answers 403 to every
API request. Its pages load; nothing saves.
