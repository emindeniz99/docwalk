import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { lateBuild } from "./lateBuild";

/**
 * A deck that cuts its pages again goes blank for a moment, so a host that
 * hands out its images one by one, each one late, must not make it do so again
 * and again (decision 223).
 */

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("arrivals close together share one build", () => {
  const rebuild = vi.fn<() => void>();
  const { late } = lateBuild(0, rebuild);
  late();
  vi.advanceTimersByTime(900);
  late();
  expect(rebuild).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(rebuild).toHaveBeenCalledTimes(1);
});

test("a hundred images, one every six seconds, cause a few builds and not a hundred", () => {
  let builds = 0;
  let current: ReturnType<typeof lateBuild>;
  const start = () => {
    current = lateBuild(builds, () => {
      current.stop();
      builds++;
      start();
    });
  };
  start();
  for (let i = 0; i < 100; i++) {
    current!.late();
    vi.advanceTimersByTime(6000);
  }
  // The wait doubles up to a minute: ten minutes of images.
  expect(builds).toBeLessThan(20);
  vi.advanceTimersByTime(60_000);
  const last = builds;
  vi.advanceTimersByTime(600_000);
  expect(builds, "nothing arrives, nothing is built").toBe(last);
});

test("a build waits while the reader is busy, and starts soon after", () => {
  let busy = true;
  const rebuild = vi.fn<() => void>();
  lateBuild(0, rebuild, () => busy).late();
  vi.advanceTimersByTime(30_000);
  expect(rebuild).not.toHaveBeenCalled();
  busy = false;
  vi.advanceTimersByTime(250);
  expect(rebuild).toHaveBeenCalledTimes(1);
});

test("a build that was replaced asks for nothing any more", () => {
  const rebuild = vi.fn<() => void>();
  const { late, stop } = lateBuild(0, rebuild);
  late();
  stop();
  late();
  vi.advanceTimersByTime(60_000);
  expect(rebuild).not.toHaveBeenCalled();
});
