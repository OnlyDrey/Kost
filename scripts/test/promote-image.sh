#!/usr/bin/env bash
# Shows that promote-image.sh keeps the digest between two registries that never exist at the
# same time, as between two workflow jobs, and that it refuses what it should. Uses a tiny
# made-up image and registries in memory on the loopback address. Docker is not needed.
#
#   CRANE=<path to crane> bash scripts/test/promote-image.sh      (from the repository root)
set -uo pipefail
: "${CRANE:?Set CRANE to the crane program}"
export CRANE

promote="scripts/promote-image.sh"
work="$(mktemp -d)"
first="127.0.0.1:${KOST_TEST_PORT:-5071}"
second="127.0.0.1:$((${KOST_TEST_PORT:-5071} + 1))"
pids=()
failed=0
finish() { [ ${#pids[@]} -eq 0 ] || kill "${pids[@]}" 2>/dev/null; rm -rf "$work"; }
trap finish EXIT

serve() { # address
  "$CRANE" registry serve --address "$1" >/dev/null 2>&1 &
  pids+=($!)
  for _ in $(seq 50); do curl -s -o /dev/null "http://$1/v2/" && return; sleep 0.1; done
  echo "no registry on $1" >&2; exit 1
}
passes() { local label="$1"; shift; if "$@" >"$work/out" 2>&1; then echo "PASS $label"; else echo "FAIL $label"; cat "$work/out"; failed=1; fi; }
refuses() { # label expected-message command...
  local label="$1" message="$2"; shift 2
  if "$@" >"$work/out" 2>&1; then echo "FAIL $label: it was accepted"; failed=1
  elif grep -q "$message" "$work/out"; then echo "PASS $label"
  else echo "FAIL $label: refused for another reason"; cat "$work/out"; failed=1; fi
}
synthetic() { # content tag
  mkdir -p "$work/content" && echo "$1" >"$work/content/file"
  tar -cf "$work/layer.tar" -C "$work/content" file
  "$CRANE" append --oci-empty-base -f "$work/layer.tar" -t "$first/kost:$2" >/dev/null 2>&1
}

serve "$first"
synthetic "tested" candidate
synthetic "something else" other
digest="$("$CRANE" digest "$first/kost:candidate")"
other="$("$CRANE" digest "$first/kost:other")"
manifest="$("$CRANE" manifest "$first/kost:candidate" | sha256sum)"
"$CRANE" index append -m "$first/kost@$digest" -m "$first/kost@$other" -t "$first/kost:several" >/dev/null 2>&1

passes "the tested image is exported" bash "$promote" export "$first/kost@$digest" "$work/image"
passes "another image is exported" bash "$promote" export "$first/kost@$other" "$work/other"
refuses "an index of several images is not exported" "promote-image:" bash "$promote" export "$first/kost@$("$CRANE" digest "$first/kost:several")" "$work/several"

# The job ends: its registry is gone, and only the packed directory is handed over.
kill "${pids[0]}"; wait "${pids[0]}" 2>/dev/null; pids=()
tar -cf "$work/artifact.tar" -C "$work" image && rm -rf "$work/image" && tar -xf "$work/artifact.tar" -C "$work"
refuses "nothing is pushed when the registry cannot be asked" "nothing was pushed" bash "$promote" publish "$work/image" "$digest" "$second/kost:3.0.0-beta.1"

serve "$second"
passes "the image is published from the layout alone" bash "$promote" publish "$work/image" "$digest" "$second/kost:3.0.0-beta.1"
passes "the published digest is the tested one" test "$("$CRANE" digest "$second/kost:3.0.0-beta.1")" = "$digest"
passes "the published manifest is the same bytes" test "$("$CRANE" manifest "$second/kost:3.0.0-beta.1" | sha256sum)" = "$manifest"
passes "only the version's tag exists" test "$("$CRANE" ls "$second/kost")" = "3.0.0-beta.1"
passes "publishing the same image again changes nothing" bash "$promote" publish "$work/image" "$digest" "$second/kost:3.0.0-beta.1"
refuses "a published tag is never moved to another image" "never moved" bash "$promote" publish "$work/other" "$other" "$second/kost:3.0.0-beta.1"
passes "the published tag still names the tested image" test "$("$CRANE" digest "$second/kost:3.0.0-beta.1")" = "$digest"
refuses "a layout that holds another image is refused" "another image" bash "$promote" check "$work/other" "$digest"
passes "the tested image can be read anonymously" bash "$promote" public "$second/kost:3.0.0-beta.1" "$digest"
refuses "anonymous access to another digest fails" "not the tested" bash "$promote" public "$second/kost:3.0.0-beta.1" "$other"
refuses "a missing public tag does not pass" "cannot be fetched anonymously" bash "$promote" public "$second/kost:not-pushed-yet" "$digest"
passes "published tags are listed for automatic numbering" bash "$promote" tags "$second/kost"

layer="$("$CRANE" manifest "$second/kost@$digest" | sed -E 's/.*"layers":\[\{[^}]*"digest":"sha256:([0-9a-f]{64})".*/\1/')"
printf 'x' >>"$work/image/blobs/sha256/$layer"
refuses "a changed part is refused" "damaged part" bash "$promote" publish "$work/image" "$digest" "$second/kost:changed"
rm "$work/image/blobs/sha256/$layer"
refuses "a missing part is refused" "missing part" bash "$promote" publish "$work/image" "$digest" "$second/kost:changed"
exit $failed

