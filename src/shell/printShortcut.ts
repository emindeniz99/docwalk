import { isApplePlatform } from "./platform";

/** What of a key press decides; no DOM types, so the unit test can build one. */
interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Whether a key press asks to print (decision 270): Ctrl+P, ⌘P on Apple
 * devices, with no Shift or Alt. Unlike the app's other Mod keys it does not
 * take either of the two: on a Mac Ctrl+P is "line up" in both editors.
 */
export function isPrintShortcut(event: KeyPress, apple: boolean = isApplePlatform()): boolean {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p";
}
