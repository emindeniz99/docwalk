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

A minute of the sample document with a slide every 10 s came to 2.6 MB, near
160 MB for an hour. The ceiling at 4 Mbit/s is 1.8 GB for an hour of constant
motion.

Chrome writes a length into the MP4's header when it holds one fragment (under
5 s) and 0 otherwise. Chromium and ffmpeg give the right length for such a file.
[A test by Pipe](https://blog.addpipe.com/duration-in-mp4-files-produced-by-chrome-safari/)
found that VLC does too and that Windows 11's Media Player shows no length and
does not seek. Nobody has checked that here.
