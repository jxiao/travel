#!/usr/bin/env bash
set -euo pipefail

: "${TRAVEL_FRONTEND_ORIGIN:?Set the GitHub Pages origin}"
: "${TRAVEL_USER_ONE:?Set the first username}"
: "${TRAVEL_USER_TWO:?Set the second username}"
: "${TRAVEL_HASH_ONE:?Set the first password hash}"
: "${TRAVEL_HASH_TWO:?Set the second password hash}"

# Render terminates public HTTPS and forwards HTTP to the container.
export TRAVEL_HOST="http://:${PORT:-10000}"
export TRAVEL_UPSTREAM=127.0.0.1:8080
python3 scripts/validate.py
caddy validate --config deploy/Caddyfile --adapter caddyfile

python3 scripts/serve.py --bind 127.0.0.1 --port 8080 &
api_pid=$!
caddy run --config deploy/Caddyfile --adapter caddyfile &
proxy_pid=$!
trap 'kill "$api_pid" "$proxy_pid" 2>/dev/null || true; wait "$api_pid" "$proxy_pid" 2>/dev/null || true' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
wait -n "$api_pid" "$proxy_pid"
