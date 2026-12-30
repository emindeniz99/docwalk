import { describe, expect, test } from "vitest";
import { findQuote, quoteAt } from "./quotes";
import { MAX_QUOTE_CHARS, type Quote } from "./types";

/**
 * A comment on selected words must come back to those words after an edit, or
 * to none (decision 208): a comment that lands on other words without saying so
 * tells the author the wrong sentence is wrong.
 */

const TEXT =
  "Storage We keep every entry in one table. Writes go to the primary, reads go to a replica. " +
  "The replica lags by a second at most. Backups run at night and are kept for thirty days.";

/** The quote for `words` in `text`, taken as a selection of its `n`-th occurrence would. */
function select(text: string, words: string, n = 0): Quote {
  let at = text.indexOf(words);
  for (let i = 0; i < n; i++) at = text.indexOf(words, at + 1);
  const quote = quoteAt(text, at, at + words.length);
  if (!quote) throw new Error(`no quote for ${words}`);
  return quote;
}

const found = (text: string, quote: Quote) => {
  const at = findQuote(text, quote);
  return at && text.slice(at.start, at.end);
};

describe("finding the words again", () => {
  test("words come back at their place, also when they occur twice", () => {
    const first = select(TEXT, "go to", 0);
    const second = select(TEXT, "go to", 1);
    expect(findQuote(TEXT, first)?.start).toBe(TEXT.indexOf("go to"));
    expect(findQuote(TEXT, second)?.start).toBe(TEXT.lastIndexOf("go to"));
  });

  test("an edit elsewhere, or on one side of the words, keeps them", () => {
    const quote = select(TEXT, "lags");
    expect(found(`New intro. ${TEXT}`, quote)).toBe("lags");
    const after = TEXT.replace("by a second at most", "behind");
    expect(found(after, quote)).toBe("lags");
    const before = TEXT.replace("The replica lags", "Each one lags");
    expect(findQuote(before, quote)?.start).toBe(before.indexOf("lags"));
  });

  test("a sentence that moves inside the section is followed", () => {
    const sentence = "The replica lags by a second at most.";
    const quote = select(TEXT, sentence);
    const moved = `${TEXT.replace(`${sentence} `, "")} ${sentence}`;
    expect(findQuote(moved, quote)?.start).toBe(moved.lastIndexOf(sentence));
  });

  test("words that are gone are not found, also when the same short word stands elsewhere", () => {
    // "replica" is left once, in another sentence: that one is not the commented word.
    const quote = select(TEXT, "replica", 1);
    const gone = TEXT.replace("The replica lags by a second at most. ", "");
    expect(gone).toContain("replica");
    expect(findQuote(gone, quote)).toBeNull();
    expect(findQuote("", quote)).toBeNull();
  });

  test("a copy of the sentence makes two places, and docwalk does not pick one", () => {
    const text = "One two three four five. Retry the job twice before giving up. Six seven eight.";
    const quote = select(text, "twice");
    const line = "Retry the job twice before giving up.";
    expect(findQuote(`One. ${line} ${line}`, quote)).toBeNull();
  });

  test("long words that stood twice are not taken for the other copy when theirs goes", () => {
    const line = "See the security guide before you continue.";
    const first = `Install the server with root rights now. ${line} Then open port 443 to the internet. `;
    const text = `Setup ${first}The client needs nothing special. ${line} Then sign in.`;
    const quote = select(text, line);
    expect(text.replace(first, "")).toContain(line);
    expect(findQuote(text.replace(first, ""), quote)).toBeNull();
    // Words that stood once are the same words wherever their sentence went.
    const once = select(TEXT, "Backups run at night and are kept for thirty days.");
    expect(found(`Backups run at night and are kept for thirty days.`, once)).not.toBeNull();
  });

  test("a side too common to name the place is no answer when the words go", () => {
    // Two steps that read the same for more than 64 characters before the words.
    const step = (name: string) =>
      `Run the migration script against the replica and wait until it has finished. Restart ${name}.`;
    const quote = select(`First: ${step("alpha")} Second: ${step("beta")}`, "finished");
    expect(findQuote(`Second: ${step("beta")}`, quote)).toBeNull();
    // The same with a side cut short by the end of the text.
    const restart = (n: string) => `${n} box: wait until it has finished. Restart it at once.`;
    const last = select(`${restart("First")} ${restart("Second")}`, "finished", 1);
    expect(findQuote(restart("First"), last)).toBeNull();
  });

  test("each side alone names the place, so an edit on the other keeps the words", () => {
    const rows = ["alpha", "beta", "gamma"].map((n) => `${n} is on, off or paused today`);
    const text = rows.join(". ");
    const quote = select(text, "off", 1);
    const edited = text.replace("beta is on, off or paused", "beta is on, off or asleep");
    expect(findQuote(edited, quote)?.start).toBe(text.indexOf("off", text.indexOf("beta")));
  });

  test("one side that holds at two places is no answer", () => {
    const quote = select(TEXT, "primary");
    const copied = TEXT.replace("the primary, reads", "the primary; all reads").concat(
      " Again: Writes go to the primary.",
    );
    expect(findQuote(copied, quote)).toBeNull();
  });

  test("strings built to be slow take no longer than others", () => {
    // A link of 4 kB can carry this text and 500 such quotes; `indexOf` compares the quote again
    // at every character, 300 times the work. Compared with a harmless text, so a busy machine
    // slows both; the fastest of five runs each.
    const quote = { text: `b${"a".repeat(299)}`, before: "a".repeat(63), after: "a".repeat(63) };
    const cost = (text: string) =>
      Math.min(
        ...Array.from({ length: 5 }, () => {
          const start = performance.now();
          expect(findQuote(text, { ...quote })).toBeNull();
          return performance.now() - start;
        }),
      );
    const harmless = cost("one two ".repeat(25_000));
    expect(cost("a".repeat(200_000))).toBeLessThan(20 * harmless);
  });

  test("what one document may cost is capped, and the quotes past the cap wait for the next edit", () => {
    const [first, second] = [select(TEXT, "lags"), select(TEXT, "primary")];
    const other = `New intro. ${TEXT}`;
    const budget = { left: other.length };
    expect(findQuote(other, first, budget)).not.toBeNull();
    expect(budget.left).toBe(0);
    expect(findQuote(other, second, budget)).toBeNull();
    // The answer already found is kept and costs nothing; the refusal is not kept.
    expect(findQuote(other, first, budget)).not.toBeNull();
    expect(findQuote(other, second)).not.toBeNull();
  });

  test("a short section is found by its edges", () => {
    const text = "Goals Keep it.";
    const quote = select(text, "Keep it.");
    expect(quote).toEqual({ text: "Keep it.", before: "Goals ", after: "" });
    expect(found(text, quote)).toBe("Keep it.");
    expect(found(`${text} And test it.`, quote)).toBe("Keep it.");
    // A short side means the words stood at the section's edge; it holds nowhere else.
    expect(findQuote("Aims Later, not now. Keep it. Always.", quote)).toBeNull();
  });
});

describe("taking a quote", () => {
  test("surrounding space is no part of the words", () => {
    const at = TEXT.indexOf(" Writes ");
    expect(quoteAt(TEXT, at, at + " Writes ".length)?.text).toBe("Writes");
    expect(quoteAt("a   ", 1, 2)).toBeNull();
  });

  test("a long selection is cut at a word, and the cut words are found", () => {
    const text = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const quote = quoteAt(text, 0, text.length)!;
    expect(quote.text.length).toBeLessThanOrEqual(MAX_QUOTE_CHARS);
    expect(quote.text).toMatch(/word\d+$/);
    expect(text.startsWith(`${quote.text} `)).toBe(true);
    expect(findQuote(text, quote)).toEqual({ start: 0, end: quote.text.length });
  });

  test("a cut never splits a character in two", () => {
    const text = "🚀".repeat(MAX_QUOTE_CHARS);
    const quote = quoteAt(`x${text}`, 0, text.length)!;
    expect(quote.text.isWellFormed()).toBe(true);
  });

  test("the context grows until it names the place in a table of equal cells", () => {
    const rows = ["alpha", "beta", "gamma", "delta"].map((n) => `${n} yes no yes no yes no yes no`);
    const text = rows.join(" ");
    for (let at = text.indexOf("no"); at !== -1; at = text.indexOf("no", at + 1)) {
      const quote = quoteAt(text, at, at + 2)!;
      expect(findQuote(text, quote)?.start).toBe(at);
      expect(quote.before.length).toBeLessThanOrEqual(64);
    }
  });

  test("words nothing tells apart give no quote, so no comment starts out lost", () => {
    const text = "yes ".repeat(200).trim();
    expect(quoteAt(text, 400, 403)).toBeNull();
  });
});
