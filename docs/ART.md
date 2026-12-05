# The artwork

Everything drawn in the arcade is in one file, `web/src/sprites/art.ts`, as
pixels typed by hand. Nothing is downloaded and nothing needs a licence.

## How a sprite is written

```ts
alien: {
  rows: [
    "...g........g...",
    "....g......g....",
    …
  ],
  palettes: {
    green: { g: "#7dff5a", d: "#2fae3a", w: "#ffffff", k: "#0b0620" },
    pink: { g: "#ff7ac8", d: "#c23a8c", w: "#ffffff", k: "#0b0620" },
  },
},
```

- Each string is one row of pixels; each character is one pixel.
- `.` is empty. Any other character is a key into the palette.
- Every row must be the same length. `npm test` checks that, and that every
  character has a colour in every palette.
- A character is one drawing; its palettes are the colours it comes in,
  named from one list (green, pink, blue … `COLOUR_NAMES` in
  `web/shared/avatars.ts`). The first is the character's own look.

`<Sprite id="alien" palette="green" size={64} />` draws one at any size, as
whole blocks. `<AvatarSprite avatar="zib" colour="pink" />` draws a
player's character in their colour (no colour: its own look).

## Adding a character, or a colour

1. Draw it in `art.ts` at 16 × 16 like the others, with a palette per
   colour; or add a palette to a drawing that is already there.
2. Add it to `CHARACTERS` in `web/shared/avatars.ts` (a new `id`, a short
   original name, its colours with its own look first), or the new colour
   to that character's `colours`. The picker is rows of four.
3. Never rename or remove a character `id` or a colour once someone has
   picked it: both are stored on their player row.

The first eight avatars were four drawings in two looks each. `nova`,
`dash`, `gizmo` and `blip` are kept in `LEGACY_AVATARS` as Zib in pink, Rex
in orange, Bolt in gold and Fuzz in blue: a row that holds one draws as it
always did, and its edit form opens on that character and colour. The
picker no longer offers them by name.

## Prizes and badges

A prize's picture is one of `PRIZE_ICONS` in `web/shared/prizes.ts` (candy,
icecream, gamepad, gift, pizza, book, ball, popcorn); a badge names its
drawing and palette in `web/shared/badges.ts`. To add a prize picture, draw
it in `art.ts` with a `default` palette and add its id to `PRIZE_ICONS`.
`npm test` checks every badge and prize picture has a drawing. A badge not
yet earned is the same drawing unlit (`<Sprite off />`), so a badge needs a
shape that reads as a silhouette.

## Sound Machine's pictures

Each word in `web/shared/soundmachine/words.ts` has a 16 × 16 drawing named
`w_<word>` (`w_cat`, `w_chick`) with a `default` palette; `npm test` checks
there is one for every word and that no two words share one. In Read the
picture is the answer, so a picture has to be named at a glance by a
six-year-old, and two that could be taken for each other are listed in
`LOOKALIKES` there, which keeps them from being offered side by side. A
word that cannot be drawn clearly does not belong in the list. Where the
word is a part or a quality rather than a thing (chin, neck, thin, thick) a
cyan arrow points at it. No picture uses the green of a right answer for
something that could be read as "this one" (the tick in `w_check` is blue):
in Read the pictures are the choices. `arrow`, `blend` and `snail` (say it
slowly) are what the machine's buttons show; `bell`, `cog` and `megaphone` are its badges, and `machine` its
cabinet on the floor (a game names its drawing in `web/shared/games.ts`).
`jewel` is Split it's gem, a cushion-cut stone (not the 100 Club's
diamond), in a palette for each place of a sound in its word (`gold`,
`violet`, `blue`): never the green or red of right and wrong.

## Rhyme Time's pictures

Rhyme Time shows Sound Machine's pictures, and sixteen of its own in the
same form (`w_bat`, `w_van`, `w_fan`, `w_pan`, `w_cap`, `w_map`,
`w_wig`, `w_hen`, `w_pen`, `w_ten`, `w_net`, `w_jet`, `w_mop`, `w_mug`,
`w_rug`, `w_bun`). Here the picture is all the player has before the
answer (no word is written), so it has to be named at a glance, and the
pictures that could be taken for each other are in `LOOKALIKES` in
`web/shared/rhymetime/words.ts` (a cap and a hat, a mug and a cup, a net
and a web, …). The same rule on green and red holds: the cap is blue and the
map's path and X are brown. `jukebox` is its cabinet on the floor (and, in
`gold`, the Rhyme Champion badge) and stands on the round's stage; `note`
(gold, violet, blue) is what it plays as a rhyme is found; and `ear` is the
Good Ear badge.

## Sight Word Sprint's drawings

The game shows words, not pictures, so it has only four drawings. `trail`
(a signpost at a fork) is its cabinet on the floor and, in `gold`, the
Trail Champion badge; `shoe` is the Trail Blazer badge. `pine` is the tree
beside the trail, with a `far` palette in the dusk's purples for the row
behind. The runner is the player's own character: one drawn looking left
(the dragon) is turned in the round's screen to face the way it runs
(`LOOKS_LEFT` in `web/src/games/sightwords/Round.tsx`); a new character
drawn looking left goes in that list.

## Word Families' drawings

Four. `house` is its cabinet on the floor and, in `gold`, the Family
Champion badge; `door` is the Open Door badge. `flower` (a palette for each
of a house's four rooms) and `sprout` grow in the garden of a round's house:
a flower for a word built, a sprout for one shown. The house itself (roof,
chimney, smoke) is drawn by the stylesheet. The words are written, never
drawn.

## Replacing a drawing with made art

The rest of the app only knows a sprite's id, so art made elsewhere (ArtCraft,
PhotoCraft, an asset pack) can replace a drawing without touching a game:

1. Export a square PNG with a transparent background. For the pixel look,
   draw at 16 × 16 or 32 × 32 and export at that size; the app scales it up
   with `image-rendering: pixelated`.
2. Put it in `web/public/sprites/<id>.png`.
3. In `web/src/sprites/Sprite.tsx`, draw an `<img>` for that id instead of
   the rows. (This switch does not exist yet; it is one `if` when the first
   made sprite arrives.)

## Prompts for making characters

For an image tool, one character at a time:

> A single 16-bit pixel-art game character sprite, facing the viewer, full
> body, centred, on a plain transparent background. [A friendly one-eyed
> purple monster with two small yellow horns and a wide toothy grin.]
> Chunky pixels, a limited palette of six flat colours, a one-pixel dark
> outline, no shading gradients, no text, no shadow on the ground.

Swap the bracketed sentence. The cast so far, to keep a family likeness
(each also comes in five other colours): a green alien with two antennae and
three stubby legs (Zib); a small green T-rex in profile with a cream belly
(Rex); a boxy steel robot with cyan eyes and a pink antenna bulb (Bolt); a
round purple one-eyed monster with horns (Fuzz); a bearded wizard in a blue
starry hat with a glowing staff (Fenn); a red winged dragon with a yellow
belly, facing left (Toast); a round white ghost with blushing cheeks and a
curling tail (Peeka); a white rocket with a red nose, fins and a face
(Orbit); a sitting ginger cat with whiskers (Mitts); a brown owl with big
yellow eyes on a branch (Tawny); a wide green frog with a big smile (Puddle);
a pink-iced cupcake with a cherry and a smile (Crumb).

## The colours on screen

Three phosphors, each with one meaning (`web/src/index.css`):

| Colour | Means |
|---|---|
| Cyan `#2ff3e0` | the game talking: titles, the card, what to do next |
| Magenta `#ff2e9a` | the player: their name, their score, the button they press |
| Yellow `#ffd23f` | reward: tickets, stars, a new best |
| Green `#7dff5a` / red `#ff5a3c` | right and wrong, and nothing else |

Sprites may use any colours; the interface around them uses only these.
