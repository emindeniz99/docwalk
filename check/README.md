# docwalk-check

Fails a pull request when a Markdown document has a slide that does not fit
or a diagram that cannot be drawn, and warns about a diagram too small to
read at slide size.

It renders each file with docwalk's own app in headless Chromium and reads
the result off the page, so it reports what an audience would see: slides
are paginated and measured after fonts, code colours, Mermaid and images
(decision 180). It does not count lines and it does not change your file.

```text
$ docwalk-check docs/design.md
docs/design.md:9  error  overflow note  tall-code/1  Does not fit: 1147 px too tall. Scroll inside the slide.
docs/design.md:76  error  overflow note  text-then-code/2  Does not fit: 1147 px too tall. Scroll inside the slide.
docs/design.md:148  error  diagram error  broken-diagram/1  This diagram could not be rendered: Parse error on line 4:
docs/design.md:155  warning  overflow note  wide-diagram/1  1 diagram is too small to read here. Click to open full screen.
docs/design.md: 3 errors, 1 warning in 8 slides
```

Each finding names the file and the line of the block that causes it: the
block that sticks out of the slide, or the diagram that failed or is too
small. Where no one block is to blame, it is the line where the slide's
section starts. Then come its severity and the slide's address
(`<section-id>/<page>`), the form a docwalk link takes.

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
| `--strict`                 | Warnings fail the run too.                                          |
| `--accept <file>`          | A list of accepted findings that do not fail the run (below).       |
| `--write-accept <file>`    | Write the current findings to such a list.                          |

Exit codes: `0` no errors (warnings are allowed unless `--strict`), `1` an
error, or a warning under `--strict`, `2` a usage error or a run that broke
(an unreadable file or list, no browser, a timeout). A CI step can tell "the
document has findings" from "the check did not run".

## What counts

- **Overflow note, error:** a slide whose content does not fit: a block too
  tall or too wide for the slide, a code block or equation wider than it, or
  a diagram clipped in its frame.
- **Overflow note, warning:** a slide whose only note is a diagram too small
  to read at slide size. The audience can still open it full screen, so it
  fails the run only with `--strict`. A slide whose note also says its
  content does not fit is one error.
- **Diagram error:** a Mermaid diagram that could not be drawn. Always an
  error.

Together these are the slides the app's status bar counts. In `json` every
finding has a `severity` (`error` or `warning`) and the object has `errors`
and `warnings` totals; `github` prints errors as `::error` and warnings as
`::warning`, which GitHub shows in yellow. `--strict` changes the exit code
only, not the severity printed.

## Accepted findings

A document you cannot fix today can still be checked for new findings. Write
what the check finds now to a list, commit it, and give it to every run:

```bash
docwalk-check --write-accept .docwalk-accepted.json docs/*.md
docwalk-check --accept .docwalk-accepted.json docs/*.md
```

```json
{
  "version": 1,
  "accepted": [
    {
      "file": "docs/design.md",
      "kind": "overflow-note",
      "address": "tall-code/1",
      "note": "Does not fit: 1147 px too tall. Scroll inside the slide."
    }
  ]
}
```

An entry matches a finding by its file, kind, slide address and note. It
holds no line number, and the pixel amounts in a note do not count, since
fonts differ between machines. Editing the file elsewhere keeps the entry
matching; renaming the section or moving the block to another page does not.
One entry accepts one finding, so a second diagram that fails the same way on
the same slide is a new finding.

- Accepted findings are not printed and do not fail the run, under `--strict`
  too. The summary counts them; `json` lists them under each file's
  `accepted`.
- An entry for a checked file that matches nothing is reported as stale
  (`stale` in `json`, a notice in `github`). It does not fail the run. Delete
  it, or write the list again. Entries for files you did not check are left
  alone.
- `file` is the path from the folder you run the check in.
- `--write-accept` replaces the list with what this run found, so give it
  every file the list covers. The run then exits 0.
- A list that is missing or malformed stops the run with exit 2.

## Limits

- The result is Chromium's. Page cuts can differ a little in Firefox and
  Safari.
- Remote images stay blocked, as in the app. The report counts them, and
  any local image it could not load, because a slide measured without its
  image may be taller in a talk.
- A file over docwalk's 2 MB document limit is refused.

## Local images

An image with a relative path (`![chart](img/chart.png)`) loads from the
folder the Markdown file sits in, so the slide is measured with it. The
check serves that folder for the one document and hands out images only.
A path that leaves the folder, with `..` or through a symlink, gets nothing,
and the image counts as not loaded.

## Network

The check serves the app and the document's folder from `127.0.0.1`, hands
it the document inside the browser and aborts every request to another
origin. A document cannot make the machine call out; a request the page
tried anyway is printed as a warning.
