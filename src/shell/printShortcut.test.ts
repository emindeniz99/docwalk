import { describe, expect, test } from "vitest";
import { isPrintShortcut } from "./printShortcut";

/**
 * Decision 270: Ctrl+P prints the slides, ⌘P on Apple. Ctrl+P on a Mac moves
 * up a line in both editors, so it must not count there.
 */
const key = (over: Partial<Parameters<typeof isPrintShortcut>[0]> = {}) => ({
  key: "p",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...over,
});

describe("the print shortcut", () => {
  test("is Ctrl+P off Apple devices, with Caps Lock too", () => {
    expect(isPrintShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isPrintShortcut(key({ ctrlKey: true, key: "P" }), false)).toBe(true);
    expect(isPrintShortcut(key({ metaKey: true }), false)).toBe(false);
  });

  test("is ⌘P on Apple devices, and Ctrl+P stays the editors' line up", () => {
    expect(isPrintShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isPrintShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, metaKey: true }), true)).toBe(false);
  });

  // Ctrl+Shift+P opens a private window or an editor's command list; AltGr arrives as Ctrl+Alt.
  test("leaves every other combination alone", () => {
    expect(isPrintShortcut(key({ ctrlKey: true, shiftKey: true, key: "P" }), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isPrintShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isPrintShortcut(key(), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, key: "k" }), false)).toBe(false);
  });
});
