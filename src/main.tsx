import { type ComponentType, lazy, StrictMode, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
// First: picks the UI language and sets <html lang> before any text renders.
import { ariaLocale, useLocale } from "./i18n/locale";
import { lazyPart } from "./shell/lazyPart";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "virtual:docwalk-tokens.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("docwalk: #root element missing from index.html");

// The presenter window and the phone remote (decision 8) are the same build
// opened with ?view=presenter or ?view=remote#room=..&k=..
const view = new URLSearchParams(location.search).get("view");

// The editor and deck (reveal.js, the parser, the sample doc) load only in the
// main view, so the presenter window and the phone remote do not download them.
const App = lazyPart(() => import("./App").then((m) => ({ default: m.App })));

// Loaded only in the presenter window, so the audience page does not ship it.
const PresenterView = lazyPart(() =>
  import("./presenter/PresenterView").then((m) => ({ default: m.PresenterView })),
);

// The phone remote loads no document and no deck: only its own small module.
const RemoteView = lazyPart(async () => {
  const [{ RemoteView: View }, { parseJoinFragment }] = await Promise.all([
    import("./remote/RemoteView"),
    import("./remote/crypto"),
  ]);
  const creds = parseJoinFragment(location.hash);
  return { default: () => <View creds={creds} /> };
});

// Service worker and update prompt (decision 11), main view of a production build only. Without
// its code the page works and there is only no prompt, so nothing is said (decision 206).
const PwaUpdates = lazy<ComponentType>(() =>
  import("./pwa/PwaUpdates").then(
    (m) => ({ default: m.PwaUpdates }),
    () => ({ default: () => null }),
  ),
);

/**
 * React Aria's own strings and formats (dates, the select's and search
 * field's labels, collation in the palette filter) follow the UI language.
 * Each page root below also calls useLocale(), so its own text follows.
 */
function Localized({ children }: { children: ReactNode }) {
  return <I18nProvider locale={ariaLocale(useLocale())}>{children}</I18nProvider>;
}

// index.html's check found a browser below the floor and wrote its notice
// into #root (decision 78); mounting would replace it with a page that fails.
if (!root.hasAttribute("data-unsupported")) mount(root);

function mount(container: HTMLElement) {
  createRoot(container).render(
    <StrictMode>
      <Localized>
        {view === "presenter" ? (
          <Suspense fallback={null}>
            <PresenterView />
          </Suspense>
        ) : view === "remote" ? (
          <Suspense fallback={null}>
            <RemoteView />
          </Suspense>
        ) : (
          <>
            <Suspense fallback={null}>
              <App />
            </Suspense>
            {import.meta.env.PROD && (
              <Suspense fallback={null}>
                <PwaUpdates />
              </Suspense>
            )}
          </>
        )}
      </Localized>
    </StrictMode>,
  );
}
