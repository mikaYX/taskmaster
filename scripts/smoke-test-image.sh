#!/usr/bin/env bash
# Starts an image on empty throwaway PostgreSQL and Redis containers, without Internet
# access, and waits for the API and the interface to answer.
# Usage: scripts/smoke-test-image.sh <image>
set -euo pipefail

image=${1:?Usage: $0 <image>}
name="taskmaster-smoke-$$"

cleanup() {
  docker rm -f -v "$name-app" "$name-db" "$name-redis" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" \
  -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=taskmaster postgres:18-alpine >/dev/null
docker run -d --name "$name-redis" --network "$name" redis:8.4-alpine >/dev/null
# As in docker-compose.yml, the application starts once the database answers.
for _ in $(seq 60); do
  if docker exec "$name-db" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 1
done
docker run -d --name "$name-app" --network "$name" \
  -e DATABASE_URL="postgresql://postgres:smoke@$name-db:5432/taskmaster" \
  -e REDIS_URL="redis://$name-redis:6379" \
  -e CORS_ORIGIN="http://localhost:3000" \
  -e AUTH_SECRET="$(openssl rand -hex 32)" \
  -e BOOTSTRAP_SECRET="$(openssl rand -hex 32)" \
  -e BACKUP_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  "$image" >/dev/null

get() {
  docker exec "$name-app" node -e '
    fetch("http://127.0.0.1:3000" + process.argv[1])
      .then(async (r) => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })
      .catch(() => process.exit(1));' "$1"
}

for _ in $(seq 60); do
  if get /api/health >/dev/null 2>&1; then
    get /api/health
    get /api/setup/status
    page=$(get /)
    if [[ "$page" != *'<div id="root"'* ]]; then
      echo "::error::The interface does not answer" >&2
      exit 1
    fi
    echo "The interface answers."
    if docker logs "$name-app" 2>&1 | grep -q instrumentationScope; then
      echo "::error::Traces are printed in the application logs" >&2
      exit 1
    fi
    exit 0
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$name-app")" != true ]; then break; fi
  sleep 2
done

echo "::error::The image did not start" >&2
docker logs --tail 80 "$name-app" >&2
exit 1
