# Schoolhouse Arcade — PRD

A **retro coin-op arcade of small learning games** for a first-grader and
the grown-up playing alongside. Each cabinet is one standalone game that
drills one idea until recall is fast. Playing earns **tickets** and
**badges**, and a grown-up trades those for **real prizes** (an ice cream, a
candy, a new video game). The list of cabinets is meant to grow; the first
is **Comet Cards**, addition and subtraction flashcards against the clock,
and the second is **Sound Machine**, letter sounds and sounding out short
words (build a word, read one, or split one into its sounds), with nothing
timed, and the third is **Rhyme Time**, hearing which words rhyme, from
pictures and voices alone. The fourth is **Sight Word Sprint**, knowing the
commonest words on sight (the, said, where): hear one, tap it among four.
The fifth is **Word Families**, seeing that one ending makes many words
(cat, bat, hat): the ending stays, and the first sound is added.

The name nods to the Saturday-morning idea that a lesson can be something
you want to sit through. Everything in the app (names, characters, art,
sounds) is original.

Decided 2026-11-23/24 in the intake interview (12 questions in three rounds;
all answers below are final for v1):

| Decision | Choice |
|---|---|
| Devices | **Touch and keyboard.** A big on-screen arcade keypad that also listens to the number keys, so the same game works on an iPad, a phone and a laptop |
| Answering | **Both, as a skill setting.** *Easy* shows four answer buttons (recognition); *Arcade* is the number pad (recall). Separate high score tables per skill, and Arcade pays double tickets |
| Game modes | All four in v1: **Blitz** (60 seconds, as many cards as possible, combo multiplier), **Sprint** (a deck of 20, fastest time wins), **Survival** (each card has its own shrinking countdown, three lives), **Practice** (no clock, no scores) |
| Fact range | **A level ladder**, unlocked by mastery: add within 5, add within 10, take away within 10, mixed within 10, then both numbers 0–10 with sums to 20. Subtraction never goes below zero |
| Mistakes | **Show the answer, and the card returns.** The right answer flashes, the combo resets, the fact comes back later in the round and more often in later games until it sticks. No other penalty, except in Survival where it costs a life |
| Prizes | **Tickets and mastery badges.** Every game pays tickets, spent at a Prize Counter on small prizes the grown-up prices. Big prizes are locked behind mastery badges as well, so they cannot be ground out by volume alone |
| Players | **Profiles with avatars.** A "Who is playing?" screen; each player picks a pixel character, its colour, and a name. Tickets, badges and unlocks are per player; the high score tables show everyone |
| Theme | Space and aliens, dinosaurs, robots, monsters: **all four**, as the cast of avatars, since joined by a wizard, a dragon, a ghost, a rocket, a cat, an owl, a frog and a cupcake (twelve, in rows of four), each in six colours. The first game is the space one |
| Hosting | **Mac server and Postgres**, the shape of Lingo Dojo and Lean Into It. The tablet reaches the Mac over home Wi-Fi; scores are shared across devices; it works when the Mac is on and at home |
| Artwork | **Pixel sprites drawn in code** (`web/src/sprites/art.ts`): small character grids with palettes. Nothing downloaded, nothing to license. `docs/ART.md` says how to swap in made art later |
| Look | **Neon CRT cabinet.** Early-80s coin-op: black glass, scanlines and glow, cyan / magenta / yellow, chunky pixel type, a title screen that says *press start* |
| Stack | Match Lean Into It: React 19 + Vite 8 + TS strict, Vite middleware API behind `wrap()`, Tailwind 4, oxlint, `node --test`, beads (prefix `arc`); **port 38900** |
| Repo | **Public** (decided 2026-12-04), `github.com/scalefreegan/schoolhouse-arcade`, **AGPL-3.0-only**. Nothing about the family goes in the repo, its issues, PRs or CI logs: tests use made-up names; backups are encrypted |

## v2: the hosted arcade

Decided 2026-12-04, after a first-grade teacher asked to use it with a
class. Being built (beads epic `arc-vhp`); until it ships, the Mac server
above is what runs. These replace the v1 rows for Hosting and Players and
the first Non-goal; everything else stands.

| Decision | Choice |
|---|---|
| Hosting | **Vercel and Supabase.** Vercel serves the built app and runs the API as one function over the same route handlers. Supabase holds the Postgres database and the sign-in. A push to `main` migrates the database and then deploys; every pull request gets a preview that saves nothing. No staging database for now (Supabase's free plan has two projects); a change to the schema is first tried on a copy restored from the nightly backup. Not a long-running server, and not the Mac behind a tunnel |
| The Mac | **Retired 2026-12-04, once the family had moved.** The family's players, plays, stars, tickets, badges, prizes and hand-overs are copied into a household arcade, checked player by player, and then the Mac's server, Dock app and backup job were turned off; its database stays as a safety copy |
| Accounts | **An account is an arcade**: a family or a group (a class is a group), with its own players, prizes, grown-up PIN and high score tables. Making one asks only its name, and a tick from the grown-up: "I'm an adult." (when is kept). No separate kind for a class. Nothing is shared or shown between arcades |
| Who signs in | **Grown-ups only**, with Google or a code or link sent by email. Not Apple (it needs a paid developer account), and not Microsoft (decided against, 2026-12-05: Google and email cover it). Google's own button on our page (Supabase's ID-token sign-in), so Google's screen names the arcade's site, never `<project>.supabase.co`. The arcade has its own domain. A second grown-up (a parent, a co-teacher) joins by an invite |
| Children | **Never sign in.** A child is a first name or a nickname and a character in a grown-up's arcade: no email, no password, no account |
| Devices | **A grown-up signs the device in once**; it stays signed in, and a child picks their character on "Who is playing?" as before. Signing out is behind the PIN. In a class the teacher signs in each tablet. No class join code for home devices (not now) |
| The PIN | **Stays, one per arcade**, as the lock on a shared device for what costs real money. The arcade's owner sets the first one just after making the arcade |
| Guest | **Play without signing in, and nothing is kept**: any cabinet, worked out in the browser, no tickets, badges or prizes |
| Privacy | **Keep almost nothing about a child**, no analytics, no ads. A privacy policy and terms; whoever makes an arcade ticks "I'm an adult"; a grown-up can export or delete the whole arcade |

## Vocabulary

| Word | Meaning |
|---|---|
| **Cabinet** | One game on the arcade floor. Listed in `web/shared/games.ts` |
| **Player** | A row picked on the "Who is playing?" screen: a name, an avatar and its colour. No logins |
| **Avatar** | The pixel character a player is, in one of its colours (`web/shared/avatars.ts`). The first colour is the character's own look |
| **Fact** | What a game asks: one sum, written `7+5` or `10-2`, in Comet Cards; one word, `chick`, in Sound Machine and Rhyme Time (there, the word a question is about); one sight word, `said`, in Sight Word Sprint; one word of a family, `bat`, in Word Families. The unit everything is counted in |
| **Sound** | One spoken sound (a phoneme): the k of cat, kick and duck is one sound |
| **Tile** | The letter or letters that write one sound: `c`, `a`, `ch`, `ck`. A digraph is one tile |
| **Card** | A fact shown to be answered |
| **Level** | A set of facts (add within 5, …). Levels unlock in order |
| **Mode** | How a round is played: in Comet Cards how it is timed (Blitz, Sprint, Survival, Practice); in Sound Machine which game (Build it, Read it, Split it); in Rhyme Time Find it or Odd one out; Sight Word Sprint has one, Hear it; Word Families has one, Build it |
| **Word family** | In Word Families, the words that share an ending as it is spelled: cat, bat and hat are the family `at`. The ending is shown; the first sound is the answer |
| **Rhyme family** | In Rhyme Time, words whose vowel and what follows it sound the same: cat, hat, chat and bat are the family `a-t`. Kept as data, never guessed from spelling |
| **Gem** | In Split it, one sound of a word split right. Shown during the round and on its results only; never stored |
| **Skill** | How hard a round is: in Comet Cards Easy (four choices) or Arcade (number pad); in Sound Machine and Rhyme Time how many pictures or tiles there are, and how alike; in Sight Word Sprint whether the other words look like the word; in Word Families how many tiles are in the tray, and whether any sound like the answer |
| **Sight word** | A short, very common word a reader has to know at a glance, most of them not explained by the letter sounds: the, of, said, where |
| **Play** | One finished round: a player, a level, a mode, a skill, and every answer in it |
| **Combo** | Right answers in a row. Raises the points per card |
| **Star** | A level's mastery mark, 0 to 3 |
| **Ticket** | The arcade's currency, earned by playing |
| **Badge** | A mastery achievement, earned once |
| **Prize** | A real-world reward with a ticket price and sometimes a badge it needs |
| **Grown-up area** | The PIN-locked screens where prizes are set and handed over |
| **Arcade** | (v2) One account: a family or a group, with its own players, prizes, PIN and high scores |
| **Member** | (v2) A grown-up who can sign a device in to an arcade: its owner, or one invited |
| **Guest** | (v2) Someone playing without a signed-in arcade. Nothing they play is kept |

## User flow

1. **Title screen.** The marquee, the cast, *press start*. A tap or any key.
2. **Who is playing?** Pick a player, or join with a character, a colour and
   a name. The colours are the character itself, once in each. A
   device remembers its player, so next time start goes to the floor.
3. **The floor.** Every cabinet. Pick one.
4. **Comet Cards: set up.** Pick a level (locked ones are shown dark), a mode
   and a skill. Each level shows its stars and the player's best.
5. **Play.** One card at a time, large. Answer on the pad or the keys. Right:
   the card zaps away, the combo climbs. Wrong: the right answer shows for a
   moment and the clock waits.
6. **Results.** Score, right and wrong, best combo, tickets earned (counted
   up one by one), any new star or badge, and where the play landed on the
   high score table. Play again, or change the set-up.
7. **Prize Counter.** Tickets and badges against the prize list. Picking a
   prize asks for a grown-up, who enters the PIN to hand it over.

## Comet Cards

### Levels

| Level | Facts | Count |
|---|---|---|
| 1 Add to 5 | `a+b`, sum ≤ 5 | 21 |
| 2 Add to 10 | `a+b`, sum ≤ 10 | 66 |
| 3 Take away | `a-b`, a ≤ 10, result ≥ 0 | 66 |
| 4 Mix to 10 | levels 2 and 3 together | 132 |
| 5 Big sums | `a+b` with a, b ≤ 10 (sums to 20) and the matching take-aways | 242 |

Level 1 is open. Each next level opens when the one before it has a star. A
grown-up can open any level from the grown-up area.

### Modes

| Mode | Ends when | Ranked by |
|---|---|---|
| Blitz | 60 seconds of card time are used | score, high first |
| Sprint | 20 cards are answered right | time, low first; a wrong answer adds 3 seconds and the card returns |
| Survival | three lives are gone (a wrong answer or a card timing out) | score, high first |
| Practice | 15 cards are answered | not ranked |

The clock counts only the time a card is waiting for an answer. It stops
while a missed card's answer is shown, so reading it costs nothing. An
answer is never counted as taking less than 250 ms (nobody reads a card and
answers faster), so a round of instant answers still uses up its clock; this
bounds a forged play, it does not make a time trustworthy.

The server keeps a clock of its own for each round: it is started (on the
Mac) before the countdown, and a play whose cards claim more time than the
whole round took is not saved. A real round always takes longer than its
cards: the countdown, each answer shown and the pause before the results are
never counted. A round cannot start without the Mac (the screen says "No
signal" and offers Try again, before anything is played), and one player's
rounds are saved one after another: a round is refused if another round of
the same player was saved while it was played. This makes a hand-made play
wait out the time it claims; it still does not make a card's time
trustworthy.

Survival's countdown per card starts at 10 seconds and loses 0.3 seconds for
every right answer, down to 2.5.

### Scoring

A right answer scores 100 × the combo multiplier, plus 50 if it took under 2
seconds. The multiplier is ×1 for the first two right answers in a row, ×2
from the 3rd, ×3 from the 6th, ×4 from the 10th and ×5 from the 15th. A wrong
answer scores nothing and resets the combo.

The server replays the answers through the same rules
(`web/shared/comet/rules.ts`) and stores what it computes; the score the
browser showed is never trusted.

### The sky

Decided 2026-12-05, a scene for every cabinet. Under the clock is a strip
of sky: the player's own character rides a comet. The comet's tail is the
combo, a piece for each right answer in a row up to fifteen (`tailOf()`),
dim until the combo multiplies and yellow from then on, brighter at x3 and
over. The stars go by faster as the multiplier steps up. A right answer is
a hop and four sparks, over in a third of a second: a right card is only
shown for `PACE.right`, and the sky holds nothing up. A miss ends the combo,
so the tail is gone and the stars slow; the comet flies on and the score
keeps what it has. The stars stop for the countdown, the pause box and the
end. It is only something to see: nothing is scored, paid or stored from
it, and it is still when the device asks for reduced motion. A screen under
688 px tall has no room for it and leaves it out.

**The blast-off** (asked for 2026-12-05): when a round ends, however it
ends, the comet leaves the sky and flies once round the whole screen and
away, its tail the round's best combo. It takes about two seconds, and the
pause before the results (`PACE.done`, 2.2 s, was 1.1 s) is that long so it
can be watched: the one place a scene sets a wait, and after the last card,
not between cards. It takes no taps and is on every screen size.
Where the device asks for reduced motion it is not drawn and the comet
stays in the sky.

### Which card comes next

Not uniform. A fact the player has missed recently is five times as likely
as one they have down; a fact never seen is three times as likely; a slow
one twice. No fact repeats within three cards. A card missed in this round
is put back four cards later.

### Stars

- ★ One timed round (Blitz, Sprint or Survival) with at least 15 right and at
  least 85% right, on either skill.
- ★★ The same on Arcade skill.
- ★★★ A Blitz on Arcade skill with at least 25 right and at least 95% right.

### Easy skill's choices

Four buttons: the answer and three wrong ones chosen to be tempting (one
off, two off, and the answer to the opposite operation when it fits), never
below 0, never repeated, in random order.

## Sound Machine

A machine that builds words out of sound tiles. Decided 2026-11-24 by the
grown-up: one cabinet, two ways to play, no clock anywhere, real spoken
sounds, and a different kind of game from Comet Cards. A third way to play,
Split it, was added on 2026-11-25 after the classroom activity it copies (see
a word, pull out its sounds, a gem on each).

### Three games

| Game (mode id) | The player | The answer |
|---|---|---|
| **Build it** (`build`) | sees a picture and hears its word, then puts sound tiles into boxes in order, one sound a box, and pulls the lever | the tiles, in order (`ch-i-ck`) |
| **Read it** (`read`) | sees the word, a button under each sound to hear it, sounds it out, and picks its picture | the word picked |
| **Split it** (`gems`) | sees the word as plain letters joined in one block, with its picture, and hears it; taps between letters to cut it where one sound ends and the next begins (a tap again joins them), and pulls the lever | the letters as cut (`sh\|i\|p`) |

A digraph is one tile and one box. In Build, pressing a tile says its sound
and puts it in the next empty box; pressing a box says it and takes it back
out; a button says the whole word again, and the snail beside it says it
slowly (one word still, the way a teacher says it for a child); the lever
does nothing until every box is full. In Read, pressing a sound says it,
and the blend button says the sounds one at a time, takes a breath, and
says them again run together. **Read never says the whole word before the
answer**, plain or slow: hearing it would be the answer. Both buttons
appear once it is answered.

In Split, the point is that sh, ch, ck and th are one sound each: "ship" is
four letters and three sounds. The word comes up whole and is said (as in
Build: the question is where its sounds part, and its picture names it
anyway). A letter is not a button and nothing says a piece before the
answer, since a piece with no sound would give the answer away. A tap on
either half of a letter goes to the gap on that side, so the gaps are easy
to hit with a finger. The lever does nothing until the word has been cut at
least once. Right: a gem drops on each piece as its sound is said, the
word is said whole, and the gems fly into the round's tray. Wrong: the cut
tried is crossed out above, the right pieces are shown in the game's cyan
and sounded out the same way, and no gem is taken from the tray.

On Easy the gems set in the slots while cutting (added 2026-12) are the
answer so far, not gems won: a right answer sends the word's gems to the
tray as before, and a wrong one takes nothing from it.

**Gems are for the round only.** Each sound of a word split right is one
gem (three a word). They fill the tray during the round and are counted on
the results, where they stand for the same right words as the score, the
stars and the tickets: they are not paid on top, and they are not stored.

A sound on its own is said the way a teacher models it: one that can be
held is held ("mmmm", "ssss", a long open "a"), and one that cannot (b, d,
g, p, t, k, ch) is one clear burst with no "uh" hung on a quiet one.

One try a word. In every game the word is then said sound by sound,
unhurried, and whole. After a right answer the next word comes by itself when that has
been said. A wrong one shows the right one (the word built in the boxes
with the try crossed out above it, the right picture lit, or the right
pieces with the cut tried crossed out above them); the next word
comes when the player presses the arrow, which lights when the word has
been said. A new word always stops whatever was being said of the last.
Nothing earned is ever taken away.

**The line** (decided 2026-12-05, a scene for every cabinet): the player's
own character stands at the machine, and each word of the round rolls out
on a belt beside it, newest first, as its picture. In Read it the belt
carries a book for each word instead: there the pictures are the choices,
and a picture already on the belt could be crossed off a later question
without reading. A word made right is lit, and the character jumps and the
machine hops; a word the machine
had to show is its outline, so a miss still leaves something and takes
nothing away. The oldest roll off the end. The line is across the top in
Read it and Split it, and over the picture in Build it, which has no room
across the top. A phone's Build it, and any screen under 688 px tall, has
no room for it at all and leaves it out: the game comes first. It is only
something to see: nothing is scored, paid or stored from it, it adds no
wait, and it is still when the device asks for reduced motion.

### Levels

Every word is three sounds: a consonant, a short vowel, a consonant, where a
digraph counts as one consonant. No blends, no long vowels, no silent
letters, no x, no doubled letters, and th is always the quiet one of *bath*.
A level's words need only what it and the levels before it teach, and each
has a picture a six-year-old can name.

| Level | Its words |
|---|---|
| 1 3 sounds (`cvc`) | cat hat bed web pig pin dog log sun bug cup |
| 2 ch | chip chin chop chat rich |
| 3 ck | duck sock rock lock kick neck sack lick |
| 4 sh | ship shop shed fish dish cash |
| 5 th | bath moth path math thin thick |
| 6 Mix | every word of levels 2 to 5, and chick check shock |

Level 1 is open; a star on a level opens the next; a grown-up can open any.

**A round is eight different words.** It takes as many of the level's own
words as it can hold and, where a level has fewer than eight (ch has five,
sh and th six), fills up with words from the levels before, so ch is
practised beside the c and h it is mistaken for. Which words come up leans
towards the ones the player has missed lately (five times as likely as a
word they know) and the ones never seen (three times).

### Skills

| Skill | Build it | Read it | Split it |
|---|---|---|---|
| Easy | exactly the tiles the word needs, mixed up | three pictures | a gem slot for each of the word's sounds, as a hint: a gem goes in a slot for each piece as the word is cut (none while it is whole), and the word takes no more cuts than fill them (a cut joined makes room again). The lever still takes fewer pieces, and the wrong ones |
| Arcade | up to three more tiles that tempt: another vowel, a consonant that looks or sounds like one of the word's, and, once ck is taught, another spelling of its k sound | four pictures, the wrong ones starting or ending with the same sound where the level has any | no slots |

Split's lever does not wait on Easy for as many pieces as there are slots:
a three-letter word has only one way into three pieces, so that would make
every one of them right.

A level never offers a digraph it has not taught. Two pictures that could
be taken for each other (a bug and a moth, a shop and a shed) are never
offered together. Build is judged on spelling: `d-u-k` sounds right and is
not how duck is written.

### Scoring and stars

A right word scores 100, and 20 more for each right word before it in a row.
All three games rank by score, with a table for each level, game and skill
(Split's tables are its own). A finished round earns ★ for 5 right, ★★ for
7, ★★★ for all 8, on either skill and in any of the three games: a level's
stars are the level's, so a star won in Split opens the next level as one
won in Build does, and the Sound Machine badges count it the same. Split
adds no badge of its own. Tickets: one a right word on Easy, two on Arcade,
and the arcade's own bonuses.

The server judges every answer from what is posted (the word, and the word
picked, the tiles placed or the letters as cut) with
`web/shared/soundmachine/rules.ts`; a verdict or a number from the browser
is not read. It refuses a word the level does not hold, a word twice in a
round, more than eight, more old words than the level leaves room for, and
an answer that is not a word (Read), not a box-full of tiles (Build) or not
the word's own letters cut into pieces (Split). Split's answer is stored as
text, like the others (`answers.given_text`).

There is no clock for the player. The time a word waited is kept, to be
looked at, and counted as at least one second, so that the server's round
clock means the same here as in Comet Cards: a hand-made round has to wait
the eight seconds it claims. A real round always takes longer than its
words, because each answer stays up (1.7 seconds when right, at least 1.4
when wrong) before the next word can come. Split keeps the same times.

### Speech

Every sound and every word is a recorded clip, made ahead of time by
`npm run speech:build` (Azure text-to-speech, one voice) and served by the
Mac as a static file: the game calls nowhere outside the house and needs no
key to run. A word has two clips, plain and slow. A round's clips are
fetched before it starts, and none is waited on for more than eight
seconds. Build cannot ask a word it cannot say, so a Build round does not
start without its words' clips (the screen says so, with a way back and a
way to try again); any other clip that will not come is left out, and that
tile or button is silent. The game needs sound: with the sound switch off
it says so and offers to turn it on rather than start in silence, from the
set-up screen and from Play again alike, and a round in which the sound is
switched off stops and says the same. *Grown-ups → Sound check* plays
every sound and every word, plain and slow, so the pronunciation can be
listened through in one place.

## Rhyme Time

A jukebox that plays words, and the player listens for the rhyme. Added
2026-11-25: a third cabinet for the skill that comes before sounding out,
hearing that cat and hat end the same. It is built like Sound Machine's
Read it (pictures, voices, a lever, no clock), and it reuses Sound
Machine's words, pictures and clips, with sixteen words of its own.

### Two games

| Game (mode id) | The player | The answer |
|---|---|---|
| **Find it** (`find`) | sees a picture and hears its word, then hears each picture to pick from, and picks the one that rhymes | the question and the picture picked (`cat>hat\|pin\|dog=hat`) |
| **Odd one out** (`odd`) | sees three pictures and hears each; two rhyme, and the player picks the one that does not | the question and the picture picked (`cat\|hat\|pin=pin`) |

**Before the answer it is pictures and voices only.** A written word would
let the letters find the rhyme (and the letters of a rhyme do not always
match: sock and lock do, but the game is about the ear). Pressing a picture
says its word and makes it the player's choice (magenta); pressing another
changes the choice; the lever does nothing until one is chosen. In Find it
the word to rhyme with stays on the left (on top, on a narrow screen), and
pressing it says it again. When a question comes up its words are said in
turn, each picture glowing as it is said, once (again after a pause). A
picture pressed before that begins (before any of it has sounded) is said
first, and the question right after it (or 2.5 seconds after the last such
press at most, should its clip not end: pressing again and again holds the
question back, each press heard out first); pressing a picture while the
question is being said stops it there.

One try a question. Then the words are written under their pictures, lower
case, with the ending they share lit in the game's cyan (c**at**, h**at**),
and the rhyme is said: the word and its rhyme (Find it), or the pair and
then the odd one (Odd one out). Right: the picture is lit green and the next
question comes by itself once the words have been said. Wrong: the try is
marked red, the right picture is lit green (and in Odd one out the pair is
shown in cyan), and the arrow lights once the words have been said. Neither
waits on a clip for more than six seconds. Nothing earned is taken away.

**The stage** (decided 2026-12-05, a scene for every cabinet) runs across
the top: the jukebox, the player's own character and eight lights. A rhyme
found plays a few notes from the jukebox, turns a light on (yellow, one for
each rhyme found) and the character dances: a sway for the first in a row,
then a bop, a twirl, a spin, a star jump, and twirl, spin and star again as
the run goes on (`danceOf()`). A miss has no dance and puts no light out.
It is only something to see: nothing is scored, paid or stored from it, it
adds no wait (a dance is shorter than the time a right answer is shown),
and it is still when the device asks for reduced motion. On a small or
short screen the stage is lower, and on a phone the word's picture in Find
it is a little smaller to make room. A short phone has no room for the
stage over Find it's word and pictures, and leaves it out there.

### Words and rhymes

Every word is three sounds, as in Sound Machine: all 39 of its words, and
bat van fan pan cap map wig hen pen ten net jet mop mug rug bun, added so
the families are bigger (van and jet bring the two sounds Sound Machine has
no tile for). Two words rhyme when their vowel and last sound are the same
sound (sock, lock, rock and shock are one family: c, k and ck are one
sound); that is data in `web/shared/rhymetime/words.ts`, never a guess from
the spelling.

Kept out of each other's questions:

- **Doubtful rhymes.** Many American speakers say pin and pen alike, so the
  `i-n` and `e-n` families never stand in one question: a wrong answer
  there would be right to the ear that hears it.
- **Lookalike pictures.** Sound Machine's pairs, and a cap and a hat, a mug
  and a cup, a net and a web, a pen and a pin, a hen and a chick, a map and
  a path, the number ten and the sum, a bun and a chip, a bat and a moth, a
  hen and a duck.

### Levels

| Level | Its words |
|---|---|
| 1 a i (`a-i`) | cat hat chat bat · van fan pan · cap map · pin chin thin · pig wig · chip ship |
| 2 o e u (`o-e-u`) | dog log · chop shop mop · bed shed · hen pen ten · net jet · web · bug mug rug · sun bun · cup |
| 3 ck sh th (`ck-sh-th`) | rock sock lock shock · kick lick chick thick · neck check · fish dish · bath path math · sack cash rich duck moth |
| 4 Mix (`mix`) | every word |

A question is about a word with a rhyme on its level; a word without one
(web, cup, duck, …) is only ever a wrong picture. Level 1 is open; a star on
a level opens the next; a grown-up can open any.

**A round is eight questions about eight different words.** Which words
leans towards the ones the player has missed lately (five times as likely
as a word they know) and the ones never seen (three times), and a family is
not asked about twice while the level has one not yet asked. In Odd one out
a pair is never asked twice in a round.

### Skills

| Skill | Find it | Odd one out |
|---|---|---|
| Easy | three pictures; the two wrong ones share no sound in the same place with the word (not the first sound, the vowel or the last sound) | three pictures; the odd one shares no sound in the same place with either of the pair |
| Arcade | four pictures; the wrong ones are near misses where the level has them (the same first sound as the word, or its vowel), and at least one always is when the level has a word that could be | three pictures; the odd one is a near miss (the same first sound as one of the pair, or their vowel) whenever the level has a word that could be |

In Find it, no two wrong pictures rhyme with each other, so there is one
answer and the others are not a second pair.

### Scoring and stars

As Sound Machine: a right answer scores 100, and 20 more for each right
answer before it in a row; a table for each level, game and skill; ★ for 5
right, ★★ for 7, ★★★ for all 8, in either game and on either skill; tickets
one a right answer on Easy, two on Arcade, and the arcade's own bonuses.
Two badges: Good Ear and Rhyme Champion (below). No per-level star badges,
to keep the Prize Counter's badge wall short.

The server judges every answer from the question and the pick
(`answers.given_text`), with `web/shared/rhymetime/rules.ts`. It refuses a
question about a word with no rhyme on the level, a word asked about twice,
a picture not on the level, a picture twice in a question, the wrong number
of pictures for the skill, lookalike pictures together, a doubtful rhyme,
a question with no single answer, an Easy question whose wrong pictures
(or odd one) share a sound in the same place with the word (or the pair),
an Arcade question with no near miss where the level had one to show (so an
Easy round cannot be sent as Arcade's, for its tickets or its table), an Odd
one out pair asked twice, and a pick that is not one of the pictures. Whether the pick is right is the server's
finding, not the browser's.

Nothing is timed for the player. As in Sound Machine, each question's time
is counted as at least one second and each answer stays up (1.7 seconds
right, at least 1.4 wrong) before the next can come, so the server's round
clock holds.

### Speech

A word Sound Machine has is said with Sound Machine's clip. Rhyme Time's
sixteen own words have one plain clip each, made by the same
`npm run speech:build` into `web/public/speech/rhyme-time/`. A round's
words are fetched before it starts, and a round does not start without them
(the pictures mean nothing unheard). Like Sound Machine it will not start,
or go on, with the sound switched off. *Grown-ups → Sound check* lists Rhyme
Time's own words after Sound Machine's.

## Sight Word Sprint

The fourth cabinet: the short, common words that the letter sounds do not
explain, known on sight. It pairs with Sound Machine, which teaches the
words that *can* be sounded out. A word is said; four words are written;
one tap on the word heard is the answer. A runner (the player's own
character) runs a trail across the top of the screen.

### One game, and the trail

There is one game, **Hear it** (`hear`). The word is said when it comes up
and again whenever the speaker is pressed. One try: a right answer lights
green and the next word comes by itself; a wrong one shows the right word,
says it, and waits for the arrow. Keys: 1 to 4 pick a word, Enter is the
arrow, Escape pauses.

**The more right in a row, the faster the runner goes.** The speed is the
run of right answers, from a jog (none) up to flat out (four or more), in
five steps shown as pips; the trees and the ground go by faster at each. A
miss is a jog again. Each right answer is also a trick as it lands: a jump
for the first in a row, then a higher leap, a spin in the air, a backflip,
and two turns for the fifth; after that spin, flip and double come round
again. A miss has no trick. The speed is only something to see: there is no clock,
nothing is scored on time, and a miss takes away no score, star or ticket.
With reduced motion the trail stands still and the pips alone show the
speed.

### Words and levels

Fifty words in five levels of ten, a trail in five stretches. A round asks
eight of its level's ten, leaning towards the ones the player has missed.
A star on a level opens the next.

| Level | Words |
|---|---|
| Meadow (`meadow`) | the I a to is you and we my go |
| Woods (`woods`) | of was are he she me no so do see |
| Creek (`creek`) | said have they with what for here come some like |
| Hills (`hills`) | where there were when who want look one does from |
| Summit (`summit`) | could would because people your very again any many put |

A word's id is its spelling. No two words in the game sound alike (to has
no two beside it, there no their, no no know): the word is asked by voice
alone. The other three words in a question come from the level and the
levels before it.

### Skills

Two words **look alike** when they start with the same letter (the, they,
there), end in the same two (where, there, here), or are one letter apart
(me, we). This is from the spelling on purpose: here the spelling is the
lesson.

- **Easy**: the three other words look nothing like the word (not alike,
  and not ending in the same letter either).
- **Arcade**: the other words are the ones that look like it, as many as
  there are, up to all three. Two tickets a right answer instead of one,
  and its own high score table.

The answer posted carries the question (`the|you|is|my=you`: the four
words as shown, then the pick), and the server refuses a question that
breaks its skill's rule, so an easier round is never taken as Arcade's: on
Arcade as many of the other words must look like the word as there are
such words to show, up to all three. (A word nothing looks like, such as
you or because, is the same question on both skills.)

### Scoring and stars

As Sound Machine: 100 for a right answer and 20 more for each right one
before it in a row; one, two and three stars at 5, 7 and 8 right of 8. A
word's time is counted as at least one second and each answer stays up
(1.2 seconds right, at least 1.4 wrong) before the next can come, so the
server's round clock holds.

### Speech

Each word has one plain clip, made by `npm run speech:build` into
`web/public/speech/sight-word-sprint/` (`sight-<word>.mp3`). A level's
ten clips are fetched before a round starts, and a round does not start
without them. Like Sound Machine it will not start, or go on, with the
sound switched off. The results list the words missed, each to hear again.
*Grown-ups → Sound check* lists the fifty words last.

## Word Families

A street of houses, one for each ending. Decided 2026-11-27: the ending
stays put (-at), a word is said, and the player adds the first sound from a
tray of tiles: cat, bat, hat, mat. Four words of one family in a row, then
four of another, so what stays the same and what changes is plain to see.
No clock anywhere.

### One game

| Game (mode id) | The player | The answer |
|---|---|---|
| **Build it** (`build`) | sees an empty box and the ending written after it, hears the word, and taps the tile it starts with | the tray as shown and the tile picked (`b\|c\|h\|m=c`) |

One tap is the answer; one try a word. The speaker button says the word
again as often as wanted. The answer is then sounded out the way a teacher
does it: the first sound, the ending, the word ("c", "at", "cat"), each lit
as it is said. After a right answer the next word comes by itself when that
has been said. A wrong one shows the right tile in the box and lit in the
tray, the one tried in red, and waits for the arrow, which lights when the
word has been sounded out. Nothing earned is ever taken away.

**The house** across the top has four rooms, one for each word of the
family being built. A word answered goes into the next room, its ending in
the game's cyan; one built right has a yellow frame. When the fifth word
comes the house is the second family's, and empty again. It is for the
round only: nothing is stored from it.

**The house is lived in** (decided 2026-12-05, the first of a scene for
every cabinet, after Sight Word Sprint's runner). It has a roof and a
chimney, and a garden with a plot before each room. The player's own
character walks the garden to the room of the word being asked and jumps
when the word is built. A word built grows a flower in its plot; a word
shown grows a sprout, so a miss still leaves something and takes nothing
away. The chimney puffs for each word built, and when all four rooms are
full the roof lights yellow, the chimney smokes and the character spins.
Then the second family's house arrives. It is only something to see:
nothing is scored, paid or stored from it, it adds no wait (it moves inside
the time an answer is already shown), and it is still when the device asks
for reduced motion.

A tile makes one sound, Sound Machine's: the vowels are short, c is hard,
th is the quiet one. The tray never holds two tiles of one sound (c and k):
it has k before e and i (kick) and c before a, o and u (cat), as spelling
does. Most of an Easy tray is the family's own first tiles, so the others
make real words too (bat, hat, mat) and only the one that was said is
right. A tile is never offered where it and the ending would spell a word
that should not be on a child's screen, or one said another way than its
tiles say (that, gin). The ch, sh and th tiles are in the trays of the ck
level and Mix only, whose words start with them.

### Levels

Every word is a first sound and an ending of a short vowel and one
consonant sound. Eighteen families, 110 words.

| Level | Its families |
|---|---|
| 1 a (`a`) | **-at** bat cat fat hat mat pat rat sat · **-an** can fan man pan ran tan · **-ap** cap map nap tap lap gap |
| 2 i (`i`) | **-ig** big dig fig pig wig · **-in** bin fin pin tin win · **-ip** dip hip lip rip sip tip |
| 3 o (`o`) | **-op** hop mop pop top cop · **-ot** cot dot hot pot got lot not · **-og** dog log fog hog |
| 4 e u (`e-u`) | **-et** net pet wet bet get let met set · **-en** hen pen ten men den · **-ed** bed red fed led · **-ug** bug hug mug rug tug dug · **-un** bun fun run sun |
| 5 ck (`ck`) | **-ack** back pack sack rack tack shack · **-eck** neck deck peck check · **-ick** kick lick pick sick thick chick · **-ock** rock sock lock dock shock |
| 6 Mix (`mix`) | every family, with the words that start with ch, sh or th: chat, chin thin shin, chip ship, chop shop, shot, shed |

A round is two of the level's families, four words of each. Which families
and which words lean towards the ones missed before, as in the other games.

### Skills

| Skill | The tray |
|---|---|
| **Easy** | 4 tiles. None sounds like the first sound of the word |
| **Arcade** | 6 tiles. Every tile whose sound is taken for the word's first sound is there: b with p and d, d with t, g with c or k, m with n, f with th, s with sh and th, sh with ch, r with w and l |

Arcade pays two tickets a right answer and has its own high score tables,
so the server refuses a tray that is not Arcade's: six tiles, with every
sound-alike that may stand before the ending. It refuses an Easy tray with
a sound-alike in it, any tray with a tile that may not stand there, and
answers that are not a round's: two families, up to four words of each,
one family after the other.

### Scoring

Sound Machine's, exactly: 100 a right answer and 20 more for each right one
before it in a row; stars at 5, 7 and 8 right of 8. A word's time is counted
as at least one second and each answer stays up (1.3 seconds right, at
least 1.4 wrong) before the next can come, so the server's round clock
holds.

### Speech

A word Sound Machine or Rhyme Time already says is said with that game's
clip (42 of the 110). The other 68, and the eighteen endings
(`rime-<ending>.mp3`), are made by `npm run speech:build` into
`web/public/speech/word-families/`. A first sound is Sound Machine's clip of
it. A level's word clips are fetched before a round starts, and a round
does not start without them; like the other sound games it will not start,
or go on, with the sound switched off. The results list the words missed,
each to hear again. *Grown-ups → Sound check* lists the endings and the 68
words last.

## Spelling Hive

Asked for and decided 2026-12-05. The one cabinet whose words are not the
arcade's: a grown-up types the week's spelling list, and the game teaches
those words. It is being built in five steps; what is live so far is
marked.

### The list (live)

A grown-up types it in Grown-ups, Spelling, behind the PIN: 3 to 20 words
for one player, each 2 to 12 lower-case letters (no capitals, spaces or
apostrophes yet), each with an optional sentence of up to 80 characters
("Their dog is big."). Words can be pasted in a lump; a sheet's numbering
is dropped. The same list can be given to several players at once: a list
is a player's own, so siblings may differ and a class can share.

A list has a **name** (decided 2026-12-06), up to 40 characters. Left
empty, a new list is numbered in the order the player was given them:
"Spelling List 1", "Spelling List 2". A list put right in place keeps its
name, and a name cleared there is numbered again; *Save as a new week*
under the old name is numbered afresh; anyone else given the list is
numbered in their own order unless a name was typed.

A list can be **shared by link** (decided 2026-12-06), with a grown-up of
any other arcade: *Share* on a player's list gives a link to send. Opened
signed in, it takes the other grown-up to Grown-ups, where (behind their
PIN) they see the list's name, words and sentences and pick which of their
players get it; a link can also be pasted there. They get a copy as the
list is then: later changes to either do not reach the other, and opening
the link again gives the list as it is now. Nothing about the player, the
arcade or the grown-up goes with it. *Stop sharing* makes the link lead
nowhere, and a link ends by itself when its list stops being the one in
use (a new week, the player retired): a new week's list is shared afresh. A copy costs nothing of the voice: words are the whole site's and
the sentences' recordings are copied.

A word is a **core word** or a **trick word**, as a school's sheet has them
(decided 2026-12-06): a core word follows the week's pattern, a trick word
does not sound out and is learned by heart. Each kind is typed in its own
group, and the list and the newest Test's results are read a group at a
time ("4 of 5 core words, 1 of 1 trick words right"). It is a label only:
both kinds climb the same ladder in the same rounds, and a trick word has a
small mark ("Trick word") on the child's screen. A list from before is all
core words.

*Save changes* puts the list in use right in place. *Save as a new week*
retires it and starts another; a retired list is kept, for review. A word's
place on the ladder is kept by player and word, not by list, so a word that
comes back has not been forgotten.

Behind the PIN because saving costs a little (the voice) and because a
list is what a child is paid for spelling.

### The voice (live)

A word is asked by voice, so every list must be sayable. When a list is
saved, each word and sentence the arcade has not had said before is sent to
the voice the other games were recorded with, and the list is kept only if
all of them came back (`docs/DATA.md`). A word is said, then its sentence
if it has one, then the word again, as a teacher gives a test; that is what
tells there from their. Only what the grown-up typed is sent, so a list
should hold no child's name. An arcade may have 150 new clips made in a
day, and the whole site 1000 (more than one grown-up's five arcades can reach).

Nothing is recorded twice (decided 2026-12-06): a plain word is said once
for the whole site and kept for good, whichever arcade first typed it, so a
word that comes back, or that another family's list has, costs nothing. A
sentence is its arcade's own, and goes when no list of the arcade says it.
(A button to record a word again was asked for and not built: the voice
gives the same sound for the same letters, so it would change nothing.)

A grown-up can hear a word before the list is saved (decided 2026-12-06):
a row's speaker has that word, and its sentence, said by the same voice
then and there. It is the clip the save would make, kept and counted in the
same daily count, so nothing is made twice; one that no list comes to say is
dropped at the arcade's next save. In a saved list, pressing a word says it.

Decided against: the device's own voice (robotic, and different on every
device), a grown-up recording each word (a chore, and it would keep a
voice), and asking the child to say the word (speech recognition is poor
with six-year-olds, and on an iPad it sends the child's voice away).

### The ladder (live)

There is one Practice button. Every word climbs its own ladder, a rung for
each time it is spelled right, and steps down one for a miss:

1. **Copy it**: the word is shown and said; build it from letter tiles
   (its own letters and two more).
2. **Fill it**: some letters are missing (one, two or three, by the word's
   length); tap them in from the missing ones and two more.
3. **Fix it**: the word's own letters are mixed up; put them in order.
4. **Look, then type**: the word is shown and said, a bar under it runs
   down for a few seconds (two, and a quarter more for each letter), then
   the word is gone and is typed from memory. A letter typed hides it at
   once, and it does not come back. (Added 2026-12: words already at
   "Spell it" or full stayed there. A word on this rung may also be asked
   as "Spell it", the harder ask: a screen loaded before the rung was added
   does, and its round is taken.)
5. **Spell it**: hear it, and type it with nothing shown, on a keyboard
   laid out as keyboards are. This is the test.

A round is up to eight of the list's words (all of a shorter list), each
at its own rung, so an easy word is typed from hearing by Tuesday and a
hard one is helped for longer. A word still climbing is asked before one
at the top; a hive that is full is still played, every word typed. One try
a word: tiles go to the first empty place and a tap takes one back, then
OK. After a miss the word is shown spelled right, with what was made under
it, and said. Each letter put in the word (a tile tapped, a key pressed) is
said by its name, as a word is spelled aloud, and then by its sound:
"double-u, w". Before OK two buttons say back what has been made, each
place lit as it is said: one by the letters' names, one by their sounds, one
at a time. A name is true in any word; a sound is not (the gh of night,
every letter of their), and a list is any word a grown-up types. So a sound
is the letter's usual one (short vowels, hard c and g, as in Sound Machine),
and ch, ck, sh, th and qu are said as one sound where the two letters stand
together (typing h after s says "aitch, sh"). It is a help for sounding
out and is wrong for a trick word; none of it says whether a letter is the
right one. The sounds are never run together into a word, and what a child
typed is never sent to a voice: a misspelling has no recording, and the
arcade calls nowhere from a child's screen. (Names added 2026-12; sounds
and the two buttons decided with the family the same month.)

The server judges each answer against the player's own list (what was made
is the word, or it is not) and moves the rungs in the play's own
transaction: right is the rung above the one it was asked on, never down;
typed right from hearing is the top from anywhere; a miss is one rung
down. A step down is the one thing a miss costs here, and it was chosen:
tickets, stars and badges are never taken back. The rung is the server's
to say: a word asked above the rung it stands on is refused, since the
rung decides the pay and the climb (a lower one is let be). A list changed
by a grown-up while a round of it is being played costs that round: it is
judged against the list in use when it arrives, and says so.

Nothing is timed. A right answer pays 1 ticket with help on the screen and
2 typed from hearing; stars are for a whole round (all right three, nearly
all two, most one). There is no high score table: no two players have the
same words.

### The hive (live)

The scene: a comb with a cell for each word, a band of honey for each rung
climbed, tended by the player's own character. A word typed right from
hearing it has a full cell. The set-up screen shows the whole list as a
comb, each word under its cell; a round shows its own words' cells along
the top (left out on a short screen). Only something to see.

With no list the cabinet says to ask a grown-up, and does not start. It
needs sound.

### The Test (live)

Any time, from the same set-up screen: every word of the list (up to
twenty), by chance, each heard and typed with nothing shown, whatever rung
it stands on. A word spelled right goes straight to the top of its ladder;
a miss shows the word and takes nothing away, not even a rung. It pays as
typing from hearing does (2 a word) and earns stars as a round does. A Test
left part way is stored and paid for what was answered, not finished.

Grown-ups, Spelling, shows each word with its cell (how far up the ladder
it is) and, from the player's newest Test, what was typed for each word
missed, with the day and how many were right.

### Writing by hand (live)

The browser cannot read a child's handwriting, so writing is never judged
by the arcade: the child writes on a pad with a finger, a Pencil or a
mouse, the word is there to look at, and the child says whether it
matches. Nothing drawn is read, sent or kept; a new pad comes with each
word. It appears three ways:

- **After a miss**, in Practice and the Test: the word is shown spelled
  right, and the pad is under it to write it once. Nothing rests on it.
- **To seal a word**: in Practice, a word typed right from hearing (so it
  stands at the top) that has no wax yet offers the pad. *It matches* seals
  its cell with wax; the arrow goes on without. The answer says so
  (`s:their+`), and the server seals only a word spelled right that stands
  at the top.
- **Write it**, a round of its own: up to eight words, each shown and said,
  written by hand (full cells without wax first). Nothing in it is judged
  and nothing climbs; a word at the top is sealed. A finished round pays a
  flat 5, once a day: not again within twelve hours of the last one that
  was paid (a second round is stored and pays nothing). No stars, no score,
  and no right answers: its words count toward no badge, and its results
  say only how many were written.

**Trace** (added 2026-12), a button beside every pad: it lays the word on
the pad's writing line, faint, in the letters' own face, as large as the
pad lets it be (most of its width or its height), the letters set apart.
Left on, the word
is there from the start and is traced (the easy way in); off, the child
writes alone and presses it afterwards to see the word over their own
writing before saying it matches. The choice stays as it was left, on the
device. Nothing is compared or read: it is a picture to look at.

Wax is the child's own word that they wrote it, and is only something to
see: a full cell with a pale cap, there and in Grown-ups. A word that steps
down keeps its mark, and shows it again when it is back at the top. No
ticket, star or badge rests on wax.

### Review, and a full hive (live)

**Review** is a round of the words from before: words of the player's
earlier lists that are not at the top of their ladders and are not on this
week's list (those are Practice's). Up to eight, drawn from the newest
twenty-four of them (newest list first), each asked on its own rung and
moved as Practice moves it; a word typed right from hearing may be sealed
too. It is offered only when there is something to review, and a guest has
none.

**A full hive.** When a play takes the last word of a list to the top, the
list is full: that play pays a bonus of 25 tickets, once for each list
(this week's, or an earlier week's finished in Review), and the first one
wins the Full Hive badge (25 more). A list is marked full once and for
good: a word that steps down later does not earn it again. Both rest on
honey (a word typed right from hearing, judged by the server), never on
wax (the child's own word that they wrote it). A list given with every
word already at the top has nothing left to fill: it is marked full as it
is saved and never pays, whatever is missed and won back later (it does
count as a full list for the badge). A list put right in place is the same
list: once paid, it is not paid again for a word added to it.

### A guest

A guest has no list and nothing of theirs is sent, so a guest plays a
sample list of eight words Sight Word Sprint already says; their hive is
that visit's.

## Tickets, badges, prizes

**Tickets per play.** One per right answer on Easy, two on Arcade. Practice
pays a flat 5 for finishing. Beating your own best with a set-up adds 10;
each new star adds 20. A badge pays its own bonus once. Every line is
written to a ledger (`ticket_events`); a balance is the sum of its rows,
and rows are only ever added. A round pays once: sending it again after a
lost reply shows what it paid the first time.

**Badges** are earned once per player and never taken away
(`web/shared/badges.ts`). Whether one is earned is asked after every play,
from everything the player has done, so a badge added later reaches whoever
already deserves it the next time they play.

| Badge | For | Pays |
|---|---|---|
| First Game | finishing a game | 10 |
| *Level* Star (five of them) | a first star on that level | 25 each |
| Hot Streak | 10 right in a row | 20 |
| Unstoppable | 25 right in a row | 50 |
| 100 Club | 100 right answers | 30 |
| 1000 Club | 1000 right answers | 150 |
| Clean Sweep | a Sprint with no misses | 40 |
| Arcade Ace | two stars on every Comet Cards level | 200 |
| Comet Champion | three stars on every Comet Cards level | 500 |
| *Level* Star (six of them, Sound Machine's) | a first star on that Sound Machine level | 25 each |
| Word Builder | a star on every Sound Machine level | 100 |
| Sound Champion | three stars on every Sound Machine level | 300 |
| Good Ear | a star in Rhyme Time | 25 |
| Rhyme Champion | three stars on every Rhyme Time level | 300 |
| Trail Blazer | a star in Sight Word Sprint | 25 |
| Trail Champion | three stars on every Sight Word Sprint level | 300 |
| Open Door | a star in Word Families | 25 |
| Family Champion | three stars on every Word Families level | 300 |

Arcade Ace and Comet Champion mean Comet Cards' levels, as they always
have; the counting badges (First Game, the Clubs, the streaks) count every
game.

**Prizes** are a list the grown-up edits: a name, one of eight pictures, a
ticket price, and optionally a badge that must be held. The arcade starts
with three examples to edit or delete: a candy (100 tickets), an ice cream
(300), and a new video game (2500 tickets and the Arcade Ace badge).

For scale: a good Easy Blitz is about 20 tickets and a good Arcade one about
50, so a candy is a handful of rounds and an ice cream a week of short
sessions. The prices are the grown-up's to change.

**The Prize Counter** (`#/prizes`) shows a player their tickets, the shelf
with a bar filling towards each prize, every badge (unlit until earned,
with how to earn it) and the prizes they have won.

**Handing over a prize** needs the grown-up PIN at the counter, typed at
that moment. Tickets are taken then, and the hand-over is written down with
the name and price of the day. There is no "pending" state: a prize is
either still on the shelf or handed over. A prize can be won more than
once.

**The grown-up area** (`#/grownups`) is behind the same PIN and also covers:
editing the shelf, adding or taking away tickets by hand with a note (a
balance never goes below nothing), opening a level early, and retiring a
player.

**The PIN** is four digits, chosen on first use and stored only as a salted
scrypt hash. The first one is chosen only on the Mac itself, in its own
browser at `http://localhost:38900`: until there is a PIN, the tablet says
so and offers no pad, or whoever opened *Grown-ups* first would choose it.
Once there is one it is changed from any device, with the old PIN. It is
sent with every request that needs it and checked by the server every time;
the browser keeps it only while the grown-up screen is open. Five wrong
tries in a row lock every PIN request for a minute. It keeps a six-year-old
out; it is not a safe. A forgotten PIN is reset at the Mac:
`npm run pin:reset`.

## Adding a cabinet

1. Add the game to `web/shared/games.ts` (id, title, pitch, what it teaches).
2. Put its rules in `web/shared/<game>/` as pure functions with tests: what a
   legal play is, and how a play is scored from its answers.
3. Register its screen in `web/src/games/index.ts`.
4. Plays, high scores, tickets and badges are the arcade's, not the game's:
   the game posts a play and the arcade does the rest. So are the set-up,
   saving and results screens (`web/src/games/Cabinet.tsx`): a game supplies
   its round and what it has to say about the words or cards missed.
5. An answer is a number or a piece of text (`AnswerInput.given`); the
   game's rules decide which they take.

## Trust and safety

- **Served to the home network on purpose**, unlike the sibling apps. Every
  route goes through `wrap()`: the Host must be this machine, a private
  address, a `.local` name or the one Tailscale name a grown-up set
  (`ARCADE_TAILNET_HOST`); the Origin must match it; and the request must
  come from the app. `ARCADE_LOCAL_ONLY=1` binds to this machine only.
- **No personal data beyond a first name and a character.** No accounts, no
  email, nothing leaves the Mac. Nothing personal is committed to the repo.
- **What costs real money is behind the PIN**: handing over a prize, editing
  the prize list, changing tickets by hand. The PIN is checked by the server
  on every such request.
- **The server keeps score.** It recomputes every play from its answers.
- **Kind by design.** A wrong answer shows the right one and costs a combo,
  never points already earned. No ads, no streak guilt, no timers on when
  to come back.

### When hosted (v2)

The first three points above are the Mac's. On a public host they become:

- **The wall.** Every route still goes through `wrap()`. The Host must be
  one of an exact list (the site's own name, this deploy's Vercel name,
  localhost in development), never a pattern; the Origin must match it;
  the request must come from the app; and it must carry a signed-in
  grown-up's session, except the routes that sign in and make an arcade.
- **Every request acts in one arcade**, the session's. A player, prize or
  play named in a request that is not that arcade's is refused as if it
  did not exist. A test plays two arcades against each other.
- **The database is read only by our server.** Supabase's Data API does
  not reach our tables, and row level security is on, so the public key the
  browser holds reads nothing.
- **What costs real money is behind the arcade's PIN**, checked on the
  server on every such request, with its wrong-try lock kept in the
  database (a hosted function remembers nothing between requests).
- **What is kept about a child**: a first name or nickname, a character,
  and their plays, stars, tickets, badges and hand-overs. About a grown-up:
  the sign-in identity Supabase keeps (our tables hold only its user id).
  Nothing else, and nothing sent anywhere else. A grown-up can export the
  arcade, or delete it and everything in it.
- **Consent.** Whoever makes an arcade ticks "I'm an adult.", and when is
  kept (`arcades.consent_at`).
  The privacy policy says the above in plain words.

## Non-goals (v1)

- Logins, accounts, or play away from home (a later sync could add it).
  *Taken up by v2, above: grown-ups sign in; children still never do.*
- (v2) A class join code for home devices, Apple sign-in, payments.
- Multiplication, division or numbers past 20 in Comet Cards.
- Speech input, or speech made while the game runs (Sound Machine's clips
  are made ahead of time).
- Blends, long vowels and longer words in Sound Machine and Rhyme Time.
- A native app. Added to an iPad's home screen it opens full screen.

## Architecture

```
web/shared/     pure rules, shared by server and browser, run directly by Node
web/server/     the API: Vite dev-server middleware, every route behind wrap()
web/src/        the arcade: shell (arcade/), sprites, sound, one folder per game
scripts/db/     the schema, migrations, setup CLI and the row-level functions
docs/           this file, DATA.md (what is stored where), ART.md (the sprites)
```

Hosted (v2): the same folders. The built `web/` is served by Vercel; the
route table in `web/server/api.ts` runs in one Vercel function as well as
in the dev server; the database is Supabase's Postgres, reached through its
pooler; sign-in is Supabase Auth, checked by the server on every request.

## What the first PRs contain

1. **Foundation**: the repository, the database, the API wall, the arcade
   shell (title screen, players, the floor), the sprites and the sound.
2. **Comet Cards**: the game, its rules, plays and high scores, stars and
   level unlocks.
3. **Prize Counter**: tickets, badges, prizes and the grown-up area.
