# docwalk-check

Fails a pull request when a Markdown document has a slide that does not fit
or a diagram that cannot be drawn.

It renders each file with docwalk's own app in headless Chromium and reads
the result off the page, so it reports what an audience would see: slides
are paginated and measured after fonts, code colours, Mermaid and images
(decision 180). It does not count lines and it does not change your file.

```text
$ docwalk-check docs/design.md
docs/design.md:7  overflow note  tall-code/1  Does not fit: 1147 px too tall. Scroll inside the slide.
docs/design.md:72  overflow note  text-then-code/2  Does not fit: 1147 px too tall. Scroll inside the slide.
docs/design.md:146  diagram error  broken-diagram/1  This diagram could not be rendered: Parse error on line 4:
docs/design.md: 3 findings in 7 slides (2 overflow notes, 1 diagram error)
```

Each finding names the file and the line where the slide's section starts,
then the slide's address (`<section-id>/<page>`), the form a docwalk link
takes.

## Run it

`docwalk-check` is not on npm yet. Until it is, build it in a docwalk
checkout:

```bash
git clone https://github.com/emindeniz99/docwalk
pnpm --dir docwalk install
pnpm --dir docwalk build
pnpm --dir docwalk exec playwright install chromium
```

Then run the bin from your own repository, so the paths it prints are the
paths of your files:

```bash
node ../docwalk/check/dist/docwalk-check.js docs/design.md README.md
```

The package needs Node 22 or later and Playwright (`^1.64.1`) with its
Chromium; `DOCWALK_CHROMIUM_PATH` points it at another Chromium binary.

### On a pull request

A job that checks the design docs a pull request touches. It checks out
docwalk beside your repository at a commit you choose, builds it and runs
the bin with `--format github`. Pin both actions and the docwalk commit to
full SHAs, and keep the token read-only:

```yaml
name: docs
on:
  pull_request:
    paths: ["docs/**/*.md"]
permissions:
  contents: read
jobs:
  docwalk-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha> # your repository
        with:
          persist-credentials: false
      - uses: actions/checkout@<sha>
        with:
          repository: emindeniz99/docwalk
          ref: <docwalk commit sha>
          path: .docwalk
          persist-credentials: false
      - uses: pnpm/action-setup@<sha>
        with:
          package_json_file: .docwalk/package.json
      - uses: actions/setup-node@<sha>
        with:
          node-version-file: .docwalk/.tool-versions
      - run: pnpm --dir .docwalk install --frozen-lockfile
      - run: pnpm --dir .docwalk build
      - run: pnpm --dir .docwalk exec playwright install --with-deps chromium
      - run: node .docwalk/check/dist/docwalk-check.js --format github docs/*.md
```

This job is written from docwalk's own CI steps and has not been run in a
second repository yet.

## Options

| Option                     | Meaning                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `--format text`            | One line per finding and a summary per file (the default).          |
| `--format json`            | One object: `findings` (the total) and `files`, each with its list. |
| `--format github`          | Workflow commands; GitHub shows them as annotations on the diff.    |
| `--level <auto\|1-6\|1,3>` | The slide level, as the app's `?level=`. Default `auto`.            |
| `--timeout <seconds>`      | The longest wait for one document. Default 60.                      |

Exit codes: `0` no findings, `1` findings, `2` a usage error or a run that
broke (an unreadable file, no browser, a timeout). A CI step can tell "the
document has findings" from "the check did not run".

## What counts

- **Overflow note:** a slide that shows docwalk's note, the same slides the
  app's status bar counts. That includes a block too tall or too wide for a
  slide and a diagram too small to read at slide size.
- **Diagram error:** a Mermaid diagram that could not be drawn.

There is no list of accepted findings: a finding goes away when the slide
fits.

## Limits

- The result is Chromium's. Page cuts can differ a little in Firefox and
  Safari.
- Images are not loaded. Remote images stay blocked, as in the app, and a
  relative path has no file behind it here. The report counts them, because
  a slide measured without its image may be taller in a talk.
- A file over docwalk's 2 MB document limit is refused.

## Network

The check serves the app from `127.0.0.1`, hands it the document inside the
browser and aborts every request to another origin. A document cannot make
the machine call out; a request the page tried anyway is printed as a
warning.
