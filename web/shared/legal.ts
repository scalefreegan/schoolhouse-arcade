// The privacy page and the terms, as data: the words a grown-up reads at
// #/privacy and #/terms (web/src/arcade/Legal.tsx), and the plain addresses
// /privacy and /terms that lead there. Written for an adult, short, and true
// to the code: when what is kept changes (scripts/db/schema.ts, docs/DATA.md),
// these words change with it, and so does LEGAL_UPDATED.
//
// Pure, and run by Node as is: explicit .ts imports, erasable syntax only.

import { SUPPORT_EMAIL } from "./games.ts";

export const LEGAL_PAGES = ["privacy", "terms"] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

/** When the words below last changed (a date, not a time). */
export const LEGAL_UPDATED = "2026-12-06";

/** Where the code is: the arcade is free software (AGPL-3.0). */
export const SOURCE_URL = "https://github.com/scalefreegan/schoolhouse-arcade";

/** How many days a nightly backup is kept (.github/workflows/backup.yml). */
export const BACKUP_DAYS = 14;

/**
 * The page a plain address means: "/privacy" and "/terms" (a trailing slash
 * or capitals aside), else null. The app is one page with hash routes; these
 * two also answer at a real path, for a link from outside (Google's sign-in
 * screen names them).
 */
export function legalPath(pathname: string): LegalPage | null {
  const name = pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
  return (LEGAL_PAGES as readonly string[]).includes(name) ? (name as LegalPage) : null;
}

export interface LegalSection {
  title: string;
  /** Paragraphs, and lists (an array is a list of points). */
  body: (string | string[])[];
}

export interface LegalDoc {
  title: string;
  lead: string;
  sections: LegalSection[];
}

export const PRIVACY: LegalDoc = {
  title: "Privacy",
  lead: "Schoolhouse Arcade is a set of small learning games for young children. It is made to keep as little as it can, and almost nothing about a child.",
  sections: [
    {
      title: "Who runs it",
      body: [`Schoolhouse Arcade is run by one person, as a free project, not by a company. Write to ${SUPPORT_EMAIL} about anything on this page.`],
    },
    {
      title: "Who may have an account",
      body: [
        "Only adults sign in. A grown-up makes an arcade (a family or a group), says that they are an adult, and adds the children who will play. A child never has an account, an email address or a password here.",
        "The grown-up who adds a child is the one who agrees, for that child, to what this page says. A teacher should use the arcade with a class only as their school allows.",
      ],
    },
    {
      title: "What is kept about a grown-up",
      body: [
        "Signing in is handled by Supabase, our sign-in and database provider. It holds your email address and, if you use Google, the name and picture on your Google account.",
        "Our own records hold only: a number that stands for your account, which arcades you belong to and whether you own them, a name you may type so the other grown-ups know you (\"Dad\"), and when you said you are an adult.",
        "The arcade's PIN is kept only as a scrambled value that cannot be read back.",
      ],
    },
    {
      title: "What is kept about a child",
      body: [
        "What a grown-up or the child types and what the child plays:",
        ["a first name or nickname, and the character and colour they chose", "each round played: the game, the level, the score, and each question with the answer given and how long it took", "stars, badges and tickets earned, and tickets spent", "prizes a grown-up put on the shelf, and prizes handed over", "spelling words and sentences a grown-up typed for them (and whether each is a core word or a trick word), the name given to each list and whether you have shared it by link, the recordings of those sentences being said (a single word is recorded once for every arcade, and that recording says nothing of who typed it), and how far each word has been learned"],
        "Please use a first name or a nickname, never a full name, and put no name in a spelling list.",
      ],
    },
    {
      title: "What is not kept",
      body: [["no email address, birthday, photo, voice or location of a child", "nothing a child writes by hand on the screen: it is drawn on the device and never sent", "no advertising, and nothing sold or shared for advertising", "no analytics and no trackers", "nothing at all from guest play: a guest's rounds are never sent to us"]],
    },
    {
      title: "On your device",
      body: ["The browser remembers that a grown-up is signed in, which arcade and player were last used, the sound switch, and the last settings of each game. That stays on the device. We set no advertising or tracking cookies. Google's sign-in button, shown only on the sign-in screen, is Google's and may use Google's own cookies."],
    },
    {
      title: "Where it is kept, and who helps run it",
      body: [
        "These companies handle data for the arcade, and only to run it:",
        ["Supabase: sign-in and the database, in the United States", "Vercel: serves the site, and keeps ordinary short-lived server logs (such as the address a request came from)", "Resend: sends the sign-in email, if you sign in by email", "Google: sign-in, if you choose Google", "GitHub: holds the nightly backups, encrypted", "Microsoft (Azure Speech): says a spelling list aloud. When a grown-up saves a list, or presses a word's speaker while typing one, its words and sentences are sent there to be turned into recordings, with nothing else: no name, no account, nothing about a child"],
        "Every other spoken word in the games is a recording made ahead of time. Nothing a child says, types or does is sent anywhere to make speech.",
      ],
    },
    {
      title: "Who can see it",
      body: ["The grown-ups of an arcade see that arcade's players and what they have played, and nobody else's. No arcade can see another, with one exception you choose: a spelling list you share by link. Whoever is given that link, and has an arcade of their own, can read the list's name, its words and its sentences, and take a copy; they see nothing about the player it was typed for, your arcade or you. Stop sharing and the link leads nowhere; it also ends by itself when that list is replaced by a new week's or the player is retired. A link opened on a device is remembered there for a day, until the list is used or put aside. The person who runs the service can reach the database to keep it working and to answer a request for help, and looks only when that is needed."],
    },
    {
      title: "Backups",
      body: [`A copy of the database is made each night, encrypted, and kept for ${BACKUP_DAYS} days. Something you delete is gone from the arcade at once and from the last backup within ${BACKUP_DAYS} days.`],
    },
    {
      title: "See it, take it, delete it",
      body: [
        "Everything is behind the Grown-ups button (the gear) and the arcade's PIN:",
        ["Family, Download a copy: everything the arcade holds, as one file", "Players: change a name or a character, or retire a player", "Spelling: share a list by link, and stop sharing it (the link then leads nowhere; a copy someone already took is theirs). Change a list; a sentence taken out has its recording deleted once no list in the arcade says it, this week or an earlier one. The recording of a single word is not yours alone: it holds only the word (ship), is shared by every arcade whose lists have that word, and is kept", "Family, Delete this arcade (its owner): every player, play, ticket, badge, prize, spelling list and sentence recording, and every grown-up's link to it, for good"],
        `To delete your sign-in itself, or one child's records without deleting the arcade, or to ask anything else, write to ${SUPPORT_EMAIL}.`,
      ],
    },
    {
      title: "Changes",
      body: ["If what is kept changes, this page changes first, with a new date at the top."],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: "Terms",
  lead: "The short version: it is free, it is offered as it is, and a grown-up is in charge.",
  sections: [
    {
      title: "Who may use it",
      body: ["Anyone may play as a guest. To make an arcade or join one you must be an adult. You are responsible for the children you add and for how they use it. If you use it with a class or another group, you are responsible for having whatever permission your school or organization asks for."],
    },
    {
      title: "It is free, and offered as it is",
      body: ["Schoolhouse Arcade costs nothing and is run by one person in their spare time. It comes with no warranty of any kind. It may be wrong, slow or unavailable, and it may change or stop. To the extent the law allows, the person who runs it is not liable for any loss that comes from using it or from not being able to. Keep your own copy of anything you would miss (Grown-ups, Family, Download a copy)."],
    },
    {
      title: "Tickets and prizes",
      body: ["Tickets, stars and badges are part of a game and are worth nothing outside it. Any prize is a promise between a grown-up and a child. We owe nobody a prize."],
    },
    {
      title: "Play fair",
      body: ["Do not try to break the service, get into someone else's arcade, or flood it with requests. Do not type anything into it that is not yours to share, such as a child's full name. We may close an arcade that is used to harm the service or anyone else."],
    },
    {
      title: "Your arcade is yours",
      body: ["You can download what your arcade holds, and its owner can delete it, at any time. The Privacy page says what is kept and where."],
    },
    {
      title: "The code",
      body: [`The arcade's code is free software under the GNU Affero General Public License, version 3. You may read it, run your own copy and change it under that license: ${SOURCE_URL}`],
    },
    {
      title: "Changes, and how to reach us",
      body: [`These terms may change; the date at the top says when they last did. Questions go to ${SUPPORT_EMAIL}.`],
    },
  ],
};

export const LEGAL: Record<LegalPage, LegalDoc> = { privacy: PRIVACY, terms: TERMS };
