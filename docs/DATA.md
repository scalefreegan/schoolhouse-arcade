# What is stored where

Schoolhouse Arcade keeps who plays and what they have earned in a local
Postgres 17 database, `schoolhouse_arcade`. (The hosted arcade being built
moves it to Supabase: see "Hosted (v2)" under the tables.) Game ids, level ids, avatar
ids and colour ids come from `web/shared/` and are the keys the database
uses, which is why an id never changes once live. Mirrors Lean Into It's `docs/DATA.md`.

| What | Where | Tracked by git |
|---|---|---|
| The games' rules, the avatars, the sprites | `web/shared/`, `web/src/sprites/` | yes |
| Sound Machine's spoken clips (one mp3 a sound, two a word: plain and slow) and their manifest | `web/public/speech/sound-machine/` | yes (generated: `npm run speech:build`) |
| Players; every play and every answer in it; stars per level; tickets, badges, prizes and hand-overs; the grown-up PIN's hash | Postgres `schoolhouse_arcade` | no |
| `DATABASE_URL`, local overrides | `.env.local` | no |
| The grown-up's sign-in session (Supabase's tokens) and which of their arcades this device acts in | the browser's localStorage (`arcade.auth`, `arcade.arcade`); signing out in Grown-ups clears them and `arcade.player` | no |
| Which player this device is, whether sound is off, the set-up each player used last | the browser's localStorage (`arcade.player`, `arcade.muted`, `arcade.comet.setup.<player>`, `arcade.sound-machine.setup.<player>`, `arcade.rhyme-time.setup.<player>`, `arcade.sight-word-sprint.setup.<player>`, `arcade.word-families.setup.<player>`) | no, and not in the database |
| `npm run db:backup`'s dumps of the database, the newest 14, readable only by you | `backups/` (`SCHOOLHOUSE_ARCADE_BACKUPS_DIR` moves it) | no (`backups/` is ignored) |
| The Mac app's server log, and the daily backup's | `~/Library/Logs/SchoolhouseArcade.log` (`.old`: the run before), `SchoolhouseArcadeBackup.log` | no |

## The tables

| Table | One row is | Written by |
|---|---|---|
| `arcades` | one account: a family or a group, its `name`, its grown-up PIN's hash (`pin_hash`, null until chosen), and when its maker gave their consent (`consent_at`). `kind` is `household` for every arcade (Home and every new one) | `scripts/db/arcades.ts` |
| `arcade_members` | a grown-up who may sign a device in to an arcade: Supabase Auth's user id for them, `role` (`owner` or `grownup`), and for one who joined by an invite the `name` they typed ("Dad") and when they ticked "I'm an adult." Never an email | `scripts/db/arcades.ts` |
| `arcade_invites` | an invite for one more grown-up to join one arcade: only the SHA-256 of its token (the link holds the token), who made it, when it runs out (7 days), and when and by whom it was used, or when it was cancelled. Rows stay after use | `scripts/db/arcades.ts` |
| `players` | someone on an arcade's "Who is playing?" screen: its `arcade_id`, a name, a character (`avatar`) and its `colour` (null: its own look) | `scripts/db/players.ts` |
| `plays` | one finished round, scored by the server; `round_id` is the round's own id | `scripts/db/plays.ts` |
| `answers` | one card or word of a play: the fact, what was answered (`given`, a number, or `given_text`), how long it took | `scripts/db/plays.ts` |
| `level_stars` | the most stars a player has on one level | `scripts/db/plays.ts` |
| `level_opens` | a level a grown-up opened early for a player | `scripts/db/plays.ts` |
| `ticket_events` | one change to a player's tickets: earned, spent, or adjusted by hand (`reason`: `play`, `best`, `star`, `badge`, `hive` for a spelling list filled, `prize`, `adjust`) | `scripts/db/tickets.ts` |
| `badges_earned` | a badge a player holds | `scripts/db/badges.ts` |
| `prizes` | a prize on an arcade's shelf (`arcade_id`; a removed one is retired, not deleted) | `scripts/db/prizes.ts` |
| `redemptions` | a prize handed over, with its name and price on the day | `scripts/db/prizes.ts` |
| `settings` | one of the server's own settings, shared by every arcade: the key round clocks are signed with when `ARCADE_CLOCK_SECRET` is not set, and `keep_awake`: the time of the last twice-weekly write that keeps a Free Supabase project from pausing (`docs/HOSTING.md`) | `scripts/db/settings.ts`; `keep_awake` by `scripts/db/keep-awake.mjs` |
| `pin_guards` | an arcade's wrong PIN tries in a row, and until when its PIN is locked (migration `0008`; in the database so every server instance sees it) | `scripts/db/limits.ts` |
| `rate_windows` | how many times one thing happened in one window of time: rounds a player started in a minute, and spoken clips made for an arcade in a day (old windows are deleted as new ones are counted) | `scripts/db/limits.ts` |
| `spelling_lists` | a player's spelling list for Spelling Hive, typed by a grown-up behind the PIN, and its `name` (typed, or "Spelling List 3"). One is in use (`retired_at` null, a unique index); starting a new week retires it, and it is kept (migration `0011`). `full_at` is when a play first took its last word to the top: its bonus was paid then, once (migration `0012`) | `scripts/db/spelling.ts` |
| `spelling_words` | one word of a list, in the order typed: its spelling (lower case), its kind (`core` or `trick`: the group it is shown in, and nothing else), the sentence said with it if any, and the keys of the clips that say them | `scripts/db/spelling.ts` |
| `spelling_progress` | how far a player has taken a word up the ladder (`rung`, 0 to 5, beside `ladder`: how many rungs the ladder had when the row was written. A row of the four-rung ladder, from before "look, then type" came between fix and spell, says 4, and is read with its spell and its top one higher: `rungNow`, the only way a rung is read. Roll forward, never back, past this: code from before the column reads a five-rung row's 4 as full) and whether it has been written by hand since (`sealed`). Keyed by player and word, not by list: a word that comes back keeps its place | `scripts/db/spelling.ts` |
| `spelling_clips` | an mp3 of one sentence, made for one arcade when a list was saved or a grown-up pressed a word's speaker while typing one (and the words said before migration `0015`). `key` is a hash of the voice and the text; one no list of the arcade says any more is deleted at the arcade's next save, or within the hour at its next hear | `scripts/db/spelling.ts` |
| `spelling_word_clips` | an mp3 of one plain word (2 to 12 small letters), said once for the whole site and kept: no arcade on it, played by any arcade that asks for its key, never dropped, not deleted with an arcade. So no word is recorded twice | `scripts/db/spelling.ts` |
| `spelling_shares` | a list shared by link: a random `token` and the list it reads. Whoever has the link, signed in and behind their own PIN, reads the list's name, words and sentences and may copy it; nothing of the player. One a list, and only ever a list in use: deleted to stop sharing, when the list is retired for a new week, and when its player is retired; goes with its list | `scripts/db/spelling.ts` |

The four spelling tables have row level security turned on in their own
migration (no policy: only the server's role, their owner, reads them), so
that does not rest on a setting of the host.

The high score tables are queries over `plays`. Which card comes next is
worked out from a player's latest `answers`.

### Arcades

Many families and groups share one database and never see each other
(`docs/PRD.md`, "v2: the hosted arcade"; the rest of it is being built,
beads epic `arc-vhp`).

- `players` and `prizes` carry `arcade_id`; every other table hangs off a
  player and so belongs to that player's arcade. Each arcade has its own
  PIN (`arcades.pin_hash`) and its own high score tables (`plays` joined to
  the arcade's players).
- Migration `0006_arcades` made one household, **Home**, and put every row
  already there into it: the players, the shelf (with the three examples of
  `0002_prizes` on a new database) and the PIN, moved from `settings`
  (`grownup_pin`) onto Home. No other row was touched. Home has no members
  until the family moves to the hosted arcade.
- A request acts in one arcade, decided in one place, `arcadeOf(req)`
  (`web/server/arcade.ts`). With sign-in off (the Mac at home) it is Home;
  with it on, it is the signed-in grown-up's arcade: the one the `X-Arcade-Id`
  header names, if they are a member of it, else their first (none: 409, and
  the page asks them to make one). Hosted, sign-in must be on. Every function in `scripts/db/` that
  finds or lists players or prizes, or reads across players (high score
  tables, balances, the ledger, hand-overs), takes the arcade id; another
  arcade's player or prize is one that does not exist. A player's own rows
  (plays, tickets, badges, stars) are reached only through a player found
  in the arcade, so their functions take the player id alone.
- A new arcade (`createArcade()`, `scripts/db/arcades.ts`, made by a
  signed-in grown-up at `POST /api/me/arcades`, who becomes its owner)
  starts with the three example prizes on its shelf. It is made only once
  they tick "I'm an adult"; the time
  is kept in `arcades.consent_at` (migration `0007_arcade_consent`; null for
  Home). A grown-up owns at most five.
- Sign-in lives in Supabase's own `auth` schema, never in our tables: our
  rows hold a grown-up's user id, never an email or a password. About a
  child we keep a first name or nickname, a character, and what they played
  and earned.
- Where it runs: one Supabase Postgres project (no staging for now: a pull
  request's preview saves nothing, and a new migration is first applied to
  a copy restored from the nightly backup). The app connects through Supabase's pooler (transaction mode);
  migrations use the direct connection, applied by CI before code that
  needs them is deployed, and written expand-then-contract so the deploy
  before keeps working while the next rolls out.
- Supabase's Data API does not reach our tables and row level security is
  on: only our server reads the database.
- Deleting an arcade deletes every row of it (the foreign keys cascade), its
  ticket ledger included: the one time ledger rows go.

**An answer is a number or text.** Comet Cards answers in numbers
(`answers.given`); Sound Machine answers in text (`answers.given_text`,
added by migration `0005_answers_given_text`): the word picked in Read
(`chick`), the tiles placed in Build, in order (`ch-i-ck`), or the word's
letters as cut in Split (`ch|i|ck`; `correct` is the server's verdict on
the cut). `fact` is the sum or the word asked. Split's gems are not stored:
they are the sounds of its right words, counted again from these rows.
Rhyme Time answers in text too, with no migration of its own: the question
and the picture picked, so the server can check the question was a fair one
before it judges the pick. Find it is `cat>hat|pin|dog=hat` (the word to
rhyme with, `>`, the pictures in the order shown, `=`, the pick); Odd one
out is `cat|hat|pin=pin`. `fact` is the word the question was about (in
Odd one out, one of the pair), so which words come next leans on it as it
does in the other games.
Sight Word Sprint is the same again: `the|you|is|my=you` is the four words
in the order shown, `=`, and the word picked; `fact` is the word that was
said (`I` keeps its capital). How fast the runner was going is not stored:
it is the run of right answers, counted again from these rows.
Word Families is the same: `b|c|h|m=c` is the tray of tiles in the order
shown, `=`, and the tile picked; `fact` is the word that was said (`cat`),
whose ending the screen showed. The house on its screen is not stored.
Each row has one or neither (a card that timed out), never both; the
column added is nullable and no row from before was touched.

**Tickets are a ledger.** A balance is the sum of a player's
`ticket_events`; rows are added and never changed or deleted, so every
ticket can be traced to the round, badge, prize or grown-up that moved it. A
mistake is put right with another row (Grown-ups → Tickets). A row for a
round points at its play (`play_id`); a row for a prize points at its
hand-over (`redemption_id`).

**A round is stored once.** The browser makes a round id when a round starts
(`web/shared/roundid.ts`) and sends it with every try at saving that round.
It is kept in `plays.round_id`, unique per player. A round id the server
already has is answered with the play it was stored as; nothing is recorded
or paid again. A play must carry one; plays from before migration
`0003_round_ids` have none.

**A round has the server's clock.** Before the countdown the browser asks
`POST /api/plays/start`, and the server answers with a clock: the time on
the Mac, and the player's latest play id, signed with a key kept in
`ARCADE_CLOCK_SECRET` from the environment (hex; hosted, where every
function instance must sign alike), or else a key kept in `settings`
(`round_clock_key`, made once; `web/server/clock.ts`). Nothing
else is stored, so a server restarted mid-round still knows its clocks. A
new play is saved only with its round's clock, when no other play of that
player was stored since the clock was given, and when its answers claim no
more card time than has passed on the Mac since then. A round already
stored is answered as before, whatever clock comes with it.
`npm run pin:reset` leaves the key alone; deleting it only refuses the
rounds being played at that moment.

Migration `0002_prizes` also puts the three example prizes on the shelf.

`npm run pin:reset` forgets Home's grown-up PIN (and nothing else);
`npm run pin:reset -- <arcade id>` forgets another arcade's. The next one
is chosen like the first: on the Mac with sign-in off, by the arcade's owner
with it on.

## Moving the family to the hosted arcade

Once, when the family moves from the Mac to the hosted arcade
(`npm run db:import-home`, `scripts/db/import-home.mjs`; bead arc-vhp.11).
It copies the Mac's Home (players, prizes, plays, answers, stars, opened
levels, the ticket ledger, badges, hand-overs and the PIN) into the hosted
database's Home, every id and timestamp kept, and makes the grown-up named by
`--owner` its owner. The round clocks' key and the limits tables stay behind.
The Mac's database is only read.

It is a dry run unless given `--commit`: everything happens inside one
transaction on the hosted database, is checked (every player's tickets,
plays, answers, stars, opened levels, badges and hand-overs, and the content
of every copied row, against the Mac's) and is then rolled back. With
`--commit` the same run is kept, and only if the check passes. It refuses,
changing nothing, when the two are one database, their migrations differ,
the hosted Home already has a family, the owner already has an arcade with
players, or the owner has never signed in.

Before: the hosted database is current (the last deploy of `main` migrated
it), and the Mac's is too (`npm run db:setup`). Sign in on the site once with
Google and stop at "Make your arcade"; then copy your user id from Supabase ->
Authentication -> Users. Take a backup (`npm run db:backup`).

```sh
# The target: Supabase -> Connect -> Direct -> Session pooler, with the
# database password and ?sslmode=require&uselibpqcompat=true. Typed, not
# pasted into the command line, so it stays out of the shell's history.
read -s TARGET_DATABASE_URL; export TARGET_DATABASE_URL

npm run db:import-home -- --owner <your user id>            # dry run: the report, nothing kept
npm run db:import-home -- --owner <your user id> --commit   # the same, kept

unset TARGET_DATABASE_URL
```

The source is this checkout's database (`SOURCE_DATABASE_URL` overrides it).
The report lists each player's numbers, so it stays on your screen: it is
never written anywhere. From the moment it is committed, play on the hosted
arcade only: rounds played on the Mac after it are not copied, and a second
run is refused because the hosted Home is no longer empty.

## Speech clips

Sound Machine's sounds and words are static files, made once and committed:
`web/public/speech/sound-machine/<clip>.mp3`, where a clip is `sound-<id>`
(a sound in `SOUNDS`, `web/shared/soundmachine/words.ts`), `word-<word>`
or `word-<word>-slow` (the word said slowly, still as one word).
`manifest.json` beside them records, per clip, the voice, the SSML it was
made from and anything done to the audio afterwards (`post`), so any clip
can be made again; and two hashes, of that recipe (`recipe`) and of the
file's bytes (`sha256`). `npm test` checks that every sound has a clip and
every word its two, each with a manifest entry, and that nothing else is
there. `npm run speech:check` goes further: a clip whose recipe in
`scripts/speech/build.mjs` has changed since it was made, or whose file is
not the one the manifest describes, fails it.

```sh
# needs AZURE_SPEECH_KEY and AZURE_SPEECH_REGION in the environment, and ffmpeg
npm run speech:build              # makes what is missing or whose recipe changed
npm run speech:build -- --force   # makes everything again
npm run speech:build -- --only sound-k,word-chick
npm run speech:check              # no key, no network: every clip is there, and is the one its recipe makes
```

The key is read from the environment only and is never written anywhere.
The app needs none: at run time the tablet only fetches the files. A clip
that sounds wrong is put right in `scripts/speech/` and made again, never
edited by hand. *Grown-ups → Sound check* plays them all.

Rhyme Time says Sound Machine's words with Sound Machine's clips. Its own
sixteen words have one plain clip each,
`web/public/speech/rhyme-time/word-<word>.mp3`, with a `manifest.json` of
the same form, made and checked by the same commands (`--only word-van`
finds a clip in either folder).

Sight Word Sprint's sixty words have one plain clip each,
`web/public/speech/sight-word-sprint/sight-<word>.mp3`, with a manifest of
the same form whose entries also name the word (`word`), which is what
`--verify` listens for. A clip's name is its own across all three folders.

Word Families says a word Sound Machine or Rhyme Time has with that game's
clip. Its own are in `web/public/speech/word-families/`: the eighteen
endings (`rime-<ending>.mp3`, kind `rime`, asked for by their sounds) and
the 68 words no other game says (`word-<word>.mp3`), with a manifest of the
same form. A clip's name is its own across all four folders. `--verify`
cannot hold an ending to a word, so it only measures it; four words it
mishears alone (bin, tin, hop, pet) it asks again beside another clip
(`HEARD_BESIDE` in `scripts/speech/build.mjs`: each with "pin" after it)
and its first guess must then be the two words.

### A play of Spelling Hive moves its words

Spelling Hive is judged against the player's list in use, read on the
server (`spellingPlay` in `web/server/spelling.ts`), never against words
the browser names. Its answers are text (`answers.given_text`): the rung
asked and the letters made, `c:their` (copy), `f:` (fill), `x:` (fix),
`s:` (spell). In the same transaction as the play, each word asked is moved
in `spelling_progress` (`setRungs()`): the rungs are read again under the
player's lock, so a round sent twice, or two rounds at once, cannot both
climb from the same place. `GET /api/spelling?player=` gives a player's
list in use with each word's rung, for their cabinet; it is not behind the
PIN.

A Test is a play with `mode` `test`: every answer is `s:`, a right one sets
the word's rung to the top and a miss leaves it. Nothing more is stored for
it: what Grown-ups shows of a player's newest Test is read from that play's
answers (`latestIn()` in `scripts/db/plays.ts`, one query an arcade).

A word written by hand is a play too, and all that is kept of it is that it
was: `w:their` in a Write it round (`mode` `write`), or `s:their+` when a
word typed right in Practice was then written. Nothing drawn leaves the
device. `spelling_progress.sealed` is set, and never unset, for such a word
that stands at the top. A Write it round is stored with no score and no
right answers (`right_count` 0), so it counts toward no badge. A finished
one is paid once a day: `finishedSince()` and `anyPaid()` look for one paid
in the last twelve hours, inside the play's transaction.

Review asks the words of a player's retired lists that are below the top
and not on the list in use (`oldWordsOf()`: newest list first, each word
once, at most `REVIEW_POOL`); `GET /api/spelling?player=` sends them as
`review`, and a play of the mode `review` is judged against them. A play
that takes a list's last word to the top marks the list (`fillLists()`
sets `full_at`, never unset) and adds one `hive` row to the ledger for it,
in the play's transaction. A list saved with every word already at the top
is marked then, unpaid (`saveList()`), and migration `0012` marked the
lists that stood so when it ran; how many lists a player has filled
(`listsFilled()`) is the fact the Full Hive badge asks. The download of an
arcade has each list's `filledAt`.

### Spelling lists are said when they are saved

Spelling Hive's words are typed by a grown-up, so their clips cannot be
made ahead of time. `PUT /api/grownup/spelling` (behind the PIN) sends each
word and sentence the arcade has not had said before to the same voice
(`web/server/speech.ts`: Azure Speech, `en-US-SaraNeural`, an mp3 at 24 kHz
and 48 kbit/s as it comes, with none of the cutting `speech:build` does),
and keeps the list only if every clip came back. The clips are rows
(`spelling_clips`), served by `GET /api/spelling/clip/<key>` to the
arcade's own devices, and cached there for good: a key names its sound. An
arcade may have 150 new clips made in a day (`CLIPS_PER_DAY`) and the whole site 1000 (`SITE_CLIPS_PER_DAY`), counted in
`rate_windows`: taken before the voice is asked, and given back for any clip not made. The server needs
`AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` (`docs/HOSTING.md`); without
them a list cannot be saved, and the editor says so. What is sent is the
text a grown-up typed and nothing else; tests use a stand-in (`setSpeech()`)
and never call out.

## Setup

Once per machine:

```sh
brew install postgresql@17 && brew services start postgresql@17
npm install && npm --prefix web install
npm run db:setup     # creates the database if missing, applies every migration
```

`npm run dev` checks the database before it starts and stops with what to
run if it is missing, down or behind.

## Changing the schema

1. Edit `scripts/db/schema.ts`.
2. `npm run db:generate -- --name <what_changed>` writes the next SQL file
   under `scripts/db/migrations/`. Read it, then commit it.
3. `npm run db:setup` applies it.

Migrations are applied by hash (`scripts/db/migrations.mjs`), not by
drizzle-kit's `migrate` or `push`, so two branches that each add a migration
can merge in either order without one being skipped.

### Rehearse it on the family's data before merging

There is no staging database, so before a pull request that adds a
migration is merged:

```sh
npm run db:backup             # if the newest backup is old
npm run db:check-migration    # scripts/db/check-migration.mjs
```

It restores the newest `backups/schoolhouse_arcade-*.dump` into a scratch
database it makes and names itself (`schoolhouse_arcade_check_<stamp>_<pid>`),
applies the migrations this checkout has and the backup lacks, compares
every player's tickets, plays, answers, stars, badges and hand-overs before
and after, and drops the scratch database, whatever happened. It prints
players by id, never by name, and exits 1 on any difference. It reaches the
server through its maintenance database (`CHECK_SERVER_URL`, default
`postgres://localhost/postgres`), never through `DATABASE_URL`, and creates
and drops only names with that prefix, so it cannot touch the real
database. `SCHOOLHOUSE_ARCADE_BACKUPS_DIR` points it at the backups from a
worktree.

Production is migrated by CI on `main` before the code is deployed
(`docs/HOSTING.md`, "Deploys").

## Branches and worktrees

A linked git worktree never uses the real database: with no `DATABASE_URL`
it refuses to start. Give it a scratch one:

```sh
echo 'DATABASE_URL=postgres://localhost/schoolhouse_arcade_scratch' > .env.local
npm run db:setup
```

The real database holds tickets a child has earned. Treat it accordingly:
never point a branch's migrations at it before the branch is merged.

## A grown-up's copy, and deleting an arcade

Both are in Grown-ups → Family, behind the PIN (`scripts/db/whole.ts`).

- **Download a copy** (`GET /api/grownup/export`, any grown-up of the
  arcade): one JSON file of all the arcade holds. The arcade's name; its
  grown-ups by the name they typed and their role; the shelf; each player
  with their plays and every answer, stars, levels opened by hand, badges,
  the ticket ledger and prizes handed over. Never a user id, an email, a
  row id or the PIN. It is a copy to keep or read, not something the
  arcade can load back.
- **Delete this arcade** (`POST /api/grownup/delete`, its owner, with
  sign-in on, the arcade's name typed exactly): one transaction that
  removes every row of it: the players and all that hangs off them (plays,
  answers, stars, opened levels, tickets, badges, hand-overs), the shelf,
  the grown-ups' links (`arcade_members`), invites, the PIN's lock and the
  players' counted round starts. This is the one way a ticket row is ever
  deleted. The grown-ups stay signed in, with no arcade (or their others).
  The Mac's Home, with sign-in off, cannot be deleted this way.
- **After a delete the next nightly backup fails**, on purpose: the ledger
  shrank ("The ledger may not shrink", below). When the delete was meant
  (the owner did it, or wrote to support asking), run the backup once by
  hand with `gh workflow run backup.yml -f allow_shrink=true`; that run's
  count becomes the new floor and the nights after pass. If nobody meant
  it, do not: restore from the last good backup instead. If the deleted
  arcade held the database's only players, the run also refuses to keep a
  dump with no players: nothing is lost by that, the earlier backups stay.
- A deleted arcade is still inside the backups made before it, each kept
  14 days; after that it is nowhere. The privacy page says so
  (`web/shared/legal.ts`).
- **Not done by the app**: deleting a grown-up's sign-in itself, which is
  Supabase's (`auth.users`). On request (support address), delete it in the
  Supabase dashboard, Authentication → Users, after their arcade is
  deleted or handed over; their `arcade_members` rows hold only that id.
  One child's records without the whole arcade: by hand in SQL
  (`delete from players where id = …` cascades), then the same
  `allow_shrink` run.

## Backups of the hosted arcade

Since the family moved (2026-12-04) the real tickets live in Supabase, on
a plan with few backups of its own (Free keeps little; Pro adds daily
backups, `docs/HOSTING.md`). So `.github/workflows/backup.yml` keeps its own:

- **Every night** (10:30 UTC, and on demand: `gh workflow run backup.yml`)
  it dumps the arcade's own schemas from production (`pg_dump -Fc` of
  `public` and `drizzle`, the migration record) through
  `PROD_DATABASE_URL`, with a `pg_dump` of the server's major version. It
  refuses to keep a dump of a database with no players.
- The dump is **encrypted** (`gpg --symmetric`, AES-256) with the
  `BACKUP_PASSPHRASE` secret before it is stored: it holds children's
  names. The readable dump is shredded on the runner.
- It is kept as an artifact of that run, `prod-backup-<UTC stamp>`, for
  **14 days**. **If the repository is public**, its run logs and artifacts
  can be read by anyone signed in to GitHub, so the encryption is the only
  thing keeping the dump private: keep `BACKUP_PASSPHRASE` long and
  secret. Changing it later does not protect copies already downloaded.
  For the same reason the run prints nothing about the data: no counts,
  no names, no connection details, only ok / failed and the dump's size.
- **The ledger may not shrink.** Ticket rows are only ever added, so the
  run fails if production has fewer than at the last good backup (its
  count is kept encrypted in a small `prod-ledger-…` artifact for 90
  days). The good backups are left as they were: restore from one. If a
  family's data was deleted on purpose, run it once by hand with
  `gh workflow run backup.yml -f allow_shrink=true`.
- **Every run restores itself**: a second job decrypts the backup into a
  throwaway Postgres of the same major version (`pg_restore
  --exit-on-error`) and checks that the restored rows are the rows counted
  in production just before the dump (compared as a keyed hash, never
  printed). A round saved during the dump can make this fail once; rerun.
- **The alarm is the failure email.** Any step failing fails the run, and
  GitHub emails whoever last changed the workflow's schedule. A run that
  never starts can't fail, though (GitHub turns off a public repository's
  schedules after 60 days without activity), so now and then run
  `npm run db:backup:status -- --hosted`: it asks `gh` for the newest
  successful run and exits 1 when there is none or it is over two days old.
- Not in it: Supabase's `auth` schema (sign-ins). It is Supabase's own; after
  a restore into the same Supabase project, a grown-up signs in again and
  `arcade_members` links them by their user id.

To look at a backup on the Mac. It needs `gpg` (`brew install gnupg`) and a
`pg_restore` at least as new as the server's major version (the run's log
says which `pg_dump` it used; `brew install postgresql@17`):

```sh
gh run list --workflow backup.yml --status success --limit 5        # pick a run
gh run view <run id>                                                 # its artifact name: prod-backup-<stamp>
gh run download <run id> -n prod-backup-<stamp> --dir ~/arcade-backup
gpg -d -o ~/arcade-backup/arcade.dump ~/arcade-backup/prod-backup-<stamp>.dump.gpg   # asks for BACKUP_PASSPHRASE
createdb arcade_from_backup
psql -d arcade_from_backup -c "drop schema public cascade"
pg_restore --no-owner --no-privileges --exit-on-error -d arcade_from_backup ~/arcade-backup/arcade.dump
psql -d arcade_from_backup -c "select name from players"
```

Delete the readable `arcade.dump` when done. Restoring into production
itself is a decision for a grown-up with Supabase open, never a script:
put the copy somewhere you can look first, as above.

If the Supabase project itself is lost, restore into a new one and sign in
there: each grown-up gets a new user id. Link them to their arcade again,
one line per grown-up (their id is in Authentication → Users):

```sql
update arcade_members set user_id = '<new user id>' where arcade_id = '<arcade id>' and user_id = '<old user id>';
```

Rehearsed 2026-12-04 on a copy of the family's data: the dump restored
with `--exit-on-error` into an empty database and every count (arcades,
players, plays, answers, ticket rows, the ticket total, migrations)
matched the source.

## Backup and restore

The database is the one thing that cannot be made again: it holds the
tickets a child has earned. `npm run db:backup`
(`scripts/db/backup-cli.mjs`; the logic is in `scripts/db/backup.mjs`,
ported from Lean Into It) runs `pg_dump -Fc` on the database
`DATABASE_URL` names (resolved like the other db scripts, so a linked
worktree without one refuses) into `backups/` at the checkout's root
(gitignored; `SCHOOLHOUSE_ARCADE_BACKUPS_DIR` puts them elsewhere). Files
are `<database>-<UTC stamp>.dump`, mode 0600; a `backups/` it creates is
0700. `backups/` is inside the checkout, so `git clean -fdx` or deleting the
checkout deletes every backup; `SCHOOLHOUSE_ARCADE_BACKUPS_DIR` moves them
elsewhere. It is read from the environment only, not from `.env.local`: set
it in your shell and, for the daily job, add it to the plist's
`EnvironmentVariables` too, or the job and `db:backup:status` will look in
different places.
`npm run db:backup:status` (no connection to the database, only its name
from `DATABASE_URL`, so a worktree without one refuses) prints the newest
backup's name, size and age, and exits 1 when there is none or the newest is
over 2 days old.

- The dump goes to a private `.partial` file and gets its real name only
  when `pg_dump` exits 0, so a failed dump never looks like a good one;
  partials over a day old (crashed runs) are removed.
- The newest 14 are kept. Pruning touches only that database's own
  `<database>-<stamp>.dump` files, never the one just written; a backup
  stamped in the future (a clock ahead) is warned about.
- A password in the URL travels in `PGPASSWORD`, never in `pg_dump`'s
  arguments, and the printed URL is redacted.
- `pg_dump` is looked for on `PATH`, then in the Homebrew PostgreSQL
  directories (a launchd job's `PATH` is minimal); it uses one whose major
  version matches the server's, else the lowest newer one, never an older.

There is no restore script on purpose: a restore that picks its own target
is how a real database gets overwritten. Restore into a database you name,
and look before using it:

```sh
createdb schoolhouse_arcade_restored
pg_restore --no-owner --exit-on-error -d schoolhouse_arcade_restored backups/<file>.dump
psql -d schoolhouse_arcade_restored -c "select count(*) from players"
```

Then stop the app, and either point `DATABASE_URL` at it (in `.env.local`)
or swap names (`alter database schoolhouse_arcade rename to
schoolhouse_arcade_old;` and the restored one to `schoolhouse_arcade`, from
`psql -d postgres`), and start it again. The dump carries the migration
record, so the restored database is exactly as current as the one it came
from; the boot check says whether this checkout has migrations it lacks,
and `npm run db:migrate` (with that `DATABASE_URL`) adds them. With
`--no-owner` the tables belong to whoever ran `pg_restore`, so restore as
the role the app connects as.

### Daily backup on the Mac (retired 2026-12-04)

The family plays on the hosted arcade now, and its backups are the nightly
`.github/workflows/backup.yml` ("Backups of the hosted arcade", above). The
Mac's own daily job (`macos/com.schoolhousearcade.db-backup.plist.template`,
03:30 local time) was unloaded and its plist removed from
`~/Library/LaunchAgents`. The Mac's database and the dumps already in
`backups/` are left as they were, as a safety copy; nothing adds to them.

`npm run db:backup` still works by hand on a development database, and
`npm run db:backup:plist -- <path>` still writes the plist from the
template, should a local job ever be wanted again:

```sh
npm run db:backup:plist -- ~/Library/LaunchAgents/com.schoolhousearcade.db-backup.plist
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.schoolhousearcade.db-backup.plist
# to stop it: launchctl bootout "gui/$(id -u)/com.schoolhousearcade.db-backup"
```

## Tests

`npm test` needs no Postgres server. `freshDb()` (`scripts/tests/testdb.mjs`)
gives each test its own in-process PGlite with the real migrations applied.
