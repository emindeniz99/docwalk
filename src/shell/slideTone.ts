import { useEffect, useRef } from "react";
import type { DeckController } from "../deck/controller";

/**
 * The slide tone (decision 209): a soft, short tone on each slide change while
 * presenting, higher the further the slide is in the deck, for a presenter who
 * cannot see that the slide moved.
 */

/** C4, the first slide's pitch; the last slide sounds two octaves above it. */
const LOW_HZ = 261.63;
const OCTAVES = 2;
/** Full volume is 1. */
const PEAK = 0.1;
const ATTACK_S = 0.015;
/** Time constant of the decay: the tone falls to about a third every this long. */
const DECAY_S = 0.06;
const LENGTH_S = 0.33;
/** A tone the browser holds back longer than this reports a change that is over. */
const LATE_MS = 1000;

/** The pitch of slide `index` (from 0) of `total`: equal steps for the ear. */
export function toneHz(index: number, total: number): number {
  return LOW_HZ * 2 ** ((OCTAVES * index) / Math.max(1, total - 1));
}

/** One tone on `ctx`, starting at `at` seconds of its clock. The ramps keep its ends from clicking. */
export function scheduleTone(ctx: BaseAudioContext, hz: number, at = ctx.currentTime): void {
  const volume = ctx.createGain();
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(PEAK, at + ATTACK_S);
  volume.gain.setTargetAtTime(0, at + ATTACK_S, DECAY_S);
  const wave = ctx.createOscillator();
  wave.frequency.value = hz;
  wave.connect(volume).connect(ctx.destination);
  wave.start(at);
  wave.stop(at + LENGTH_S);
}

/** An audio context, or null where the browser has none or would block it: a page nobody touched yet. */
function openAudio(): AudioContext | null {
  if (navigator.userActivation?.hasBeenActive === false) return null;
  try {
    return new AudioContext();
  } catch {
    return null;
  }
}

/** Plays now, or once a sleeping context wakes, if the tone is still `wanted` by then. */
function play(ctx: AudioContext, hz: number, wanted: () => boolean): void {
  if (ctx.state === "running") {
    scheduleTone(ctx, hz);
    return;
  }
  ctx.resume().then(
    () => {
      if (wanted()) scheduleTone(ctx, hz);
    },
    // A context closed in the meantime: the talk is over.
    () => undefined,
  );
}

/** Plays the tone on each change of slide while `on`. */
export function useSlideTone(controller: DeckController | null, on: boolean): void {
  const audio = useRef<AudioContext | null>(null);
  // The slide last heard about, by address. It outlives a rebuild, whose new deck
  // starts on its first slide and is then put back on this one: no change to report.
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (!on) return;
    // At the start, in the click that presents: Safari plays only from a context a click made,
    // and a talk steered from a phone may see no other.
    audio.current = openAudio();
    return () => {
      void audio.current?.close();
      audio.current = null;
      last.current = null;
    };
  }, [on]);

  useEffect(() => {
    if (!on || !controller) return;
    let subscribing = true;
    return controller.onChange((slide) => {
      // onChange reports the slide on show at once; only what follows is a change.
      if (subscribing) {
        subscribing = false;
        last.current ??= slide.address;
        return;
      }
      if (slide.address === last.current) return;
      last.current = slide.address;
      audio.current ??= openAudio();
      if (!audio.current) return;
      const asked = performance.now();
      play(
        audio.current,
        toneHz(slide.index, controller.slides().length),
        () => last.current === slide.address && performance.now() - asked < LATE_MS,
      );
    });
  }, [on, controller]);
}
