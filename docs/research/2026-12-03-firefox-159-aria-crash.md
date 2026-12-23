# Firefox 159 crashes on `ariaLabelledByElements` (2026-12-03)

Dependabot's PR #11 moved `playwright` and `@playwright/test` from 1.64.1 to
1.65.1. On CI run 46057040916, 14 Firefox e2e tests failed with
`frame.evaluate: Page crashed`, and every one of them had just called axe.
Playwright 1.65.1 drives its Firefox 159 build (revision 1572); 1.64.1 drives
Firefox 157 (revision 1555). The branch `deps/minor-and-patch-2026-12` keeps
1.64.1 for this reason.

## What crashes

Measured in the cloud container against one production build of the branch:

1. `e2e/a11y.spec.ts` on Firefox 159 failed 3 of 11 (share dialog, join
   dialog, presenter window; CI had share, join and phone remote). Browser
   logs showed the content process exiting on signal 11.
2. Plain `axe.run` from axe-core 4.14.0 on the open share dialog crashed it
   too, so `@axe-core/playwright` plays no part.
3. Run one rule at a time, only `label` crashed. Within the page, only the
   dialog's link field (`.docwalk-share-input`, read-only, `aria-labelledby`
   pointing at a `<label for>`) crashed it.
4. Run one check of `label` at a time, only `aria-labelledby` crashed.
   Inside it, `axe.commons.aria.arialabelledbyText` crashed on each of three
   tries, while the text of the label itself computed fine.
5. axe reads the property behind the attribute (`getIdrefsValue`). A script
   with no axe at all, `field.ariaLabelledByElements`, crashed the page.

The script beside this note,
[`2026-12-03-firefox-159-aria-crash.mjs`](./2026-12-03-firefox-159-aria-crash.mjs),
runs step 5 and two controls. The Firefox 157 column is its output; the
Firefox 159 column comes from the same reads made during the narrowing, before
the 159 build was removed from the container.

| Probe                               | Firefox 157 (1.64.1) | Firefox 159 (1.65.1) |
| ----------------------------------- | -------------------- | -------------------- |
| link field `ariaLabelledByElements` | the `<label>`'s id   | page crashed         |
| dialog `ariaLabelledByElements`     | one id               | one id               |
| fresh `<span>` and `<input>` pair   | the `<span>`'s id    | the `<span>`'s id    |

## What is not known

- On a bare page the same read did not crash: a `<label for>` with a
  read-only input that names it in `aria-labelledby` and holds a
  15,000-character value, or the same pair inside `role="dialog"`. Something
  else in docwalk's page is needed, and it was not narrowed down.
- Only Playwright's patched Firefox build was tried. Whether stock Firefox
  159 crashes the same way, for a user whose screen reader reads that field,
  is unknown.
- Playwright 1.65.2 (2026-12-01) was too new to install under the 7-day
  `minimumReleaseAge`. Its release notes list only a dependency bump.

## What to do next

Before taking Playwright 1.65 or later, run `e2e/a11y.spec.ts` on its Firefox
build, or run the script above. If it still crashes, narrow the page down to a
small reproduction and report it to Playwright, since the crash happens inside
their Firefox build.

## Resolved with Playwright 1.66.0 (2026-12-23)

Playwright 1.66.0 (2026-12-10) drives Firefox 162 (revision 1586). The script
ran against one production build of `deps/2026-12-23` on three Firefox builds,
each from a Playwright install of its own:

| Probe                               | 157 (1.64.1) | 159 (1.65.1) | 162 (1.66.0)    |
| ----------------------------------- | ------------ | ------------ | --------------- |
| link field `ariaLabelledByElements` | one id       | page crashed | one id          |
| dialog `ariaLabelledByElements`     | one id       | one id       | one id          |
| fresh `<span>` and `<input>` pair   | one id       | one id       | one id          |
| runs                                | 1            | 2, both same | 3, all the same |

The fix is in the browser: 159 still crashes on the same docwalk build. `e2e/a11y.spec.ts` passes on Chromium 160, Firefox 162 and
WebKit 27.2 (33 tests). Branch `deps/playwright-1.66` takes 1.66.0 and deletes
the two Dependabot rules.

Still unknown: which Firefox change fixed it, and whether stock Firefox 159
crashed the same way. 1.66.1 (2026-12-17) ships Firefox revision 1589, which
was not run.
