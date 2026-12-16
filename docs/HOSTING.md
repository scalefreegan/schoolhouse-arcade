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
| `functions/api.func/` | one Node function, `web/server/vercel.ts` bundled by esbuild into `index.mjs`, Node 26 |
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
- Node.js version: 26.x, for the build (Project Settings → Build and Deployment; CI uses 26 too) and for the function (`RUNTIME` in `scripts/vercel-build.mjs`, `nodejs26.x`): one Node everywhere

## Environment

The function reads (Production only; a preview gets none of them and saves
nothing):

| Variable | What |
|---|---|
| `DATABASE_URL` | Supabase → Connect → Transaction pooler (port 6543), with the password, and `?sslmode=require&uselibpqcompat=true` added at the end (without an `sslmode` the connection is not encrypted; with this one it is, though Supabase's certificate is not checked). One connection per function instance; nothing leans on a session. Without it every database route answers 503 ("this copy of the arcade has no database") |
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

Spelling Hive's lists are said by the arcade's voice when a grown-up saves
one (`docs/DATA.md`, "Spelling lists are said when they are saved"). That
needs two more, for **Production** only, the key marked **Sensitive**:

| Variable | What |
|---|---|
| `AZURE_SPEECH_KEY` | a key of the Azure Speech resource the other games' clips were made with. A secret: only in Vercel, never in the repo, a bead or a chat |
| `AZURE_SPEECH_REGION` | that resource's region, as Azure writes it (`eastus`) |

Without them everything else works; saving a spelling list answers 503
("the arcade's voice is not set up") and nothing is saved.

The round clock's secret adds one more; its bead says which.

No boot check runs in the function: migrations reach production from CI
before the code that needs them (below).

## Deploys

`.github/workflows/ci.yml`:

- **Every pull request**: `npm test`, typecheck, lint, `speech:check` and
  `vercel:build` on Node 26. Vercel also makes its own preview deploy of the
  branch. A preview has no `DATABASE_URL` (set it for **Production only**),
  so it shows the app and saves nothing; guest play works there.
- **Every push to `main`**: the same checks, then the `deploy` job, one at a
  time (`concurrency: production-deploy`):
  1. `npm run db:migrate` against Supabase (`PROD_DATABASE_URL`). It applies
     only what is missing, in one transaction, and refuses a database that is
     ahead of the code. A failure stops here: nothing is deployed, and the
     site keeps the previous build.
  2. `vercel pull --environment=production`, `vercel build --prod` (runs
     `vercel.json`'s install and build commands with the production
     environment, so the `VITE_ARCADE_…` values are baked in), `vercel
     deploy --prebuilt --prod`. The CLI's version is fixed (`VERCEL_CLI` in
     `ci.yml`): it is handed the deploy token, so it is raised by hand.

Vercel's own deploy of `main` is turned off (`vercel.json`,
`git.deploymentEnabled.main: false`), so production never gets code ahead
of its migration. Previews of other branches stay on.

Because the previous build keeps running while the next one is migrated
and deployed, every migration is written **expand-then-contract**: add the
new column or table first (the old code ignores it), switch the code over
in a later deploy, drop the old one after that.

Before merging a pull request that adds a migration, rehearse it on a copy
of the family's data (`npm run db:check-migration`, `docs/DATA.md`).

### Repository secrets (GitHub → the repo → Settings → Secrets and variables → Actions → New repository secret)

| Secret | Where the value comes from |
|---|---|
| `PROD_DATABASE_URL` | Supabase → the project → **Connect** → **Session pooler** (port 5432, works from GitHub's IPv4 runners; the Direct connection is IPv6 only), with the database password filled in, and `?sslmode=require&uselibpqcompat=true` added at the end (encrypted, without checking Supabase's certificate chain, as libpq's `require` does) |
| `VERCEL_TOKEN` | Vercel → Account Settings → **Tokens** → Create, scoped to the `preferential-detachment` team, no expiry or a long one (note the date) |
| `VERCEL_ORG_ID` | Vercel → the team's Settings → General → **Team ID** (`team_…`) |
| `VERCEL_PROJECT_ID` | Vercel → `schoolhouse-arcade-web` → Settings → General → **Project ID** (`prj_…`) |

Until all four are set, the `deploy` job stops at its first step with the
names of the missing ones, and production stays as it is.

## Backups

`.github/workflows/backup.yml` dumps production every night, encrypts it,
keeps it 14 days and restores it into a throwaway database to prove it
reads (`docs/DATA.md`, "Backups of the hosted arcade"). It needs
`PROD_DATABASE_URL` (above) and one more secret:

| Secret | Where the value comes from |
|---|---|
| `BACKUP_PASSPHRASE` | Make one: `openssl rand -base64 32`. Put it in your password manager **as well**: it is the only key to the backups, and GitHub never shows a secret again |

If the repository is public, the encrypted backups can be downloaded by
anyone signed in to GitHub for their 14 days, so this passphrase is all
that keeps the children's names private: long, random, never pasted
anywhere else. Changing it does not protect copies already downloaded.

Without it the run fails at its first step and names it. First run, once
it is set and the workflow is on `main`: `gh workflow run backup.yml`,
then `gh run watch`. Check now and then that it still runs:
`npm run db:backup:status -- --hosted` (exits 1 when the newest good
backup is over two days old).

## When the screen says something went wrong

A server error (a 500) shows "something went wrong on the server … (ref
1a2b3c4d)". In Vercel: the project → Logs, and search for that reference.
The line is JSON: the method and path, and for each error in the chain its
name, the database's code (`23505`, or Node's `ENOTFOUND`), the table and
constraint, the statement with `$1` placeholders and where in the code it
was thrown. It never holds a request's body, a query string or a query's
values (`web/server/errlog.ts`), so a log can be pasted into an issue.
`ENOTFOUND` or `ECONNREFUSED` there means `DATABASE_URL` in Vercel is wrong
or the Supabase project is paused.

## Keeping it awake

Supabase pauses a Free project after about a week with no activity; a
paused arcade shows an error to everyone until a grown-up opens the
Supabase dashboard and presses Restore. `.github/workflows/keep-awake.yml`
writes the time into one row (`settings.keep_awake`, `npm run
db:keep-awake`) every Monday and Thursday through `PROD_DATABASE_URL`, so
there is a write at most four days old even when nobody plays. By hand:
`gh workflow run keep-awake.yml`. If it fails, GitHub emails; if GitHub
has turned the schedules off (60 days without a commit), the backup's
status check above says so, since both stop together. On a paid plan the
project never pauses and this does no harm.

All three workflows give each secret only to the steps that use it, and pin
every action to a commit (the tag in a comment): bump them by hand.

A nightly connection to the database may also keep Supabase's Free plan
from pausing the project for inactivity; that is not promised (Supabase
decides what counts as activity), so the plan choice (arc-vhp.2.9) still
stands.

## The wall

A hosted copy answers only to its own names (`hostAdmitted()` in
`web/server/api.ts`). Set, for **Production and Preview**:

| Variable | What |
|---|---|
| `ARCADE_PUBLIC_HOSTS` | `schoolhouse-arcade.app,www.schoolhouse-arcade.app`: the site's names, exactly (comma or space separated; no scheme, port or wildcard: anything else is dropped) |

The deployment's own Vercel names (`VERCEL_URL`, `VERCEL_BRANCH_URL`,
`VERCEL_PROJECT_PRODUCTION_URL`) are admitted as well; Vercel sets them, so
the `*.vercel.app` address of any deploy works without being listed. Any
other Host, including localhost and the home network, gets 403. With
sign-in on, every route also needs a grown-up's session (401
`signed_out`).

Limits kept in the database, so every instance sees them: five wrong PINs
in a row lock an arcade's PIN for a minute (`pin_guards`), and a player can
start 30 rounds a minute (`rate_windows`; more gets 429 `slow_down`). Tries
sent all at once are judged one at a time, with the arcade's row held, and a
spoken clip is counted before it is asked for, so a burst gets past neither.

A lost device: Grown-ups, Family, **Sign out everywhere** ends that
grown-up's sessions on every device. The server checks a session's token, not
Supabase, so a token already handed out works until it runs out (an hour at
most).

Every response carries the headers in `securityHeaders()`
(`scripts/vercel-build.mjs`): the CSP lets in only this site, Google's
sign-in (`https://accounts.google.com/gsi/`) and the Supabase project named
by `VITE_ARCADE_SUPABASE_URL` at build time. Inline styles are allowed,
because Google's button sets them; inline scripts are not.

## Not yet

The Supabase database has no tables until CI migrates it (arc-vhp.10).
