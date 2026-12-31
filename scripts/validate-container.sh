#!/usr/bin/env bash
# The container part of Full validation, for a Linux Docker host. Needs only Docker and Git:
# Node and the scanners run in containers. See docs/testing/linux-docker-validation.md.
#
#   bash scripts/validate-container.sh            build, test, scan and rehearse
#   bash scripts/validate-container.sh acceptance rerun one step: build, earlier, runner,
#                                                 parse, acceptance, deployments, scan or rehearsal
#   bash scripts/validate-container.sh cleanup    remove the test resources, nothing else
#
# Everything it creates is named kost-validation*, kost-acceptance-*, kost-a4-check* or
# kost-rehearsal-registry, or is tagged 127.0.0.1:5000/kost. It publishes nothing and
# uses the loopback ports 33001, 33101, 33211 and 5000 and synthetic data only.
#
# KOST_RESTORE_SET=<absolute directory> names a synthetic backup made on Windows with
# scripts/synthetic-backup.mjs. Without it, restoring one is reported as blocked.
#
# The one exception is the deployments step, which runs the shipped Compose and Portainer files
# as written: container kost-app, port 3001, the Docker socket for Portainer. It runs only on a
# throwaway machine, when KOST_DISPOSABLE_HOST=yes is set.
#
# Exit code 0: every step passed. 1: a step failed. 2: a step was blocked, never a pass.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 2
ROOT="$PWD"
OUT="$ROOT/.validation/container"
CANDIDATE=kost-validation:candidate
EARLIER=kost-validation:earlier
RUNNER=kost-validation:runner
EARLIER_COMMIT=600d23f
SOCKET=/var/run/docker.sock
RESULTS=()
FAILED=0
BLOCKED=0

result() { # status step [reason]
  RESULTS+=("$1  $2${3:+  ($3)}")
  [ "$1" = FAIL ] && FAILED=1
  [ "$1" = BLOCKED ] && BLOCKED=1
  printf '\n[%s] %s %s\n' "$1" "$2" "${3:-}"
}

# Names only this script and the container checks use.
ours_containers() { docker ps -a --format '{{.Names}}' | grep -E '^(kost-acceptance-|kost-validation-|kost-a4-check-|kost-rehearsal-registry$)' || true; }
ours_volumes() { docker volume ls --format '{{.Name}}' | grep -E '^(kost-acceptance-|kost-validation_|kost-a4-check_)' || true; }

cleanup() {
  local name
  for name in $(ours_containers); do docker rm -f "$name" >/dev/null && echo "removed container $name"; done
  for name in $(ours_volumes); do docker volume rm "$name" >/dev/null && echo "removed volume $name"; done
  for name in kost-acceptance-net kost-validation_isolated kost-a4-check_isolated; do
    docker network inspect "$name" >/dev/null 2>&1 && docker network rm "$name" >/dev/null && echo "removed network $name"
  done
  # An empty directory Docker makes on this host for the "missing bind path" check.
  if docker image inspect node:24-trixie >/dev/null 2>&1; then
    docker run --rm -v /tmp:/host-tmp --entrypoint sh node:24-trixie -c \
      'rmdir /host-tmp/kost-acceptance-no-such-directory-* 2>/dev/null; true'
  fi
  for name in $(docker image ls --digests --format '{{.Repository}}@{{.Digest}}' 127.0.0.1:5000/kost | grep -v '<none>$' || true); do
    docker image rm "$name" >/dev/null && echo "removed image $name"
  done
  for name in "$CANDIDATE" "$EARLIER" "$RUNNER"; do
    docker image inspect "$name" >/dev/null 2>&1 && docker image rm "$name" >/dev/null && echo "removed image $name"
  done
  echo "Left in place: the base images pulled from registries, the build cache and $OUT."
}

port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

preflight() {
  local reason=""
  if ! command -v docker >/dev/null; then reason="Docker is not installed"
  elif ! docker info >/dev/null 2>&1; then reason="no access to the Docker engine; run as a user in the docker group"
  elif [ "$(docker info --format '{{.OSType}}/{{.Architecture}}')" != linux/x86_64 ]; then reason="needs a Linux AMD64 Docker host"
  elif ! command -v git >/dev/null; then reason="Git is not installed"
  elif [ ! -S "$SOCKET" ]; then reason="$SOCKET is not there"
  fi
  if [ -n "$reason" ]; then result BLOCKED preflight "$reason"; return 1; fi
  return 0
}

logged() { # step log-name command...
  local step="$1" log="$OUT/$2.log"; shift 2
  if "$@" 2>&1 | tee "$log"; then result PASS "$step"; else result FAIL "$step" "see $log"; return 1; fi
}

build() {
  logged "image build" build docker build --platform linux/amd64 \
    --build-arg "KOST_BUILD_REVISION=$(git rev-parse HEAD)" -t "$CANDIDATE" -f app/apps/api/Dockerfile .
}

earlier() {
  if ! git cat-file -e "$EARLIER_COMMIT^{commit}" 2>/dev/null; then
    result BLOCKED "earlier image for the upgrade check" "commit $EARLIER_COMMIT is not in this clone"; return 1
  fi
  local source status
  source="$(mktemp -d)"
  git archive "$EARLIER_COMMIT" | tar -x -C "$source"
  logged "earlier image for the upgrade check" earlier docker build --platform linux/amd64 -t "$EARLIER" \
    -f "$source/app/apps/api/Dockerfile" "$source"
  status=$?
  rm -rf "$source"
  return $status
}

runner() {
  logged "test runner image" runner docker build -t "$RUNNER" - <<'EOF'
FROM node:24-trixie
COPY --from=docker:28-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:28-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
EOF
}

# The host's network, because the checks call the containers on the loopback address.
RUNNER_ARGS=()
in_runner() {
  docker run --rm --name kost-validation-runner --network host -v "$SOCKET:$SOCKET" ${RUNNER_ARGS[@]+"${RUNNER_ARGS[@]}"} \
    -v "$ROOT:/work:ro" -v "$OUT:/out" -w /work "$RUNNER" "$@"
}

parse() {
  docker image inspect "$RUNNER" >/dev/null 2>&1 || { result BLOCKED "Compose and Portainer files parse" "run the runner step first"; return 1; }
  logged "Compose and Portainer files parse" parse in_runner sh -c \
    'export APP_ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000001 CORS_ORIGINS=https://kost.example.test
     export KOST_VALIDATION_IMAGE=kost KOST_A4_IMAGE=kost BACKUP_ENCRYPTION_KEY="$APP_ENCRYPTION_KEY"
     for file in deploy/*.yml deploy/*/compose.yml; do docker compose -f "$file" config --quiet || exit 1; done'
}

deployments() {
  local step="Compose and Portainer deployments" port
  if [ "${KOST_DISPOSABLE_HOST:-}" != yes ]; then
    result BLOCKED "$step" "set KOST_DISPOSABLE_HOST=yes, on a throwaway machine only"; return 1
  fi
  if docker container inspect kost-app >/dev/null 2>&1 || docker volume ls --format '{{.Name}}' | grep -qE '^kost_'; then
    result BLOCKED "$step" "this host has a Kost container or volume, so it is not a throwaway machine"; return 1
  fi
  for port in 3001 33001 33443 39000; do
    port_free "$port" || { result BLOCKED "$step" "port $port is in use"; return 1; }
  done
  docker image inspect "$CANDIDATE" "$RUNNER" >/dev/null 2>&1 || { result BLOCKED "$step" "run the build and runner steps first"; return 1; }
  local images=("$CANDIDATE")
  docker image inspect "$EARLIER" >/dev/null 2>&1 && images+=("$EARLIER")
  # /tmp is shared so that the folders the checks mount into containers exist on the host.
  logged "$step" deployments docker run --rm --name kost-validation-runner --network host -v "$SOCKET:$SOCKET" \
    -v /tmp:/tmp -v "$ROOT:/work:ro" -w /work "$RUNNER" node scripts/test-container.mjs "${images[@]}" --deployments
}

acceptance() {
  local images=("$CANDIDATE")
  if ! docker image inspect "$CANDIDATE" "$RUNNER" >/dev/null 2>&1; then
    result BLOCKED "container acceptance" "run the build and runner steps first"; return 1
  fi
  if docker image inspect "$EARLIER" >/dev/null 2>&1; then images+=("$EARLIER")
  else result BLOCKED "upgrade and rollback checks" "there is no earlier image"; fi
  local set="${KOST_RESTORE_SET:-}" restore="restore of a backup made on Windows"
  if [ -f "$set/state.json" ]; then
    images+=("--restore-set=$set")
    # Under the same path, because Compose hands it to the engine of this host.
    RUNNER_ARGS=(-v "$set:$set:ro")
  else result BLOCKED "$restore" "set KOST_RESTORE_SET to a directory made by scripts/synthetic-backup.mjs on Windows"; fi
  local port
  for port in 33001 33101 33211; do
    port_free "$port" || { result BLOCKED "container acceptance" "port $port is in use"; return 1; }
  done
  logged "container acceptance and isolated stack" acceptance \
    in_runner node scripts/test-container.mjs "${images[@]}" --isolated-compose
  local status=$?
  RUNNER_ARGS=()
  return $status
}

scan() {
  docker image inspect "$CANDIDATE" >/dev/null 2>&1 || { result BLOCKED "SBOM and vulnerability scan" "run the build step first"; return 1; }
  logged "SBOM and vulnerability scan" scan docker run --rm --name kost-validation-scan -v "$SOCKET:$SOCKET" \
    -v "$ROOT:/work:ro" -v "$OUT:/out" -w /work node:24-trixie bash -c \
    "tr -d '\r' < scripts/scan-image.sh | bash -s -- $CANDIDATE /out; status=\$?; chown -R $(id -u):$(id -g) /out; exit \$status"
}

rehearsal() {
  docker image inspect "$CANDIDATE" "$RUNNER" >/dev/null 2>&1 || { result BLOCKED "release rehearsal" "run the build and runner steps first"; return 1; }
  port_free 5000 || { result BLOCKED "release rehearsal with a throwaway registry" "port 5000 is in use"; return 1; }
  logged "release rehearsal with a throwaway registry" rehearsal in_runner sh -c \
    "node scripts/release-rehearsal.mjs image $CANDIDATE /out/release-record.json; status=\$?; chown -R $(id -u):$(id -g) /out; exit \$status"
}

step="${1:-all}"
if [ "$step" = cleanup ]; then preflight && cleanup; exit $?; fi
case "$step" in
  all | build | earlier | runner | parse | acceptance | deployments | scan | rehearsal) ;;
  *) echo "Unknown step: $step" >&2; exit 2 ;;
esac

mkdir -p "$OUT"
if preflight; then
  if [ "$step" = all ]; then
    if build; then
      earlier
      if runner; then
        parse
        acceptance
        deployments
      fi
      scan
      rehearsal
    else
      for blocked in "container acceptance" "Compose and Portainer deployments" "SBOM and vulnerability scan" "release rehearsal"; do
        result BLOCKED "$blocked" "the image did not build"
      done
    fi
  else
    "$step"
  fi
fi

{
  echo "Container validation, $(date -u +%Y-%m-%dT%H:%M:%SZ), step: $step"
  echo "Commit $(git rev-parse HEAD 2>/dev/null), $(git status --porcelain 2>/dev/null | wc -l) uncommitted file(s)"
  printf '%s\n' "${RESULTS[@]:-nothing ran}"
} | tee "$OUT/summary.txt"
[ "$FAILED" = 1 ] && exit 1
[ "$BLOCKED" = 1 ] && exit 2
exit 0
