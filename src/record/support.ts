/**
 * Whether this browser can record the deck and nothing else (decision 219):
 * Element Capture, in Chrome and Edge 132 and later on a computer. Apart from
 * the capture itself, so the first load carries this test and not the recorder.
 * `mediaDevices` is missing on a page that is not served securely.
 */
export function canRecord(): boolean {
  return (
    typeof (globalThis as { RestrictionTarget?: unknown }).RestrictionTarget === "function" &&
    typeof MediaRecorder === "function" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
  );
}
