#!/usr/bin/env bash
#
# Browser tests, against the production Docker image, or the tree's build.
#
#   [PARKING_RADIO_IMAGE=<image>] [E2E_ENGINES="<engine>..."] [E2E_STACK=native] ./run.sh [PLAYWRIGHT ARGS...]
#
# Runs the tests in each browser engine E2E_ENGINES names, chromium and webkit unless it's set. Each
# engine's projects run against a server of their own, which Playwright seeds first (see
# global-setup.ts): the image PARKING_RADIO_IMAGE names, each on its own database of a throwaway
# Postgres (see integration-tests/stack.sh), building one from the tree if it isn't set, or with
# E2E_STACK=native, where there's no Docker, the tree's build. Arguments are Playwright's, e.g.
# `--project webkit-mobile`, `--headed` or the name of a test file.

set -euo pipefail

# Those playwright.config.ts has devices for, in ENGINES.
KNOWN_ENGINES="chromium webkit"
E2E_ENGINES="${E2E_ENGINES:-$KNOWN_ENGINES}"
# Before anything is started, so that a typo doesn't wait for a build.
engines=""
for engine in $E2E_ENGINES; do
    case " $KNOWN_ENGINES " in
        *" $engine "*) ;;
        *) echo "Unknown engine in E2E_ENGINES: ${engine} (known: ${KNOWN_ENGINES})" >&2; exit 2 ;;
    esac
    engines="${engines:+$engines }${engine}"
done
export E2E_ENGINES="$engines"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# A resident, whom start_server creates as an admin, like ADMIN_EMAIL, and global-setup.ts gives their role before any
# test runs.
export RESIDENT_EMAIL="resident@integration.test"
# Has the servers check Turnstile tokens without Cloudflare (see "Turnstile" in the README).
export TURNSTILE_STAND_IN=true
source "${HERE}/../integration-tests/stack.sh"
start_database
for engine in $E2E_ENGINES; do
    # WebKit drops the session cookie, which is Secure in production, over the server's
    # http://127.0.0.1 on some systems, e.g. GitHub's macOS 26 runners. In this server, NODE_ENV only
    # makes the cookie Secure and names it (see server/src/core/config.ts), so WebKit's server runs
    # without production's. Chromium's keeps it, as close to production as can be.
    if [ "$engine" = webkit ]; then node_env=test; else node_env=production; fi
    start_server "$engine" "$node_env" "$RESIDENT_EMAIL"
    # E.g. WEBKIT_BASE_URL, which playwright.config.ts gives the engine's projects.
    export "$(printf '%s' "$engine" | tr '[:lower:]' '[:upper:]')_BASE_URL=${SERVER_URL}"
done

# Not `exec`, which would skip the trap that tears down what start_server started.
cd "$HERE"
status=0
npx playwright test "$@" || status=$?

# The report only has the browser's side of a failure. Each server's log goes next to it, so that
# CI uploads it too, and its end is shown here, as integration-tests/run.sh shows it.
if [ "$status" -ne 0 ]; then
    mkdir -p playwright-report
    for engine in $E2E_ENGINES; do
        server_log "$engine" > "playwright-report/server-${engine}.log"
        echo "Server log of ${engine} (last 20 lines, all of it in e2e/playwright-report/server-${engine}.log):"
        tail -n 20 "playwright-report/server-${engine}.log" | sed 's/^/  /'
    done
    # Without Docker, its slow queries too (see start_native_database).
    [ "$STACK" != native ] || cp "${NATIVE_DIR}/postgres.log" playwright-report/
fi
exit "$status"
