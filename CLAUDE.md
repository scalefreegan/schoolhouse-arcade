# Schoolhouse Arcade — agent instructions

A retro coin-op arcade of small learning games for a first-grader, hosted
at `https://schoolhouse-arcade.app` (Vercel, with Supabase's Postgres and
sign-in). A grown-up signs in and makes an arcade (a family or a group); a
player is a name and a pixel character, never an account. Playing earns
tickets and badges that a grown-up trades for real prizes. The Mac that
first served it at home was retired on 2026-12-04: its server, Dock app and
daily backup are off, and its database is left untouched as a safety copy.
`npm run dev` (port 38900, a local Postgres 17) is for development only.
Read `docs/PRD.md` first (what was decided, and the rules of each game),
`docs/DATA.md` (what is stored where), `docs/HOSTING.md` (how it is served)
and `docs/ART.md` (how the sprites are written) before touching a game, the
schema or the artwork.

## Layout
```
web/shared/games.ts      the cabinets on the floor (id, title, group, status), the floor's groups (Math, Reading), the support address
web/shared/avatars.ts    the characters a player can be, their colours, the old ids, and what a legal name is
web/shared/roster.ts     a group added at once: MAX_PLAYERS (40 an arcade), names from a typed list (rosterFrom()), a look for each (looksFor())
web/shared/wire.ts       request and reply types shared by server and client
web/shared/arcades.ts    what an arcade may be (kinds, a legal name, how many a grown-up owns), the X-Arcade-Id header
web/shared/play.ts       what every game shares: a play, an answer (a number or text), GameRules, Settled, openLevels()
web/shared/deal.ts       what every game's dealing shares: a seeded Rng, FactStat, a draw weighted by misses
web/shared/roundid.ts    newRoundId(): the id a round keeps through every try at saving it
web/shared/guest.ts      guest play: the wall (refuseIfGuest(), before every request) and a round scored in the browser (guestReply())
web/shared/within.ts     within(): a limit on a wait (getting a round ready, starting it, saving it)
web/shared/rules.ts      each live game's rules, by game id (the server scores with these)
web/shared/legal.ts      the privacy page and the terms, as data; /privacy and /terms as plain addresses
web/shared/tickets.ts    what a play pays: the arcade's bonuses, a line of the game's own (a spelling list filled), the reasons on a ledger row
web/shared/badges.ts     every badge and the pure test for whether it is earned
web/shared/prizes.ts     what a prize may be (pictures, limits), what a PIN is
web/shared/comet/facts.ts    Comet Cards: a fact ("7+5"), the five levels and what each holds
web/shared/comet/rules.ts    modes, scoring, stars, tailOf() (the sky), and settle(): a play scored from its answers
web/shared/comet/deck.ts     which card comes next (weighted by the player's misses), Easy's four choices
web/shared/comet/session.ts  a round as events: countdown, deal, key, clock, pause (the screen's reducer); PACE
web/shared/soundmachine/words.ts    Sound Machine: the sounds, the tiles, every word and its level, the clip names
web/shared/soundmachine/rules.ts    its three games (build, read, gems: Split it), scoring, stars, gemsOf(), and settle()
web/shared/soundmachine/pick.ts     a round's eight words, Build's tray of tiles, Read's pictures
web/shared/soundmachine/session.ts  a round as events: next, place, take, cut, go, pick, pause (the screen's reducer)
web/shared/rhymetime/words.ts   Rhyme Time: every word (Sound Machine's and its own), rhyme families, doubtful rhymes, lookalikes, levels, clip urls
web/shared/rhymetime/rules.ts   its two games (find, odd), a question as text, rightOf(), faultOf() (a fair question), danceOf() (the stage), and settle()
web/shared/rhymetime/pick.ts    a round's plan (eight words and their rhymes) and each question's pictures
web/shared/rhymetime/session.ts a round as events: next, choose, go, pause (the screen's reducer); PACE, REVEAL_WAIT_MS
web/shared/sightwords/words.ts  Sight Word Sprint: every word and its level, what looks alike (alike(), nothingAlike()), clip urls
web/shared/sightwords/rules.ts  its one game (hear), an answer as text, faultOf() (a fair question), speedOf() (the runner), and settle()
web/shared/sightwords/pick.ts   a round's eight words and each question's four
web/shared/sightwords/session.ts a round as events: next, pick, pause (the screen's reducer); PACE, REVEAL_WAIT_MS
web/shared/wordfamilies/words.ts  Word Families: the endings (families), every word and its level, the tiles a tray may hold (onsetsFor(), near(), BLOCKED), clip urls
web/shared/wordfamilies/rules.ts  its one game (build), an answer as text, faultOf() (a fair tray), and settle()
web/shared/wordfamilies/pick.ts   a round's two families and eight words, and each word's tray
web/shared/wordfamilies/session.ts a round as events: next, pick, pause (the screen's reducer); PACE, REVEAL_WAIT_MS
web/shared/spellinghive/letters.ts  Spelling Hive's letters: each one's clips (its name and its usual sound, said as it is put in a word), pairs that make one sound (soundsOf())
web/shared/spellinghive/list.ts  Spelling Hive: what a spelling list may be (cleanList(), wordsFrom()), its name (cleanListName(), defaultListName()), a word's kind (core or trick), what is said for a word, the ladder's rungs
web/shared/spellinghive/rules.ts  its four games (practice, test, write, review), an answer as text (the rung and the letters made), climb() (the ladder), the sample list, and settle(): a play judged against a list handed in
web/shared/spellinghive/pick.ts   a round's words (Practice: up to eight, those still climbing first; the Test: all; Write it: up to eight, full cells without wax first; Review: as Practice, of the words from before) and what each rung shows (askFor(): letters shown, tiles)
web/shared/spellinghive/session.ts a round as events: next, place, take, key, back, hide, ink, seal, go, pause (the screen's reducer); PACE, REVEAL_WAIT_MS, lookMs()
web/server/api.ts        wrap(), the route table (ROUTES) and apiDispatch(): all of /api as one handler (dev and hosted)
web/server/vercel.ts     the hosted API: the Vercel function's entry (docs/HOSTING.md)
scripts/vercel-build.mjs npm run vercel:build: the app and the bundled function as Vercel's Build Output API
web/server/origin.ts     who may call the API: this Mac or the home network, from the app
web/server/tailnet.ts    ARCADE_TAILNET_HOST: the Mac's Tailscale name, the one name beyond those
web/server/http.ts       JSON bodies and replies, HttpError
web/server/errlog.ts     what a 500 writes to the log: one JSON line (path, codes, the SQL with placeholders, a reference), never a value
web/server/db.ts         the pg pool, the boot check, setDb() for tests
web/server/arcade.ts     arcadeOf(): which arcade a request acts in (Home with sign-in off; else the grown-up's), roleOf()
web/server/auth.ts       sign-in: the session's token checked against Supabase's keys (jose), on when VITE_ARCADE_SUPABASE_URL is set
web/server/me.ts         /api/me: who is signed in and their arcades; make an arcade; see and use an invite
web/server/members.ts    /api/members: the arcade's grown-ups and its invites (owner, with the PIN); invite tokens
web/server/players.ts    /api/players
web/server/plays.ts      /api/plays: start a round, post a round, a high score table, a player's progress
web/server/counter.ts    /api/counter: the Prize Counter as a player sees it (read-only)
web/server/grownup.ts    /api/grownup: everything behind the PIN
web/server/spelling.ts   /api/spelling?player=: a player's list and each word's rung; /api/spelling/clip/<key>: an arcade's spoken clip; for /api/grownup/spelling, each player's list, saving one (its new words said first) and hearing a word before the save; spellingPlay: what a play of Spelling Hive is judged against and moves
web/server/playextra.ts  PlayExtra: what a game adds to a play (what it is judged against, a pay that needs the player's other plays, what it moves in the play's transaction, and what that adds: a fact for the badges, a ticket line)
web/server/speech.ts     the arcade's voice at run time: makeClips() (Azure Speech; the key in the environment), setSpeech() for tests
web/server/pin.ts        the PIN: its hash, the check, the lock after wrong tries
web/server/clock.ts      a round's clock: the signed start the server checks a play against
web/server/testhttp.ts   call a route handler without a socket (tests)
web/src/App.tsx          the routes: title, players, the floor, a game
web/src/state.tsx        ArcadeProvider: the players, who is playing, the sound switch; GuestArcadeProvider
web/src/guest.ts         the guest of this visit (in page memory only): their character and stars
web/src/sharedlist.ts    a shared spelling list's link (#/list/<token>): kept on the device until Grown-ups, Spelling offers it
web/src/auth.ts          the browser's sign-in (Supabase, kept on the device), which arcade, sign out
web/src/AuthGate.tsx     the door when sign-in is on: signed out, an invite to answer, no arcade, no PIN yet, in
web/src/signed.ts        past the door: the grown-up's arcades, the one in use, switching (useSigned)
web/src/arcade/          the shell: Attract (title), Players, Lobby (the floor), Hud,
                         PrizeCounter, Grownups (in sections: Family, Players, Prizes,
                         Spelling (SpellingLists), Tickets, Settings), PinPad, TicketsWon, SoundCheck, SignIn, Join,
                         Legal (the privacy page and the terms)
web/src/games/index.ts   each live cabinet's screen, by game id
web/src/games/Cabinet.tsx  any cabinet's flow: set up, the server's clock, the round, saving, results
web/src/games/           Setup, Results, Scores, format: the screens every cabinet shares
web/src/games/comet/     Comet Cards: CometCards (what it hands Cabinet), Round, Sky (the scene: the player's character on a comet, its tail the combo)
web/src/games/soundmachine/  Sound Machine: SoundMachine (what it hands Cabinet), Round, Gems (Split's tray and tally), Line (the scene: the belt the round's words roll out on)
web/src/games/rhymetime/     Rhyme Time: RhymeTime (what it hands Cabinet), Round (the stage, the pictures, and Written: a word with its ending lit)
web/src/games/sightwords/    Sight Word Sprint: SightWordSprint (what it hands Cabinet), Round (the words and the trail)
web/src/games/wordfamilies/  Word Families: WordFamilies (what it hands Cabinet), Round (the house, the word and the tray)
web/src/games/spellinghive/ Spelling Hive: SpellingHive (what it hands Cabinet, and the player's list), Round (the places, the tiles, the keyboard, the comb), Pad (a word written by hand: never read, sent or kept; the word on its line to trace or check against), Hive (a cell, the comb), words (the list as the screens hold it)
web/src/games/NeedsSound.tsx the notice and the in-round box for a game that will not play with the sound off
web/src/sprites/art.ts   every drawing, as rows of characters and palettes
web/src/sprites/Sprite.tsx  <Sprite> and <AvatarSprite>
web/src/sprites/facing.ts  looksLeft(): a character drawn looking left, turned where it walks or runs right
web/src/sound.ts         every beep, synthesised, and the one audio context (woken on a tap, remade if it will not wake)
web/src/speech.ts        spoken clips: preload(), say(), hush(), speaking(); plays through sound.ts's context
web/public/speech/       sound-machine/, rhyme-time/, sight-word-sprint/, word-families/ and spelling-hive/ (the letters' names): the clips and a manifest each (generated, committed)
scripts/speech/          npm run speech:build: makes the clips (Azure text-to-speech; needs a key in the environment)
web/src/index.css        the tokens and the pixel-box classes (.panel, .btn, .pick, .field)
scripts/db/schema.ts     the whole schema (Drizzle)
scripts/db/arcades.ts    arcades and their grown-ups (members), each arcade's PIN hash, createArcade()
scripts/db/players.ts    the only code that touches the players table
scripts/db/plays.ts      plays, answers and stars: record a play, a board, a rank, bests, each player's newest play of a game and mode (latestIn())
scripts/db/tickets.ts    the ticket ledger: a balance, add rows (never change one)
scripts/db/badges.ts     badges earned
scripts/db/prizes.ts     the shelf and hand-overs; handOverPrize() spends tickets
scripts/db/settings.ts   the server's own settings (the round-clock key when ARCADE_CLOCK_SECRET is not set)
scripts/db/limits.ts     limits every instance shares: the PIN's wrong-try lock, rounds started a minute, spoken clips made a day
scripts/db/spelling.ts   Spelling Hive: lists, their words, each word's place on the ladder, an arcade's spoken clips
scripts/db/whole.ts      a whole arcade at once: export all it holds, delete every row of it
scripts/db/migrations/   the SQL that reaches a database (generated, committed)
scripts/tests/testdb.mjs freshDb(): an in-process PGlite with the real migrations
scripts/db/backup*.mjs   npm run db:backup: pg_dump into backups/, newest 14 kept
scripts/db/check-migration.mjs  npm run db:check-migration: pending migrations rehearsed on a scratch copy of the newest backup
scripts/db/import-home.mjs     npm run db:import-home: the Mac's Home copied once into the hosted database, checked, dry run unless --commit
.github/workflows/ci.yml the checks on every PR; on main: migrate Supabase, then deploy to Vercel
.github/workflows/keep-awake.yml Monday and Thursday: one row written (scripts/db/keep-awake.mjs, npm run db:keep-awake) so a Free Supabase project is not paused
.github/workflows/backup.yml nightly: production dumped, encrypted (BACKUP_PASSPHRASE), kept 14 days, restored to check
scripts/db/pg-env.mjs    PROD_DATABASE_URL as PG* exports for the backup step's own shell
scripts/db/backup-hosted.mjs  npm run db:backup:status -- --hosted: the newest good backup.yml run's age, from gh
macos/                   retired 2026-12-04, kept for reference: the Dock app (build-app.sh, the launcher, the server helper, the icon) and the backup launchd template
```

## Going hosted (v2, beads epic `arc-vhp`)
The arcade is moving to Vercel and Supabase, with grown-up accounts
(`docs/PRD.md`, "v2: the hosted arcade"; `docs/DATA.md`, "Hosted (v2)").
Until it ships, the rules below describe what runs. Work on the epic
follows these, and replaces the Mac-only rules as it lands:
- **An account is an arcade** (a family or a group), made by a grown-up
  who ticks "I'm an adult." (required; kept as `arcades.consent_at`). Every route acts
  only in the session's arcade, from one function, `arcadeOf(req)`; a
  player, prize or play id from a request that is not in that arcade is
  refused as missing. A test plays two arcades against each other
  (`web/server/arcades.test.ts`). Every `scripts/db/` function that finds
  or lists players or prizes, or reads across players, takes the arcade id;
  a player's own rows are reached only through a player found in it.
  (Built: `arcadeOf()` returns Home with sign-in off, the signed-in
  grown-up's arcade with it on.) **The one read that crosses arcades is a
  spelling list shared by link** (`spelling_shares`, `sharedList()`): the
  token, which a grown-up of the list's arcade made behind the PIN and can
  delete, lets a grown-up of any arcade, behind their own PIN, read the
  list's name, words and sentences and take a copy for their own players
  (`importSpelling()`: checked again as a typed list is; its sentences'
  clips copied, never said again). Only a list in use is read through a
  token, so a share can always be seen and stopped; the token rides in a
  request's body, never its path (a 500 logs the path). Nothing of the player, the arcade or a
  grown-up is read through it, and nothing is ever written across.
- **Only grown-ups sign in** (Supabase Auth: Google, or an emailed
  code or link); the server checks the session on every route. Our tables hold a
  grown-up's user id, never an email or password. A child is a first name
  or nickname and a character, never an account. (Built: Google's button
  and an emailed code or link; sign-out is in Grown-ups, behind the PIN.
  Hosted, sign-in must be on: without it every route answers 503.)
- **The wall on a public host** (`hostAdmitted()` in `web/server/api.ts`):
  hosted, the Host must be one of `ARCADE_PUBLIC_HOSTS` or this
  deployment's own Vercel names (`VERCEL_URL`, `VERCEL_BRANCH_URL`,
  `VERCEL_PROJECT_PRODUCTION_URL`), exactly (`publicHosts()` in
  `web/server/origin.ts`), never a pattern, never localhost or the home
  network. The Origin and from-the-app checks stay. With sign-in on,
  `wrap()` requires a grown-up's session on every route; `/api/me` is the
  only one that works without an arcade. Hosted, the first PIN is always
  the arcade owner's, never `atThisMac()`. The home wall (below) is what a
  development server uses. `web/server/wall.test.ts` walks every route.
- **Serverless remembers nothing**: no state between requests in module
  memory. The PIN's wrong-try lock (`pin_guards`) and the limit on rounds
  started (`rate_windows`, 30 a minute a player) live in the database,
  read and written only by `scripts/db/limits.ts`. One pooled connection per
  function instance.
- **Security headers** on every hosted response (`securityHeaders()` in
  `scripts/vercel-build.mjs`): a CSP with scripts from this site and
  Google's sign-in only, connections to this site, Google's sign-in and the
  Supabase project only, `frame-ancestors 'none'`; plus nosniff, a strict
  referrer policy and a permissions policy. A new outside origin the page
  needs goes there, in a test, and nowhere else.
- **A 500 is logged without what it was given** (`web/server/errlog.ts`):
  `wrap()` writes one JSON line (method, path without its query string, the
  database's code, table and constraint, the SQL with its placeholders, the
  top stack frames) and never the error object, a body or a parameter: those
  hold children's names. The reply carries the line's reference
  (`(ref 1a2b3c4d)`), which is what to search Vercel's logs for.
- **Only our server reads the database**: Supabase's Data API never
  reaches our tables, and RLS stays on.
- **Migrations reach production from CI**, before the code that needs
  them (`.github/workflows/ci.yml`: on `main`, `db:migrate` against
  Supabase, then the Vercel deploy; Vercel's own deploy of `main` is off in
  `vercel.json`), and are written expand-then-contract. There is no staging
  database: before merging one, `npm run db:check-migration` applies it to
  a copy restored from the newest backup and compares every player; a pull
  request's preview has no database. `docs/HOSTING.md`, "Deploys".
- **Google sign-in is Google's button on our page** (`signInWithIdToken`),
  so the sign-in screen names our domain, not `<project>.supabase.co`.
- **Guest play sends nothing to the server** and keeps nothing.

## Rules that keep it working

The home wall and port in the first two rules are a development server's
(`npm run dev`); hosted, the wall is the one in "Going hosted" above. Every
other rule here holds in both.

- Port **38900**, `strictPort`, polling watcher (FSEvents is unreliable on
  this machine). Siblings: Lean Into It 38800, Fret Not 38600, jev-ants
  38500, Lingo Dojo 38400, Atlas 38300, Wine Guide 38200, Basecamp 38100.
- **This app is served to the home network on purpose** (`server.host: true`
  in `web/vite.config.ts`): the tablet plays, the Mac keeps score. That is
  the opposite of the sibling apps, so the wall matters more, not less.
  Every API route goes through `wrap()` in `web/server/api.ts`: the Host
  must be this machine, a private address, a `.local` name or the exact
  Tailscale name set in `ARCADE_TAILNET_HOST` (`web/server/tailnet.ts`:
  shell or `.env.local`, read at start; never a pattern); the Origin
  must match it; and the request must come from the app (the browser says
  same-origin, or it carries `X-Schoolhouse-Arcade: 1`, which `client.ts`
  sends). Add a route to `ROUTES`; a test proves every entry is wrapped.
- **The server keeps score.** A game posts its answers; the server works out
  the score, tickets and badges from them with the rules in `web/shared/`.
  Never store a number the browser computed.
- **A round is a pure reducer** (`web/shared/comet/session.ts`): time and
  randomness arrive inside its events, so a whole round can be played in a
  test. `Round.tsx` only sends events, times what follows and draws. A test
  proves that what the session plays is what `settle()` scores; keep it so.
- **Only the time a card waits is counted.** The clock stops while a missed
  card's answer is shown and while the pause box is open.
- **What costs real money is behind the grown-up PIN**, checked on the
  server on every such request: handing over a prize, editing prizes,
  changing tickets by hand, opening a level, retiring a player. All of it
  is under `/api/grownup`, whose handler calls `requirePin()` before
  anything but the two PIN routes; a test calls every route without the
  PIN. The browser never stores the PIN. The first PIN is taken only at this
  Mac (`atThisMac()` in `web/server/origin.ts`: Host and socket address both
  loopback) with sign-in off, only from the arcade's owner with it on
  (`mayChooseFirst()` in `pin.ts`), and never replaces one that exists.
- **A group joins at once, behind the PIN** (`POST /api/grownup/players`,
  `web/shared/roster.ts`): a name on each line, each given a look nobody in
  the arcade has; all are added or none, never past `MAX_PLAYERS`. Grown-ups
  reads every player's stars in two queries (`starsIn()`, `opensIn()`), so a
  full arcade costs what a small one does.
- **Tickets are a ledger** (`ticket_events`): rows are added, never updated
  or deleted. Whatever reads a balance and then pays or spends against it
  does so in one transaction that takes `lockPlayer()` first. The one
  exception: an arcade's owner may delete the whole arcade
  (`deleteArcade()` in `scripts/db/whole.ts`), and its ledger goes with it;
  no row is ever deleted on its own.
- **An arcade can be taken away whole** (`POST /api/grownup/delete`): its
  owner, with sign-in on, behind the PIN, with its name typed exactly; one
  transaction, and no row of it is left in any table. A test walks every
  table, so a new table that can hold an arcade's rows must be seeded in
  `web/server/whole.test.ts` and emptied by `deleteArcade()`. Any grown-up
  of it downloads all it holds first (`GET /api/grownup/export`): names and
  play, never an account id, an email or the PIN.
- **The privacy page and the terms are data** (`web/shared/legal.ts`), true
  to the schema: when what is kept, where, or who handles it changes, they
  change in the same pull request, with `LEGAL_UPDATED`. They are readable
  signed out, by a guest, and at `/privacy` and `/terms`.
- **A play is settled all or nothing** (`settlePlay()` in
  `web/server/plays.ts`): the play, its stars, its badges and its tickets.
  A game supplies only `pay()`; bonuses and badges are the arcade's (the
  one line a game adds is Spelling Hive's for a list filled, through
  `PlayExtra.after()`, inside the same transaction). And
  once: a game makes one round id per round and sends it on every retry; a
  round id the player has already sent gets the stored play back and writes
  nothing. `recordPlay()` comes after `playOfRound()`, under the lock. A stored
  round is looked for before the play is judged (`storedReply()`), so a
  retry gets its play back even if a rule or a word list changed since.
- **A round has the server's clock** (`web/server/clock.ts`). A game asks
  `POST /api/plays/start` with its round id before its countdown and plays
  only once it has the clock; it sends the clock back with the play. A new
  play is refused if the clock is not this server's for that player, game
  and round, if another play of the player was stored since, or if its
  answers claim more card time than has passed on the Mac since the start.
  No slack is added: the time a screen never counts (countdown, answers
  shown, `PACE` in `session.ts`) must stay longer than what `countedMs()`
  can add, and a test proves it. The check runs inside `settlePlay()`
  (`admit`), after `playOfRound()`, so a retry of a stored round is never
  refused.
- The real database holds tickets a child has earned. Tests never touch a
  Postgres server: `freshDb()`. A worktree never uses the real database
  (`scripts/db/config.mjs` refuses to start without a `DATABASE_URL`).
- Never change a game id, a level id, a mode or skill id, a badge id, an
  avatar id or a colour id once live: rows are keyed on them. In Sound
  Machine, Rhyme Time, Sight Word Sprint and Word Families a word's id
  (its spelling) and a tile are stored on answers and never change either,
  and a sound's id names its clip.
- **An answer is a number or text**, never both: `answers.given` for Comet
  Cards, `answers.given_text` for Sound Machine (the word picked, the
  tiles placed, `ch-i-ck`, or the letters as cut, `ch|i|ck`) and for
  Rhyme Time (the question and the pick, `cat>hat|pin|dog=hat` or
  `cat|hat|pin=pin`: the server checks the question was fair, then judges
  the pick) and for Sight Word Sprint (the four words shown and the pick,
  `the|you|is|my=you`, checked the same way) and for Word Families (the
  tray of tiles shown and the pick, `b|c|h|m=c`, checked the same way). Spelling Hive's is the rung and the letters made, `c:their`. A game's `settle()` refuses the other kind. Split's gems are counted from the
  answers for the round's screens and never stored.
- **Sound Machine, Rhyme Time, Sight Word Sprint and Word Families have no clock the player sees**, and nothing in them is
  scored on time. A word's time is still counted (at least `MIN_ANSWER_MS`)
  and each answer stays up for its `PACE` before the session lets the next
  word come, so the server's round clock holds as it does for Comet Cards;
  a test proves a round as fast as the screen allows still fits.
- **Speech clips are generated, never hand-edited**: `npm run speech:build`
  (`scripts/speech/`) makes them from the words and sounds in
  `web/shared/soundmachine/words.ts` and Rhyme Time's own words in
  `web/shared/rhymetime/words.ts` (its others are Sound Machine's clips),
  and Sight Word Sprint's in `web/shared/sightwords/words.ts`,
  and Word Families' endings and own words in `web/shared/wordfamilies/words.ts`,
  and Spelling Hive's letter names and its own six sounds in `web/shared/spellinghive/letters.ts`,
  and records each recipe in the manifest. The key lives only in the environment; the app at run time
  fetches static files and calls nowhere. (The one exception is a spelling list, below.) Read never says the whole word
  before the answer, plain or slow. Sound Machine and Rhyme Time will not
  start with the sound off, by any way into a round. A new word hushes the
  last one's speech, and so does the pause box, in any phase. No clip is waited on without a limit, and only a Build
  round's word clips and a Rhyme Time round's words can stop a round from
  starting.
- **A spelling list is said when it is saved, or when a grown-up presses a
  word's speaker while typing it, and only then** (Spelling
  Hive; `web/server/spelling.ts`, `speech.ts`): the one place the running
  server calls out. A word heard before the save (`hearSpelling()`) is the
  clip the save would make, kept and counted the same, so it is made once.
  **Nothing is recorded twice**: a plain word's clip is the whole site's
  (`spelling_word_clips`: no arcade on it, never dropped, played by any
  arcade that asks for its key), so a word is said once, ever; a sentence's
  is its arcade's own (`spelling_clips`), dropped when no list of the arcade
  says it (at its next save, or within the hour at its next hear). Behind the PIN; only the words and sentences a grown-up
  typed are sent, never a name or an id; every clip is made before anything
  is written, so a saved list can always be said; an arcade's new clips in a
  day are capped (`CLIPS_PER_DAY`), and so are the whole site's
  (`SITE_CLIPS_PER_DAY`), both counted in the database. A sentence may
  hold only letters, digits and plain punctuation (`cleanSentence()`), and
  is escaped as text for the voice. The key is `AZURE_SPEECH_KEY`, in the
  environment only. No test calls the speech service (`setSpeech()`); a test
  that saves a list takes the key out of its environment first. A sentence's clip is
  its arcade's own: another arcade asking for its key gets a 404.
- **Rhyme Time writes no word before the answer**: pictures and voices
  only. A rhyme is data (`rhymeOf()`, the vowel and last sound), never the
  spelling; the pin/pen families (`DOUBTFUL`) and lookalike pictures never
  stand in one question, and the server refuses a question that breaks a
  rule of its skill (`faultOf()`): Easy's wrong pictures share no sound in
  the same place, and Arcade's include a near miss whenever the level has
  one, so an Easy round is never taken as Arcade's. A test deals a question
  for every word a question can be about and each of its rhyme partners on every level, mode and
  skill (four seeds each), and `faultOf()` takes every one dealt.
- **Sight Word Sprint's speed is only something to see**: the runner goes
  faster with each right answer in a row (`speedOf()`, from the streak) and
  jogs again after a miss; each right answer is a jump or a trick, bigger
  as the run grows (`trickOf()`). Nothing is scored, paid or stored from it, and a
  miss takes away nothing earned. A word is asked by voice alone, so no two
  words in the game sound alike (to and two, there and their), and it will
  not start with the sound off. What looks alike is from the spelling
  (`alike()`); the server refuses an Easy question with a look-alike and an
  Arcade one with fewer look-alikes than it could show, up to three
  (`faultOf()`), and a test
  deals every word on every level and skill.
- **Word Families shows the ending and asks the first sound**: a word is
  said, and one tap on a tile is the answer. A tile makes one sound (Sound
  Machine's), and a tray never has two of one sound: k before e and i, c
  elsewhere (`onsetsFor()`), and never a tile that with the ending would
  spell a word in `BLOCKED`; ch, sh and th are in a tray only on a level
  that asks words starting with them. The server refuses an Easy tray with a tile
  that sounds like the answer (`near()`) and an Arcade tray without every
  one that does (`faultOf()`), and answers that are not two families of up
  to four words, one after the other (`settle()`); a test deals every word on every level and
  skill. It will not start with the sound off. A word another game says is
  said with that game's clip; only its endings and own words are made for it.
- **Spelling Hive's words are the player's own list**, so its rules cannot
  hold them: `settle()` is handed the list (`given`), which the server reads
  for the player before it judges (`spellingPlay.given()`), and a guest is
  judged against `SAMPLE_WORDS`. An answer is the rung asked and the letters
  made (`c:their`, `s:thier`), right when what was made is the word; a word
  not on the list, or twice in a round, is refused. Each word asked moves on
  its ladder in the play's own transaction (`spellingPlay.after()`,
  `climb()`), read again under the player's lock: a round sent twice climbs
  once. The rung is the server's to say: a word asked on a rung above the
  one it stands on is refused (it decides the pay and the climb), but for
  Spell asked of a word on Look (`mayAsk()`: the harder ask, and how a
  screen loaded before Look asks it). The
  rungs are copy, fill, fix, look (the word shown for `lookMs()`, then
  hidden and typed: it pays as a word made with help) and spell; a rung is
  stored beside the ladder's length when it was written
  (`spelling_progress.ladder`) and read only through `rungNow`, so a rung
  can be added without rewriting a row. A
  step down for a miss is the ladder's rule, and the only thing here a miss
  costs. The Test (`test`) is every word typed: right is the top from any
  rung, a miss moves nothing, and an answer not typed is refused.
  **Handwriting is never read, judged, sent or kept** (`Pad.tsx`): the
  child says whether it matches. The Trace button lays the word on the
  pad's line, faint, in the letters' face: left on it is a word to trace,
  pressed after writing it is the word to check against by eye. It is only
  something to see (the choice is kept on the device, with a game's last
  settings); nothing is compared. Write it (`write`) pays a flat `WRITE_PAY`
  for a finished round, once a day (`spellingPlay.pay()`, not again within
  `WRITE_REST_MS`), moves no rung, and is nobody's right answer: it is
  stored with no score and no right count, so no badge counts it. Wax (`sealed`) is a word written by
  hand while at the top (`sealedBy()`), in Write it or after typing it right
  in Practice (`s:their+`); it is only something to see, and no ticket, star
  or badge may rest on it. Review (`review`) is Practice on the words of
  earlier lists that are below the top and not on the list in use
  (`oldWordsOf()`, the newest `REVIEW_POOL`): the server reads them for the
  player, and a guest has none. **A list filled is paid once**
  (`fillLists()`, `spelling_lists.full_at`, never unset): the play that
  takes its last word to the top adds `FULL_HIVE_BONUS` as a `hive` row,
  and the first wins the Full Hive badge; a list saved with nothing left to
  fill is marked then and never paid (`saveList()`); honey only (a word at the top was
  typed right from hearing). **A word is a core word or a trick word**
  (`spelling_words.kind`, `KINDS` in `list.ts`; a list from before is all
  core): the kind is which group a grown-up types and reads it in, and a
  mark on the child's screen. Nothing is asked, judged, paid or moved
  differently by it. **A letter put in a word is said by its name, then its sound**
  (`letters.ts`: a tile tapped, a key pressed), and before OK two buttons
  say back what has been made, by names or by sounds, each place lit as it
  is said. A name is true in any word; a sound is the letter's usual one
  (short vowels, hard c and g: Sound Machine's clips, and six of the game's
  own), with ch, ck, sh, th and qu said as one where the letters stand
  together (`soundsOf()`), so it is wrong for a trick word and is only a
  help for sounding out. Sounds are said one by one: what a child typed is
  never sent to a voice. Static clips, asked for before a round and
  never waited on; none says whether a letter is right. It will not start with the sound off, nor
  without a list.
- **A cabinet's scene is only something to see** (Sight Word Sprint's
  runner, Word Families' house, Spelling Hive's comb, Rhyme Time's stage, Sound Machine's line,
  Comet Cards' sky): the player's own character, drawn from the
  session's state and never kept in it. Nothing is scored, paid or stored
  from a scene; a miss takes nothing away from it; it adds no wait (it moves
  inside the answer's `PACE`); it is still under `prefers-reduced-motion`.
  In Word Families the character walks the garden to the room of the word
  asked; a word built grows a flower, one shown a sprout; a full house
  lights its roof and smokes. On Rhyme Time's stage a rhyme found plays
  the jukebox, turns on one of eight lights and is danced, more with each
  right answer in a row (`danceOf()`, from the streak); a short phone leaves
  the stage out of Find it, where there is no room. On Sound Machine's line
  (`Line.tsx`) each word rolls out on a belt as its picture, or its outline
  if it was missed (in Read as a book, never the picture: a picture there is
  a choice in a later question); Build has it over the picture, and a phone's Build and
  any screen under 43rem tall leave it out. In Comet Cards' sky (`Sky.tsx`) the
  comet's tail is the combo (`tailOf()`), the stars go by faster with the
  multiplier, and a right answer's spark is over inside `PACE.right`; a
  screen under 43rem tall leaves it out. When a round ends the comet flies
  once round the whole screen and away (`BlastOff`), inside `PACE.done`,
  which is as long as the flight: the one wait a scene sets, after the last card.
- **Letters to be read are lower case in `--font-letters`** (`.sm-letter`):
  Andika, a smooth schoolbook face, in every game. It is the one thing on a
  child's screen that is not pixels, on purpose: a pixel face draws e, c and
  o alike, and the display face has no true small letters.
- Each table is read and written by one module under `scripts/db/`, whose
  functions take the player id. `scripts/db/whole.ts` alone reads across
  them all, for one arcade.
- Files under `web/shared/` and `scripts/db/*.ts` are run directly by Node
  (type stripping): explicit `.ts` import extensions, erasable syntax only.
- **Colours mean one thing each**: cyan is the game talking, magenta is the
  player, yellow is reward, green and red are right and wrong and appear
  nowhere else on a child's screen; behind the PIN, red (`.btn-bad`) also marks
  what cannot be undone (sign out, take a grown-up out, retire a player). Colours come from the tokens in `web/src/index.css`;
  components never write a raw hex (sprite palettes in `art.ts` are the one
  exception).
- **Edges and motion are stepped.** No `border-radius`, no eased
  transitions: boxes use the `.panel` / `.btn` shadows, motion uses
  `steps()`. Respect `prefers-reduced-motion`.
- **The player is six.** Words on a game screen are few and short; a number
  to read is large; a thing to press is at least 56 px tall. A wrong answer
  shows the right one and never takes away something already earned.
- All art, names and sounds are original. No characters, music or artwork
  from an existing game or show.

## Build & test
```sh
npm install && npm --prefix web install
npm run db:setup            # once per machine (Postgres 17 running); idempotent
npm run db:backup           # pg_dump into backups/, newest 14 kept (docs/DATA.md: restore, daily job)
npm run db:backup:status    # newest backup's age; exits 1 if none or over 2 days old
npm run db:check-migration  # pending migrations on a scratch copy of the newest backup; every player compared, then dropped
npm run db:import-home -- --owner <user id> [--commit]   # the family into the hosted database (docs/DATA.md); dry run unless --commit
./macos/build-app.sh        # build and install the Dock app (macos/README.md); --out <dir> builds without installing
npm run dev                 # http://localhost:38900, and the Mac's address on the home network
npm test                    # node --test: shared rules, routes, database (PGlite)
npm run typecheck && npm run lint
npm run db:generate -- --name <what_changed>   # after editing scripts/db/schema.ts; commit the SQL
npm run pin:reset           # forget the grown-up PIN
npm run speech:build        # make the missing clips of Sound Machine, Rhyme Time, Sight Word Sprint, Word Families and Spelling Hive's letters (AZURE_SPEECH_KEY and _REGION in the environment; ffmpeg)
npm run speech:check        # every clip is there (no key, no network)
```
`ARCADE_LOCAL_ONLY=1 npm run dev` keeps the server to this machine.

Verify UI in the real app (Playwright or Claude-in-Chrome) before claiming a
feature works, at a tablet size (1024 × 768) and a phone size (390 × 800).

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->
