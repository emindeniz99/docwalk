import { useEffect, useRef } from "react";

/**
 * Runs `print` once, as soon as it is mounted: App mounts it for a print the
 * reader asked for (decision 270) once the deck and the Export menu are both
 * there to do it, since the menu's code loads after the first deck can.
 */
export function PrintWhenReady({ print }: { print: () => void }) {
  const done = useRef(false);
  useEffect(() => {
    // StrictMode runs an effect twice; the reader asked once.
    if (done.current) return;
    done.current = true;
    print();
  }, [print]);
  return null;
}
