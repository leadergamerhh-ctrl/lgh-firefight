#!/usr/bin/env bash
# The interface tests in parallel parts that share one preview server: same tests as `npx playwright test`, sooner.
# Usage: scripts/e2e-shards.sh [parts, default 2] (build first: npm run build:mock). Own port and output folders, so
# it can run beside anything else. perf.spec.ts measures frame times, so it runs last, with the machine to itself.
set -uo pipefail
cd "$(dirname "$0")/.."
N="${1:-2}"
export FF_PORT="${FF_PORT:-4181}" FF_DIST="${FF_DIST:-dist-mock}"
node node_modules/vite/bin/vite.js preview --outDir "$FF_DIST" --port "$FF_PORT" --strictPort --bypass-lock >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 60); do curl -sf "http://localhost:$FF_PORT" >/dev/null && break; sleep 0.25; done
SPECS=$(ls tests/e2e/*.spec.ts | grep -v '/perf\.spec\.ts$')
PIDS=()
for i in $(seq "$N"); do
  npx playwright test $SPECS --shard "$i/$N" --trace off --reporter=line --output "test-results-$i" >"test-results-shard-$i.log" 2>&1 &
  PIDS+=($!)
done
BAD=0
report() {
  echo "$1:$(grep -E '^ +[0-9]+ (passed|failed|flaky|skipped|did not run)' "$2" | tr '\n' ' ')"
  grep -E '^ +tests/e2e/.*›' "$2" | sort -u
}
for i in $(seq "$N"); do
  wait "${PIDS[$((i - 1))]}" || BAD=1
  report "part $i of $N" "test-results-shard-$i.log"
done
npx playwright test tests/e2e/perf.spec.ts --trace off --reporter=line --output test-results-perf >test-results-shard-perf.log 2>&1 || BAD=1
report "timing tests, alone" test-results-shard-perf.log
exit $BAD
