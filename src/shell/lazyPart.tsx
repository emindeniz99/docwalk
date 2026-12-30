import { type ComponentType, lazy, useEffect } from "react";
import { m } from "../paraglide/messages.js";

/** The app's own notice, once the app is there to show one. */
let tellApp: ((message: string) => void) | null = null;

/** Who shows that a part's code did not load; the function returned takes it back. */
export function onPartFailure(tell: (message: string) => void): () => void {
  tellApp = tell;
  return () => {
    if (tellApp === tell) tellApp = null;
  };
}

/**
 * The same notice for code a part fetches by itself (the exporters'). False when there is no app
 * to show it, so the caller says it in its own place.
 */
export function tellPartFailed(message: string): boolean {
  tellApp?.(message);
  return tellApp !== null;
}

/**
 * Loads the page again, the lost code included: WebKit keeps a script that failed in its memory
 * cache and a plain reload asks for nothing, so each preloaded script is fetched anew first.
 */
export async function reloadPage(): Promise<void> {
  const scripts = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]');
  await Promise.allSettled([...scripts].map(({ href }) => fetch(href, { cache: "reload" })));
  location.reload();
}

/**
 * React's `lazy` for a part of the app whose code may not load (decision 206):
 * the connection was lost, or a new version replaced the files. React would
 * unmount the whole page; here the part stays empty and `message` says so each
 * time the reader opens it, in the app's notice or, with no app on the page, in
 * the part's own place. `lazy` keeps a failure for the life of the page, and so
 * does Chromium's module map, so the way to try again is a reload.
 */
// `any`, as in React's own `lazy`: the parts' props differ.
// oxlint-disable-next-line typescript/no-explicit-any
export function lazyPart<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
  message: () => string = m.part_load_failed,
) {
  function Failed() {
    useEffect(() => tellApp?.(message()), []);
    if (tellApp) return null;
    return (
      <div role="alert" className="docwalk-notice" data-tone="error">
        <span>{message()}</span>
        <button type="button" className="docwalk-button" onClick={() => void reloadPage()}>
          {m.part_reload()}
        </button>
      </div>
    );
  }
  return lazy(() =>
    load().catch((error: unknown) => {
      reportError(error);
      return { default: Failed as unknown as T };
    }),
  );
}
