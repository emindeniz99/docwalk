/** The first wait before a new build, which images that come one by one share; it doubles with each build. */
const SHARE_MS = 1000;
const LONGEST_SHARE_MS = 60_000;
/** How soon a build that must not start now is tried again. */
const BUSY_MS = 250;

/**
 * When to build again for a font or an image that came after a build had
 * stopped waiting for it (decisions 211 and 223). Call `late` for each
 * arrival and `stop` once the build is replaced. `builds` counts the new
 * builds so far: a host that hands out image after image, each one late,
 * gets fewer and fewer. While `busy` says so, `rebuild` waits.
 */
export function lateBuild(
  builds: number,
  rebuild: () => void,
  busy: () => boolean = () => false,
): { late: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const wait = (ms: number) => {
    timer = setTimeout(() => (busy() ? wait(BUSY_MS) : rebuild()), ms);
  };
  return {
    late() {
      if (!stopped && timer === undefined) wait(Math.min(SHARE_MS * 2 ** builds, LONGEST_SHARE_MS));
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
