# What GitHub does with YAML front matter

Measured on 2026-12-24 for decision 217. GitHub's docs and its public
`github/markup` repository do not say how front matter is found
(`github/markup`'s README does not mention it; the 2013 blog post about it
could not be read from here). Its renderer can be asked instead: commit
`6ad942a` holds 44 small files in `docs/research/front-matter-cases/`, and
GitHub returns each one as the HTML its file page shows:

```sh
gh api "repos/emindeniz99/docwalk/contents/docs/research/front-matter-cases/basic.md?ref=6ad942a" \
  -H "Accept: application/vnd.github.html"
```

## The rule those answers follow

1. The first line is `---`, with nothing before it (a blank line, a space or
   a byte order mark stops it) and only spaces or tabs after it.
2. The first later line that is `---` and spaces, not indented, closes it.
   `...`, `----` and an indented `---` do not. Nothing between them, or no
   closing line, is no front matter.
3. The text between is read as YAML. A mapping becomes a table. Any other
   value (text, a list, only a comment) leaves the whole block Markdown.
   Text YAML cannot read becomes an error box with the source under it.

| Case                                                                                                                                                                                                                                                                              | GitHub shows                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `basic`, `blank-inside`, `crlf`, `duplicate-keys`, `end-of-file`, `fence-in-scalar`, `flow-mapping`, `markup`, `no-value`, `prose-with-colon`, `quoted-key`, `space-after-close`, `space-after-open`, `spaced-key`, `tab-after-open`, `text-after-close`, `title-no-h1`, `values` | A table                        |
| `blank-line-first`, `blank-only`, `bom`, `dots-close`, `empty`, `four-dashes-close`, `four-dashes-open`, `heading-inside`, `indented-close`, `indented-open`, `list`, `no-space-colon`, `scalar`, `scalar-paragraphs`, `toml`, `unclosed`, `word-after-open`, `yaml-comment-only` | Markdown, as without the rule  |
| `alias`, `bold-label`, `four-then-three-close`, `invalid`, `invalid-second-line`, `prose-two-lines-colon`, `tab-indent`, `tag`                                                                                                                                                    | "Error in user YAML", a source |

`prose-with-colon` is the case to know: a document that opens with a line,
the sentence `Note: read this first.` and another line shows that sentence as
a table on GitHub.

## The table

One row per key, the key in a `<th>`. HTML and Markdown in a value stay
text; a bare URL becomes a link. Lists and mappings become tables inside the
cell. Values pass through YAML first, so `yes` shows as `true` (as a key
too), `1.50` as `1.5` and `0x1F` as `31`. Of two equal keys the last one
stays. A `title` opens no heading.

## Not checked

A lone carriage return as the line ending, and what the mobile app shows.
