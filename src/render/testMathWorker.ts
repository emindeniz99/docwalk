import { startMathWorker } from "./mathRender";

/**
 * For tests: math workers whose first one never answers, then the app's own.
 * The first loops for ever on its own thread, as a formula past every
 * deadline does on any machine, so only `terminate()` ends it.
 */
export function endlessThenReal(): { make: typeof startMathWorker; count: () => number } {
  const code = 'postMessage({ kind: "ready" }); onmessage = () => { while (true); };';
  let used = 0;
  return {
    make: () => {
      if (used++ > 0) return startMathWorker();
      const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      return worker;
    },
    count: () => used,
  };
}
