# Recording a walkthrough in the browser (2026-12-24)

What decision 219 rests on. `2026-12-24-recording.mjs` beside this note repeats
the measurements. They come from Chromium 160 (Playwright 1.66, new headless) on
Linux, with a fake microphone.

## Who can record the deck alone

| Browser                | `getDisplayMedia`        | Element Capture | docwalk offers it |
| ---------------------- | ------------------------ | --------------- | ----------------- |
| Chrome, Edge, computer | 72, 79                   | 132             | yes, from 132     |
| Firefox, computer      | 66                       | no              | no                |
| Safari, Mac            | 13                       | no              | no                |
| Safari, iPhone, iPad   | 27                       | no              | no                |
| Chrome, Android        | no (72 to 88 refused it) | no              | no                |
| Firefox, Android       | no (66 to 79 refused it) | no              | no                |

Sources: MDN's compatibility data at `6318d05`
([MediaDevices](https://github.com/mdn/browser-compat-data/blob/main/api/MediaDevices.json),
[RestrictionTarget](https://github.com/mdn/browser-compat-data/blob/main/api/RestrictionTarget.json)),
[Chrome's guide](https://developer.chrome.com/docs/web-platform/element-capture),
the [draft](https://screen-share.github.io/element-capture/). Mozilla's position
is [negative](https://github.com/mozilla/standards-positions/issues/857) (2023,
over capturing what the user cannot see). WebKit has
[given none](https://github.com/WebKit/standards-positions/issues/280).

`preferCurrentTab` and `selfBrowserSurface` are Chromium's too. Firefox and
Safari have `MediaRecorder` (Safari from 14.1), so the missing piece there is a
capture that leaves out what is drawn over the slide.

## What the restriction does

- This tab's track takes `restrictTo`. Another tab's track refuses it with
  `NotAllowedError: Invalid target.` The track of a window or a screen has no
  such method. docwalk uses the refusal to know that the presenter picked
  something else.
- A black sheet over the whole page, `z-index` 2000, left the recorded slide
  unchanged (`e2e/record.spec.ts`).
- The element needs `isolation: isolate`. The focus view is `position: fixed`
  with a `z-index` and still gave no pictures without it: the promise resolved,
  and the file kept the last picture of the slide.
- The first pictures after presenting starts still show the editor's preview.
  docwalk waits until the picture has the stage's shape.

## The file

| Recorder                            | Data arrives                | Played back in Chromium |
| ----------------------------------- | --------------------------- | ----------------------- |
| MP4, H.264, default key frames      | all of it at the end (16 s) | to the end              |
| MP4, H.264, a key frame every 5 s   | every 5 s                   | to the end              |
| the same, element resized after 3 s | every 5 s                   | fails at the resize     |
| WebM, VP8 or VP9, element resized   | every second                | to the end              |

Chrome's own console warns about the third row: with `avc1` the frame size must
not change. So docwalk draws each picture into a 1920x1080 canvas and records
that. In a 70 s test with the default key frames, Chrome held everything back
for 68 s.

A minute of the sample document with a slide every 10 s came to 2.6 MB, and an
hour with fewer changes to 117 MB. The ceiling at 4 Mbit/s is 1.8 GB for an hour of constant
motion.

## The length

Chrome writes the header before it knows the length: 0 for the film when the
file has more than one fragment (over 5 s), and the first fragment's for each
track. What the engines of Playwright 1.66 make of it:

| File                                  | Chromium | Firefox  | WebKit   |
| ------------------------------------- | -------- | -------- | -------- |
| An hour, as Chrome wrote it           | 3604.5 s | 0.14 s   | 4.94 s   |
| The same, length fields filled in     | 3604.5 s | 3604.3 s | 3604.3 s |
| 91 s from the build, fields filled in | 91.0 s   | 91.0 s   | 91.0 s   |

With the fields filled in, all three seek to the middle and to near the end.
In the hour-long file WebKit took 6 s to reach the middle and over 8 s to reach
57 minutes: the file has no index at its start. `src/record/mp4Length.ts` changes
`mvhd`, `tkhd` and `mdhd` in place, 17 bytes in the hour-long file, in 2 ms and
without reading the rest of its 117 MB.

[A test by Pipe](https://blog.addpipe.com/duration-in-mp4-files-produced-by-chrome-safari/)
found that Windows 11's Media Player shows no length for Chrome's MP4 files and
does not seek. Nobody has tried a file with the fields filled in there.

## Still slides

A redraw once a second had no use: Chromium's capture sends a picture of a
still slide about once a second by itself. 25 s of one slide gave 88 and 91
pictures with the redraw and 61 and 66 without it, to the end both times.

## The last moment

A change of slide reaches the file about a quarter of a second after the key.
Stopped 100 ms after the change, 1 of 6 files ended on the new slide; after
200 ms 3 of 6, after 300 ms 6 of 6. On 2 cores shared with two spinning
processes it was 0 of 6 after 250 ms and 6 of 6 after 500 ms. A last slide
that stands still stays on show to the end of the voice.

A test that reads a picture from a file must wait for that picture. Chromium
can fire `seeked` before the new picture is on show, and `drawImage` then gives
the one before: 5 of 600 seeks on an idle machine, and one CI run, whose file
held the right pictures. `requestVideoFrameCallback` says which one is on show;
waiting for it as well gave 0 of 600.
