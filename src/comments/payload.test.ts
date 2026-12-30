import { describe, expect, test } from "vitest";
import { buildShareLink } from "../share/link";
import { readFragment } from "../share/fragment";
import { FRAGMENT_MAX_CHARS } from "../share/types";
import {
  commentsParam,
  DAMAGED_COMMENTS,
  decodeComments,
  encodeComments,
  hashWithoutComments,
} from "./payload";
import { MAX_TOMBSTONES, type DocComment } from "./types";

/**
 * Comments travel inside the share link (decision 55). Links people already
 * sent carry no comments and must keep opening; a link with comments must
 * hand the recipient exactly what the sender had; and a hand-edited link is
 * hostile input like any other.
 */

const base = "https://docwalk.example/";
const markdown = "# Plan\n\n## Goals\n\nShip it.\n";
const comments: DocComment[] = [
  {
    id: "c1",
    anchor: { kind: "heading", slug: "goals" },
    text: "Which quarter?\nAnd who owns it?",
    created: 1,
    updated: 1,
    resolved: false,
  },
  {
    id: "c2",
    anchor: { kind: "node", heading: "goals", diagram: 0, node: "api_gw" },
    text: "<b>not bold</b>",
    created: 2,
    updated: 3,
    resolved: true,
  },
];

describe("share round trip", () => {
  test("a pasted document's link carries the document and its comments", async () => {
    const result = await buildShareLink({
      source: { kind: "paste" },
      markdown,
      base,
      comments: await encodeComments(comments),
    });
    if (!result.ok) throw new Error(result.message);
    const hash = new URL(result.link.url).hash;
    expect(hash).toMatch(/^#doc=[\w-]+&c=[\w-]+$/);
    expect(await readFragment(hash)).toBe(markdown);
    expect(await decodeComments(commentsParam(hash)!)).toEqual({
      ok: true,
      comments,
      deleted: [],
    });
  });

  test("a ?src= link carries comments in a #c= fragment, which no server receives", async () => {
    const result = await buildShareLink({
      source: {
        kind: "url",
        url: "https://raw.githubusercontent.com/o/r/main/a.md",
        trusted: true,
      },
      markdown,
      base,
      comments: await encodeComments(comments),
    });
    if (!result.ok) throw new Error(result.message);
    const url = new URL(result.link.url);
    expect(url.searchParams.get("src")).toBe("https://raw.githubusercontent.com/o/r/main/a.md");
    expect(url.hash).toMatch(/^#c=[\w-]+$/);
    expect(await decodeComments(commentsParam(url.hash)!)).toEqual({
      ok: true,
      comments,
      deleted: [],
    });
  });

  test("a link carries the time a comment's text last changed (decisions 171 and 185)", async () => {
    // The recipient's panel must tell an edited comment from a reopened one, as the sender's did.
    const timed: DocComment[] = [
      { ...comments[0]!, updated: 5, edited: 1, resolved: false },
      { ...comments[1]!, updated: 6, edited: 6 },
    ];
    const hash = `#c=${await encodeComments(timed)}`;
    expect(await decodeComments(commentsParam(hash)!)).toEqual({
      ok: true,
      comments: timed,
      deleted: [],
    });
  });

  test("a link carries the words a comment is about, for about a hundred characters each (decision 208)", async () => {
    const words = (i: number): DocComment => ({
      ...comments[0]!,
      id: `on-words-${i}`,
      anchor: {
        kind: "heading",
        slug: "goals",
        quote: {
          text: `sentence number ${i} of the section that a reviewer found wrong`,
          before: `end of sentence ${i}. `,
          after: `. Start of sentence ${i}`,
        },
      },
    });
    const many = Array.from({ length: 50 }, (_, i) => words(i));
    const value = await encodeComments(many);
    expect(await decodeComments(value)).toEqual({ ok: true, comments: many, deleted: [] });
    // The whole link holds 60,000 characters; past it the comments are left out.
    expect(value.length).toBeLessThan(50 * 150);
  });

  test("a link carries the deletions too, so an old link cannot bring a deleted comment back", async () => {
    const deleted = [{ id: "c9", deleted: 99 }];
    const hash = `#c=${await encodeComments(comments, deleted)}`;
    expect(await decodeComments(commentsParam(hash)!)).toEqual({ ok: true, comments, deleted });
  });

  test("a link written before deletions were carried still reads, with none", async () => {
    // Compact JSON exactly as an earlier build wrote it: no `deleted` key.
    const { encodeDoc } = await import("../share/fragment");
    const old = await encodeDoc(
      JSON.stringify({ format: "docwalk-comments", version: 1, comments }),
    );
    expect(await decodeComments(old)).toEqual({ ok: true, comments, deleted: [] });
  });

  test("an old link without comments opens exactly as before", async () => {
    const result = await buildShareLink({ source: { kind: "paste" }, markdown, base });
    if (!result.ok) throw new Error(result.message);
    const hash = new URL(result.link.url).hash;
    expect(commentsParam(hash)).toBeNull();
    expect(await readFragment(hash)).toBe(markdown);
    expect(result.link.commentsDropped).toBe(false);
  });

  test("comments that would push the link past the cap are left out and flagged, the document still shares", async () => {
    // Incompressible text, so the comments payload alone is near the cap.
    let seed = 1;
    const noise = () =>
      Array.from({ length: 3900 }, () => {
        seed = (seed * 48271) % 2147483647;
        return String.fromCharCode(0x4e00 + (seed % 0x5000));
      }).join("");
    const big = Array.from({ length: 12 }, (_, i) => ({
      ...comments[0]!,
      id: `big${i}`,
      text: noise(),
    }));
    const encoded = await encodeComments(big);
    expect(encoded.length).toBeGreaterThan(FRAGMENT_MAX_CHARS);
    const result = await buildShareLink({
      source: { kind: "paste" },
      markdown,
      base,
      comments: encoded,
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.link.commentsDropped).toBe(true);
    expect(commentsParam(new URL(result.link.url).hash)).toBeNull();
    expect(await readFragment(new URL(result.link.url).hash)).toBe(markdown);
  });
});

/** Text deflate cannot shrink, so the test decides how long a payload is. */
function incompressible(length: number, seed: number): string {
  let s = seed;
  return Array.from({ length }, () => {
    s = (s * 48271) % 2147483647;
    return String.fromCharCode(0x4e00 + (s % 0x5000));
  }).join("");
}

/** A 64-character comment id that deflate cannot shrink either. */
function incompressibleId(seed: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  let s = seed;
  return Array.from({ length: 64 }, () => {
    s = (s * 48271) % 2147483647;
    return alphabet[s % 64];
  }).join("");
}

describe("a link with deletions that would pass the cap (decision 95)", () => {
  // The share dialog offers the value with deletions first and the one without
  // second. Tombstones are worth less than the comments they sit beside: losing
  // them only lets an older copy of a deleted comment back in, losing the comments
  // shares nothing at all.
  test("carries the comments without the deletions rather than dropping both", async () => {
    const big = Array.from({ length: 4 }, (_, i) => ({
      ...comments[0]!,
      id: `big${i}`,
      text: incompressible(3900, i + 1),
    }));
    const deleted = Array.from({ length: MAX_TOMBSTONES }, (_, i) => ({
      id: incompressibleId(i + 7),
      deleted: 1_700_000_000_000 + i,
    }));
    const full = await encodeComments(big, deleted);
    const lean = await encodeComments(big);
    expect(full.length).toBeGreaterThan(FRAGMENT_MAX_CHARS);
    expect(lean.length).toBeLessThan(FRAGMENT_MAX_CHARS - 1000);
    const result = await buildShareLink({
      source: { kind: "paste" },
      markdown,
      base,
      comments: [full, lean],
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.link.commentsDropped).toBe(false);
    expect(await decodeComments(commentsParam(new URL(result.link.url).hash)!)).toEqual({
      ok: true,
      comments: big,
      deleted: [],
    });
  });

  test("keeps the deletions whenever they fit", async () => {
    const deleted = [{ id: "c9", deleted: 99 }];
    const result = await buildShareLink({
      source: {
        kind: "url",
        url: "https://raw.githubusercontent.com/o/r/main/a.md",
        trusted: true,
      },
      markdown,
      base,
      comments: [await encodeComments(comments, deleted), await encodeComments(comments)],
    });
    if (!result.ok) throw new Error(result.message);
    expect(await decodeComments(commentsParam(new URL(result.link.url).hash)!)).toEqual({
      ok: true,
      comments,
      deleted,
    });
  });

  test("drops and flags the comments when neither value fits", async () => {
    const big = Array.from({ length: 12 }, (_, i) => ({
      ...comments[0]!,
      id: `big${i}`,
      text: incompressible(3900, i + 1),
    }));
    const deleted = [{ id: "c9", deleted: 99 }];
    const result = await buildShareLink({
      source: { kind: "paste" },
      markdown,
      base,
      comments: [await encodeComments(big, deleted), await encodeComments(big)],
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.link.commentsDropped).toBe(true);
    expect(commentsParam(new URL(result.link.url).hash)).toBeNull();
  });
});

describe("hostile link values", () => {
  test.each([
    ["not base64url", "!!!"],
    ["base64 of garbage", "AAAA"],
    ["empty", ""],
  ])("%s is refused as damaged", async (_name, value) => {
    expect(await decodeComments(value)).toEqual({ ok: false, message: DAMAGED_COMMENTS() });
  });

  test("a valid deflate payload that is not a comments file is refused", async () => {
    const { encodeDoc } = await import("../share/fragment");
    expect(await decodeComments(await encodeDoc('{"format":"other"}'))).toEqual({
      ok: false,
      message: DAMAGED_COMMENTS(),
    });
  });
});

describe("hash handling", () => {
  test("removing the comments keeps the document and drops a bare #c=", () => {
    expect(hashWithoutComments("#doc=abc&c=def")).toBe("#doc=abc");
    expect(hashWithoutComments("#c=def")).toBe("");
    expect(hashWithoutComments("#doc=abc")).toBe("#doc=abc");
  });
});
