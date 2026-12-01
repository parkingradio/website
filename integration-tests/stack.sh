#!/usr/bin/env bash
#
# Sourced by the scripts that start the servers they test: run.sh here, and e2e/run.sh.
#
#   [PARKING_RADIO_IMAGE=<image>] start_stack
#
# Starts the image PARKING_RADIO_IMAGE names against a throwaway Postgres, building one from the
# tree if it isn't set, and exports where the server is reachable (BASE_URL) and what it was started
# with. Everything is created here and torn down when the script that sourced this exits, so this
# behaves the same on a laptop as on a CI runner and needs neither `npm run db:up` nor a Postgres
# service container.
#
# A script that needs several servers, e.g. one per browser engine, calls start_database, then
# start_server for each one, each with a database of its own in the same Postgres, rather than
# start_stack.
#
# Where there's no Docker, e.g. on GitHub's macOS runners, E2E_STACK=native has the browser tests
# run the servers without it: the tree's build, rather than the image, run with Node, against a
# throwaway Postgres 16, from PATH, or else Homebrew's postgresql@16, in a temporary directory.
# The servers get the configuration the image's would. The integration tests, which reach into the
# containers, need Docker.
#
# The script that sources this must be in strict mode (`set -euo pipefail`), which is what stops it
# when starting something fails. It must not set an EXIT trap of its own either, since
# start_database sets the one that tears everything down.

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${STACK_DIR}/.." && pwd)"
STACK="${E2E_STACK:-docker}"
case "$STACK" in
    docker | native) ;;
    *) echo "Unknown E2E_STACK: ${STACK} (known: docker, native)" >&2; exit 2 ;;
esac
if [ "$STACK" = native ] && [ -n "${PARKING_RADIO_IMAGE:-}" ]; then
    echo "E2E_STACK=native runs the tree's build, not an image: unset PARKING_RADIO_IMAGE" >&2
    exit 2
fi

# Docker objects are named uniquely for each run, so that concurrent runs (e.g. from different
# worktrees) don't remove each other's. They're also labelled, so that anything left behind by a
# run killed before its trap fired can be found with `--filter label=parking-radio-integration`.
RUN_ID="$$-${RANDOM}"
LABEL="parking-radio-integration"
NETWORK="parking-radio-integration-${RUN_ID}"
# The database's container, for tests that need to hold locks in it.
export PG="parking-radio-integration-db-${RUN_ID}"
# The image built from the tree, when PARKING_RADIO_IMAGE isn't set.
BUILT_IMAGE="parking-radio-integration:${RUN_ID}"

# Without Docker, the directory that has Postgres's data, its socket and its log, each server's log
# and the files it keeps, and the port Postgres is on, once start_database has made them.
NATIVE_DIR=""
PG_BIN=""
PG_PORT=""

# What the servers are started with, which the tests use too.
export ASSETS_DOMAIN="assets.integration.test"
export ADMIN_EMAIL="admin@integration.test"
export ADMIN_PASSWORD="integration-password"

# The image the servers run, once start_database has picked or built it.
IMAGE=""
# The servers, space-separated, for cleanup to stop, including those still starting: their
# containers, or without Docker, their processes.
SERVERS=""

# wait_until <tries> <command...> -- run command once a second until it succeeds. Exported for the checks too.
wait_until() {
    local tries="$1"
    shift
    for _ in $(seq 1 "$tries"); do
        "$@" >/dev/null 2>&1 && return 0
        sleep 1
    done
    return 1
}
export -f wait_until

cleanup() {
    if [ "$STACK" = native ]; then
        # shellcheck disable=SC2086 # SERVERS is a list.
        [ -z "$SERVERS" ] || kill $SERVERS >/dev/null 2>&1 || true
        [ -z "$PG_PORT" ] || "${PG_BIN}/pg_ctl" stop --pgdata "${NATIVE_DIR}/postgres" --mode immediate >/dev/null 2>&1 || true
        [ -z "$NATIVE_DIR" ] || rm -rf "$NATIVE_DIR"
        return
    fi
    # With their anonymous volumes, if they have any, so that none outlives the run.
    # shellcheck disable=SC2086 # SERVERS is a list.
    docker rm --force --volumes $SERVERS "$PG" >/dev/null 2>&1 || true
    docker network rm "$NETWORK" >/dev/null 2>&1 || true
    # Its layers stay in the build cache, so the next build is just as fast.
    docker rmi "$BUILT_IMAGE" >/dev/null 2>&1 || true
}

# start_database -- start Postgres, and pick the image the servers run (IMAGE), building it if
# PARKING_RADIO_IMAGE isn't set, or without Docker, build the tree.
start_database() {
    trap cleanup EXIT
    # So that being interrupted, e.g. with Ctrl-C, tears everything down too.
    trap 'exit 130' INT
    trap 'exit 143' TERM

    if [ "$STACK" = native ]; then
        start_native_database
        return
    fi

    # Started before the image is built, so that it comes up while the build runs. The same settings
    # as the development database in docker-compose.yml, and the same major version as RDS.
    #
    # Its data is in memory, on a tmpfs over the image's VOLUME, so that no volume is created, even
    # by a run killed before its trap fired. It doesn't survive a restart of the container, which
    # would start over from an empty database.
    echo "Starting Postgres..."
    docker network create --label "$LABEL" "$NETWORK" >/dev/null
    docker run --detach --name "$PG" --label "$LABEL" --network "$NETWORK" \
        --tmpfs /var/lib/postgresql/data \
        --env POSTGRES_USER=parking_radio --env POSTGRES_PASSWORD=parking_radio \
        --env POSTGRES_DB=parking_radio \
        postgres:16 >/dev/null

    # Without PARKING_RADIO_IMAGE, build an image from the tree first, so that testing is a single
    # command from a clean checkout. CI sets it to the image it built, and so skips this.
    if [ -n "${PARKING_RADIO_IMAGE:-}" ]; then
        IMAGE="$PARKING_RADIO_IMAGE"
    else
        IMAGE="$BUILT_IMAGE"
        echo "Building ${IMAGE}..."
        docker build --label "$LABEL" --tag "$IMAGE" "$ROOT"
    fi

    # Over TCP, which the temporary server the image runs while initializing the database doesn't
    # listen on, so that this doesn't succeed before the real server is up.
    if ! wait_until 60 docker exec "$PG" pg_isready --host 127.0.0.1 --username parking_radio; then
        echo "Postgres never became ready" >&2
        docker logs "$PG" >&2
        exit 1
    fi
}

# start_native_database -- start_database, without Docker.
start_native_database() {
    local initdb
    for initdb in "$(command -v initdb || true)" "$(brew --prefix postgresql@16 2>/dev/null || true)/bin/initdb"; do
        if [ -n "$initdb" ] && "$initdb" --version 2>/dev/null | grep -q ' 16\.'; then
            PG_BIN="$(dirname "$initdb")"
            break
        fi
    done
    if [ -z "$PG_BIN" ]; then
        echo "Postgres 16 is needed, on PATH or from Homebrew (brew install postgresql@16)" >&2
        exit 1
    fi

    NATIVE_DIR="$(mktemp -d)"
    echo "Starting Postgres in ${NATIVE_DIR}..."
    # The same settings as the Docker image's, but for the password, which nothing checks, since it
    # only listens on the loopback interface, and on a socket in its own directory.
    "${PG_BIN}/initdb" --pgdata "${NATIVE_DIR}/postgres" --username parking_radio --auth trust >/dev/null
    PG_PORT="$(free_port)"
    if ! "${PG_BIN}/pg_ctl" start --pgdata "${NATIVE_DIR}/postgres" --log "${NATIVE_DIR}/postgres.log" --wait \
        --options "-p ${PG_PORT} -c listen_addresses=127.0.0.1 -k ${NATIVE_DIR}" >/dev/null; then
        echo "Postgres didn't start" >&2
        cat "${NATIVE_DIR}/postgres.log" >&2
        exit 1
    fi
    "${PG_BIN}/createdb" --host 127.0.0.1 --port "$PG_PORT" --username parking_radio parking_radio

    echo "Building the tree..."
    (cd "$ROOT" && npm run build -w client -w server)
}

# A port that's free on the loopback interface, for a server of a run without Docker.
free_port() {
    node -e "const server = require('node:net').createServer().listen(0, '127.0.0.1', () => { console.log(server.address().port); server.close() })"
}

# native_node <database> <port> <NODE_ENV> <args...> -- become node, in the tree, with the
# configuration a server on that database and that port gets without Docker: the image's, i.e.
# .env.example's, and the image's own environment, but for NODE_ENV. In a subshell, which it
# replaces.
native_node() {
    local database="$1" port="$2" node_env="$3"
    shift 3
    cd "$ROOT"
    # Settings in the environment take precedence over those of --env-file.
    NODE_ENV="$node_env" TZ=UTC SERVER_PORT="$port" \
        DATABASE_URL="postgres://parking_radio:parking_radio@127.0.0.1:${PG_PORT}/${database}" \
        ASSETS_DOMAIN="$ASSETS_DOMAIN" PRIVATE_BUCKET_DIRECTORY="${NATIVE_DIR}/private-bucket-${database}" \
        exec node --env-file=.env.example "$@"
}

# start_server <database> [<NODE_ENV>] -- start a server on the database of that name, creating it
# unless it's parking_radio, the one Postgres starts with, with that NODE_ENV rather than the
# image's, production, and create the admin the tests log in as. Sets SERVER_URL, where it's
# reachable. Not to be called in $(...), whose subshell would keep the server from cleanup.
start_server() {
    local database="$1" node_env="${2:-production}"
    local container="" url port pid=""
    if [ "$STACK" = native ]; then
        [ "$database" = parking_radio ] || "${PG_BIN}/createdb" --host 127.0.0.1 --port "$PG_PORT" --username parking_radio "$database"
        port="$(free_port)"
        echo "Starting the server on database ${database}..."
        (native_node "$database" "$port" "$node_env" server/dist/index.js) >"${NATIVE_DIR}/server-${database}.log" 2>&1 &
        pid="$!"
        SERVERS="${SERVERS} ${pid}"
        url="http://127.0.0.1:${port}"
    else
        container="$(server_container "$database")"
        [ "$database" = parking_radio ] || docker exec "$PG" createdb --username parking_radio "$database"
        echo "Starting ${IMAGE} on database ${database}..."
        SERVERS="${SERVERS} ${container}"
        # Started the way docker-compose.prod.yml.tftpl starts it in production, in particular without
        # --init, so that tests see the same process setup as production does. The configuration is
        # the development one, so that a newly required setting doesn't have to be added here too.
        #
        # It's published on a port picked by Docker, so that it can't clash with a dev server or another
        # run, and only on the loopback interface, since the admin's password is no secret.
        #
        # Without a private bucket, it keeps artists' photos in a directory it can write to.
        docker run --detach --name "$container" --label "$LABEL" --network "$NETWORK" \
            --publish 127.0.0.1::3000 \
            --env-file "${ROOT}/.env.example" \
            --env DATABASE_URL="postgres://parking_radio:parking_radio@${PG}:5432/${database}" \
            --env ASSETS_DOMAIN="$ASSETS_DOMAIN" \
            --env PRIVATE_BUCKET_DIRECTORY=/tmp/private-bucket \
            --env NODE_ENV="$node_env" \
            "$IMAGE" >/dev/null
        url="http://$(docker port "$container" 3000/tcp)"
    fi

    # For up to a minute, or without Docker, until the server's process is gone.
    local tries=60
    until curl --silent --fail "${url}/healthz" >/dev/null 2>&1; do
        tries=$((tries - 1))
        if [ "$tries" -eq 0 ] || { [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; }; then
            echo "Server never became reachable at ${url}/healthz" >&2
            server_log "$database" >&2
            exit 1
        fi
        sleep 1
    done

    # The admin the tests log in as, created the way a deployment's first admin is: with the create-admin command (see
    # tools/create-admin), whose invite is then accepted.
    #
    # With the checks' helpers, in a subshell, so that what lib.sh sets up (e.g. its ERR trap and its read-only
    # variables) stays there, and with this server as theirs.
    echo "Creating the admin..."
    if ! (
        CONTAINER="$container"
        BASE_URL="$url"
        source "${STACK_DIR}/lib.sh"
        if [ "$STACK" = native ]; then server_node() { (native_node "$database" "$port" "$node_env" "$@"); }; fi
        create_admin "$ADMIN_EMAIL"
        expect_output "Created admin"
        accept_invite "$(invite_token)" "$ADMIN_PASSWORD"
        expect_status 200
    ); then
        echo "Couldn't create the admin" >&2
        server_log "$database" >&2
        exit 1
    fi

    SERVER_URL="$url"
}

# server_container <database> -- the container of the server on that database, with Docker.
server_container() {
    echo "parking-radio-integration-app-$1-${RUN_ID}"
}

# server_log <database> -- print the log of the server started on that database.
server_log() {
    if [ "$STACK" = native ]; then
        cat "${NATIVE_DIR}/server-$1.log"
    else
        docker logs "$(server_container "$1")" 2>&1
    fi
}

# start_stack -- start Postgres and a server, and export the server's container (CONTAINER) and
# where it's reachable (BASE_URL).
start_stack() {
    if [ "$STACK" != docker ]; then
        echo "The integration tests need Docker, which E2E_STACK=${STACK} doesn't use" >&2
        exit 2
    fi
    start_database
    start_server parking_radio
    export CONTAINER
    CONTAINER="$(server_container parking_radio)"
    export BASE_URL="$SERVER_URL"
}
