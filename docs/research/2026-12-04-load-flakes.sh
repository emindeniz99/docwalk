#!/usr/bin/env bash
# Runs Vitest N times on two CPU cores that spinning shells keep busy, the way
# docs/research/2026-12-04-load-flakes.md measured the flaky browser tests.
#
#   docs/research/2026-12-04-load-flakes.sh <runs> <spinners> [vitest args...]
#
# Example (the four candidates, as the full check runs them):
#   docs/research/2026-12-04-load-flakes.sh 10 4 --project browser --maxWorkers=3 \
#     src/App.browser.test.ts src/presenter/pacing.browser.test.ts \
#     src/presenter/presenter.browser.test.ts src/render/highlight.browser.test.ts
#
# Pass --maxWorkers: Vitest's default is availableParallelism() - 1, and
# taskset makes that 1, so a pinned run starts one browser test file at a time
# while `pnpm check` on four cores starts three. Without the flag the load
# lands on one file and the flaky tests pass.
#
# CORES picks the cores (default 0,1); OUT the log folder (default a temp dir).
# Each run's log is kept; the summary line counts runs that failed.
set -u
runs=$1
spinners=$2
shift 2
repo=$(cd "$(dirname "$0")/../.." && pwd)
cores=${CORES:-0,1}
out=${OUT:-$(mktemp -d)}
mkdir -p "$out"
pids=()
for _ in $(seq 1 "$spinners"); do
  taskset -c "$cores" bash -c 'while :; do :; done' &
  pids+=($!)
done
trap 'kill "${pids[@]}" 2>/dev/null' EXIT
failed=0
for i in $(seq 1 "$runs"); do
  start=$(date +%s)
  taskset -c "$cores" pnpm --dir "$repo" exec vitest run --reporter=verbose "$@" >"$out/run-$i.log" 2>&1
  status=$?
  if [ "$status" -ne 0 ]; then failed=$((failed + 1)); fi
  echo "run $i: exit $status, $(($(date +%s) - start)) s, load $(cut -d' ' -f1 /proc/loadavg)," \
    "$(grep -E '^ +Tests ' "$out/run-$i.log" | tr -s ' ')"
  grep -E '×' "$out/run-$i.log"
done
echo "$failed of $runs runs failed; logs in $out"
