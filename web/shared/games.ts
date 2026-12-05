// The cabinets on the arcade floor. A game is added here first; its screen
// is registered in web/src/games/index.ts under the same id. An id is
// stored on every play: never rename one once live.

/** The parts of the floor, in the order they stand. A group id is not stored. */
export const GROUPS = [
  { id: "math", title: "Math", sprite: "sums" },
  { id: "reading", title: "Reading", sprite: "openbook" },
] as const;

export type GroupId = (typeof GROUPS)[number]["id"];
export type GroupInfo = (typeof GROUPS)[number];

/** The group a floor address names (`#/lobby/math`), if there is one. */
export function groupById(id: string | undefined): GroupInfo | undefined {
  return GROUPS.find((g) => g.id === id);
}

/** Where a suggestion for a new game is sent (the floor's last, quiet link). */
export const SUPPORT_EMAIL = "support@schoolhouse-arcade.app";

export interface GameInfo {
  id: string;
  title: string;
  /** Which part of the floor it stands in. */
  group: GroupId;
  /** One line under the title on the cabinet: what you do in it. */
  pitch: string;
  /** What it practises, for the grown-up reading over a shoulder. */
  teaches: string;
  /** The drawing on its screen on the floor (web/src/sprites/art.ts). */
  sprite: string;
  /** `soon` cabinets are shown dark and cannot be started. */
  status: "live" | "soon";
}

export const GAMES: GameInfo[] = [
  {
    id: "comet-cards",
    title: "Comet Cards",
    group: "math",
    pitch: "Answer the card before the comet burns out",
    teaches: "Adding and taking away, 0 to 10",
    sprite: "comet",
    status: "live",
  },
  {
    id: "sound-machine",
    title: "Sound Machine",
    group: "reading",
    pitch: "Put the sounds in and make the word",
    teaches: "Letter sounds, ch ck sh th, and sounding out",
    sprite: "machine",
    status: "live",
  },
  {
    id: "rhyme-time",
    title: "Rhyme Time",
    group: "reading",
    pitch: "Listen, and find the word that rhymes",
    teaches: "Hearing rhyme: cat, hat, bat",
    sprite: "jukebox",
    status: "live",
  },
  {
    id: "sight-word-sprint",
    title: "Sight Word Sprint",
    group: "reading",
    pitch: "Hear the word, tap it, and run faster",
    teaches: "Words to know on sight: the, said, where",
    sprite: "trail",
    status: "live",
  },
  {
    id: "word-families",
    title: "Word Families",
    group: "reading",
    pitch: "Keep the ending, change the first sound",
    teaches: "Word families: cat, bat, hat",
    sprite: "house",
    status: "live",
  },
  {
    id: "spelling-hive",
    title: "Spelling Hive",
    group: "reading",
    pitch: "Spell your own words and fill the hive",
    teaches: "This week's spelling list, typed in by a grown-up",
    sprite: "hive",
    status: "live",
  },
];

export function gameById(id: string): GameInfo | undefined {
  return GAMES.find((g) => g.id === id);
}

/** A group's cabinets, in the order of GAMES. */
export function gamesIn(group: GroupId): GameInfo[] {
  return GAMES.filter((g) => g.group === group);
}

/** The link that opens the device's own mail app with a suggestion begun. */
export function suggestHref(): string {
  const subject = "A game for Schoolhouse Arcade";
  const body = "A game I would like to see:\n\n";
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
