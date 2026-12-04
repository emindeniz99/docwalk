# Browser tests that fail under load (2026-12-04)

Four browser tests failed now and then in `pnpm check` on a busy machine and
passed when run again. This note records how they were reproduced, what each
one raced, what changed, and the counts before and after. Branch
`test/load-flakes`.

## Reproducing the load

Earlier attempts pinned a test file to two busy cores with `taskset` and
passed 40 of 40. They missed the condition that matters. Vitest starts
`availableParallelism() - 1` browser test files at once, and `taskset` makes
that figure 1, so a pinned run starts one file at a time. `pnpm check` on four
cores starts three, each in its own page of one Chromium, and those pages
compete for the CPU. A `requestAnimationFrame` probe in each of three parallel
pages measured 60 frames a second: Chromium does not throttle them, they
starve.

[`2026-12-04-load-flakes.sh`](./2026-12-04-load-flakes.sh) runs Vitest N times
on two cores that spinning shells keep busy and passes `--maxWorkers` through:

```sh
mise exec -- docs/research/2026-12-04-load-flakes.sh 10 4 \
  --project browser --maxWorkers=3 \
  src/App.browser.test.ts src/presenter/pacing.browser.test.ts \
  src/presenter/presenter.browser.test.ts src/render/highlight.browser.test.ts
```

Machine: 4 cores, Linux, Chromium through Vitest Browser Mode with
Playwright. "Load" below is the one-minute load average at the end of a run.
During the first runs another agent ran Lighthouse on the same machine,
unpinned, so the before runs saw more load than the after runs with four
spinners. The pass with eight spinners brings the after load back near it.

## Counts

| Run                              | Spinners | Load    | Runs | Pen | Pacing | Presenter | cpp |
| -------------------------------- | -------- | ------- | ---- | --- | ------ | --------- | --- |
| Before                           | 4        | 13–23   | 5    | 0   | 1      | 5         | 2   |
| Test fixes, old worker watchdog  | 4        | 8.8–16  | 10   | 0   | 0      | 0         | 1   |
| All fixes                        | 4        | 6.8–8.5 | 10   | 0   | 0      | 0         | 0   |
| All fixes, with the pen probe    | 8        | 10–13   | 25   | 0   | 0      | 0         | 0   |
| All fixes and the sanitizer wait | 8        | 9.3–12  | 15   | 0   | 0      | 0         | 0   |

Each cell counts runs in which that test failed. The pass with the pen probe
also failed a fifth test in 4 runs; the last section covers it. Each file alone, pinned the
same way with Vitest's default workers, passed: pacing 10 of 10, highlight 10
of 10.

## Pacing: "pause holds the time…" took more than 15 s

The test moved a fake clock eight minutes on with
`vi.advanceTimersByTimeAsync`. After each fake timer it fires, that call waits
for a real `setTimeout`, which Chromium clamps to at least 4 ms. The presenter
window runs a timer every second (the elapsed clock) and one every two (the
heartbeat), so eight minutes cost 720 real timer turns. Alone, the test took
4.3 to 7.2 s; beside two other files on two busy cores it took 16.6 s and hit
the 15 s limit.

None of those timers awaits anything, so firing them back to back with
`vi.advanceTimersByTime` ends in the same state. `tick` now does that and then
lets React commit. The test takes 0.3 to 0.8 s under load.

## Presenter: a long document read as "Disconnected"

The three tests in "a long document" build 40 previews. The fake channel
delivered one state and then went silent, while the real audience
(`startPresenterBridge`) answers every hello the window sends each
`HEARTBEAT_MS`. Under load the build took longer than `DISCONNECT_AFTER_MS`
(5 s), so the window declared the audience gone, and the status line shows
"Disconnected" ahead of "rendering". It failed 5 of 5 before runs.

`fakeChannel({ answersHellos: true })` answers each hello with the last state
delivered, as the real audience does. The test that checks "Disconnected"
keeps the silent channel. Under load the long build takes 4.3 to 9.0 s and
passes.

## cpp: the grammar load outlasted the wait, and the worker watchdog

The cpp grammar is a chunk to fetch and a grammar to compile and warm up in
the worker (decision 173). A probe timed the cold load:

| Machine                       | typescript | cpp       |
| ----------------------------- | ---------- | --------- |
| Idle                          | 455 ms     | 1,484 ms  |
| Three files on two busy cores | 2.4–3.1 s  | 2.8–5.5 s |

`highlightCode` gives up after `HIGHLIGHT_TIMEOUT_MS` (5 s) and the deck
measures plain blocks (decision 115), so the test raced a bounded load against
a 5 s wait. The test now loads the grammar with `loadTokenizer` before it
renders, and the wait covers only the block.

That fix left 1 failure in 10 runs, at 11.4 s. The probe showed why: in 1 of 5
loaded runs the client returned no tokenizer, because the worker watchdog
(decision 76, `SILENCE_MS` = 5 s) had stopped the worker in the middle of the
cpp load. A load runs no document text, so no document can make it hang, but
the watchdog armed for loads as well as blocks. Decision 201 arms it only
while the worker is on a block; a block queued behind a load starts its wait
when the load answers. Two tests in `shikiClient.browser.test.ts` failed
before the change and pass after it. `highlightWorker.browser.test.ts` had a
silent worker that ignored the load too; it now answers loads and stays silent
on blocks. Under load the cpp test takes 2.1 to 7.1 s and passes.

## Pen marks across a deck rebuild: not reproduced

The test failed once in a full `pnpm check` at load 17 (expected 0, got -1 at
line 190). It passed in all 65 loaded parallel runs above. A probe copy of the
test recorded every deck rebuild, editor change and move of the annotation
layer, and failed if a rebuild came late or a count was off; it passed 25 of
25 with eight spinners. Typing makes exactly one rebuild. The layer leaves the
deck for about 200 ms and comes back before `penLayerOn` returns.

Ruled out: the layer's start (`penLayerOn` waits for it), `storage` events
from other files (Vitest's browser files do not share `localStorage`), a
rebuild started by a dependency of the deck's effect (all stay stable), a
null document, a section or level change, a reload of the comments key (that
gives 0 at line 193, not -1), and throttled frames (60 a second). A -1 at line
190 still needs a second rebuild that nothing found starts.

## Found on the way: the sanitizer preview

With eight spinners a fifth test failed: "previews go through the same
sanitizer as the deck" in `presenter.browser.test.ts` waited 1 s for the
first preview and saw none. It failed 4 of 25 runs in the pass above, 5 of 12
and 5 of 10 in two more, and 0 of 25 with four spinners. A copy of the test
standing alone in another file passed 12 of 12.

A probe in a copy of the whole file logged the five failures. The preview
waits for its images to load or fail (`settled` in `src/deck/measure.ts`), and
the test's hostile `<img src="x" onerror=…>` sends a request for `x` to the
Vitest server, itself pinned to the busy cores. That request took 0.81 to
1.03 s; the preview showed 50 to 100 ms after it answered:

```text
52   delivered
113  decode start x
933  decode fail x
941  resource /x start 112 took 821
976  shown
```

The test now waits for the request for `x` to answer, through a
`PerformanceObserver` on resource entries, and then gives the preview the same
1 s poll as before. The image stays: a request that fails is what would run a
surviving `onerror`. After: 0 of 15 runs with eight spinners, the test taking 0.4 to 1.3 s.
