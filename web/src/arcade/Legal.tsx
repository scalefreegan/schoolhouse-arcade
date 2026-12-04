import { LEGAL, LEGAL_PAGES, LEGAL_UPDATED, type LegalPage } from "../../shared/legal.ts";
import { go, href } from "../router.ts";

// The privacy page and the terms (#/privacy, #/terms): for a grown-up, and
// readable by anyone, signed in or not. The words are data, in
// web/shared/legal.ts. Body text is in the letters face: a page of the
// display face would be hard to read.

const NAMES: Record<LegalPage, string> = { privacy: "Privacy", terms: "Terms" };

/** Text with its web and email addresses as links. */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/[^\s]*[^\s.,)]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^https:\/\//.test(part) ? (
          <a key={i} href={part} className="break-all text-cyan underline" target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : /^[\w.+-]+@/.test(part) ? (
          <a key={i} href={`mailto:${part}`} className="break-all text-cyan underline">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The quiet links to both pages, for the foot of a grown-up's screen. */
export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <p className={`m-0 flex flex-wrap items-center justify-center gap-x-6 text-dim ${className}`}>
      {LEGAL_PAGES.map((page) => (
        <a key={page} href={href(page)} className="inline-flex min-h-14 items-center text-dim underline">
          {NAMES[page]}
        </a>
      ))}
    </p>
  );
}

export function Legal({ page }: { page: LegalPage }) {
  const doc = LEGAL[page];
  const other = LEGAL_PAGES.find((p) => p !== page)!;
  // Back to where they came from; opened from outside, to the title.
  const back = () => (window.history.length > 1 ? window.history.back() : go("home"));
  const updated = new Date(`${LEGAL_UPDATED}T12:00:00Z`).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return (
    <main className="screen">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display glow m-0 text-base text-cyan">{doc.title}</h1>
        <button type="button" className="btn" onClick={back}>
          Back
        </button>
      </header>
      <article className="mx-auto mt-4 w-full max-w-3xl">
        <p className="m-0 text-dim">Schoolhouse Arcade. Last updated {updated}.</p>
        <p className="mt-4 mb-0">{doc.lead}</p>
        {doc.sections.map((s) => (
          <section key={s.title} className="panel mt-4">
            <h2 className="font-display m-0 text-xs text-cyan">{s.title}</h2>
            {s.body.map((b, i) =>
              typeof b === "string" ? (
                <p key={i} className="mt-3 mb-0">
                  <Linked text={b} />
                </p>
              ) : (
                <ul key={i} className="mt-3 mb-0 list-disc pl-6">
                  {b.map((point) => (
                    <li key={point} className="mt-1">
                      <Linked text={point} />
                    </li>
                  ))}
                </ul>
              ),
            )}
          </section>
        ))}
        <p className="mt-6 mb-0 text-center">
          <a href={href(other)} className="inline-flex min-h-14 items-center text-cyan underline">
            {NAMES[other]}
          </a>
        </p>
      </article>
    </main>
  );
}
