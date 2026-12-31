import { useSyncExternalStore } from "react";
import { BLOCKED_IMAGE_CLASS, BLOCKED_IMAGE_SRC, loadedPictures } from "./toHtml";

/**
 * The viewer's side of the remote-image gate (decision 33): a blocked image
 * loads on click or Enter, or every remote image loads when the "always
 * load" setting is on. The setting is a per-browser viewer preference, not a
 * secret, so it lives in `localStorage`.
 */
export const LOAD_REMOTE_IMAGES_KEY = "docwalk.loadRemoteImages";

/**
 * Loads one blocked image. The URL is checked again here, so only an https
 * URL is ever loaded, whatever ended up in `data-docwalk-src`. Returns whether it loaded.
 */
export function loadBlockedImage(img: HTMLImageElement): boolean {
  const src = img.getAttribute(BLOCKED_IMAGE_SRC);
  if (!src || !URL.canParse(src, document.baseURI)) return false;
  const url = new URL(src, document.baseURI);
  if (url.protocol !== "https:") return false;
  for (const attr of [BLOCKED_IMAGE_SRC, "role", "tabindex", "aria-label", "title"]) {
    img.removeAttribute(attr);
  }
  img.classList.remove(BLOCKED_IMAGE_CLASS);
  img.src = url.href;
  return true;
}

/**
 * A picture that fails is not remembered (decision 268), or later builds would show it broken,
 * with no button to ask for it again.
 */
function forgetFailed(event: Event): void {
  if (event.target instanceof HTMLImageElement) loadedPictures.delete(event.target.src);
}

/** Hears each picture the reader loads under a root. */
type OnLoaded = (img: HTMLImageElement) => void;

/** Loads the blocked image an event landed on, if any, and returns it. */
function loadFromEvent(event: Event, onLoaded?: OnLoaded): HTMLImageElement | null {
  const img =
    event.target instanceof Element
      ? event.target.closest<HTMLImageElement>(`img.${BLOCKED_IMAGE_CLASS}`)
      : null;
  if (!img || !loadBlockedImage(img)) return null;
  // The reader asked for this address: later builds show it too (decision 268).
  loadedPictures.add(img.src);
  // On the element too: a build may have taken it out of the page before it fails.
  img.addEventListener("error", forgetFailed, { once: true });
  onLoaded?.(img);
  // The first activation only loads: it must not follow a surrounding link
  // or reach reveal.js, which reads Space as "next slide".
  event.preventDefault();
  event.stopPropagation();
  return img;
}

function loadFromKey(event: KeyboardEvent, onLoaded?: OnLoaded): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  const img = loadFromEvent(event, onLoaded);
  // No button any more, and still the keyboard's place, or it fell back to the page. Once the
  // image is here it is a tab stop again (`markFocusTarget`).
  if (!img) return;
  img.tabIndex = -1;
  img.focus({ preventScroll: true });
}

/** Click, Enter or Space on a blocked image under `root` loads it. Returns the cleanup. */
export function enableClickToLoad(root: HTMLElement, onLoaded?: OnLoaded): () => void {
  const click = (event: Event) => void loadFromEvent(event, onLoaded);
  const key = (event: KeyboardEvent) => loadFromKey(event, onLoaded);
  // For every later build's copy, and kept: added twice, it is still one listener. `error`
  // does not bubble, so it is heard on the way down.
  document.addEventListener("error", forgetFailed, true);
  root.addEventListener("click", click);
  root.addEventListener("keydown", key);
  return () => {
    root.removeEventListener("click", click);
    root.removeEventListener("keydown", key);
  };
}

const listeners = new Set<() => void>();
let current: boolean | null = null;

function readStored(): boolean {
  try {
    return localStorage.getItem(LOAD_REMOTE_IMAGES_KEY) === "true";
  } catch {
    return false;
  }
}

function getLoadRemoteImages(): boolean {
  current ??= readStored();
  return current;
}

export function setLoadRemoteImages(on: boolean): void {
  current = on;
  try {
    if (on) localStorage.setItem(LOAD_REMOTE_IMAGES_KEY, "true");
    else localStorage.removeItem(LOAD_REMOTE_IMAGES_KEY);
  } catch {
    // Storage can be unavailable (private mode); the setting still applies for this visit.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The "always load remote images" setting; views that render Markdown re-render when it changes. */
export function useLoadRemoteImages(): boolean {
  return useSyncExternalStore(subscribe, getLoadRemoteImages);
}
