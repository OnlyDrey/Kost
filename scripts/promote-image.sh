#!/usr/bin/env bash
# Carries one tested image from the job that tested it to the registry, without rebuilding or
# repacking it. The image travels as an OCI layout: the registry's own manifest and compressed
# layers, byte for byte, so its digest cannot change on the way. See docs/deployment/release.md.
#
#   promote-image.sh export <registry>/<name>@<digest> <directory>    copy an image out of a registry
#   promote-image.sh check <directory> <digest>                       the layout holds exactly that image
#   promote-image.sh publish <directory> <digest> <registry>/<name>:<tag>
#                                      push it; refuses a tag that already names another image
#   promote-image.sh private <registry>/<name>:<tag>                  nobody can read it without signing in;
#                                      also before the first push, or for a tag that does not exist yet
#   promote-image.sh install <directory>                              the pinned crane, for Linux AMD64
#
# Needs crane. Without CRANE=<path> it downloads the pinned release each time.
set -euo pipefail

VERSION=0.22.1
SHA256=0ab7a1d6932a213aed964ce97666c3077fe691c8606413674a8b3e0b9ec4cda0
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fail() { echo "promote-image: $*" >&2; exit 1; }

if [ -z "${CRANE:-}" ]; then
  archive="$work/crane.tar.gz"
  curl -sSfL --retry 5 --retry-all-errors -o "$archive" \
    "https://github.com/google/go-containerregistry/releases/download/v$VERSION/go-containerregistry_Linux_x86_64.tar.gz"
  echo "$SHA256  $archive" | sha256sum --check --quiet
  tar -xzf "$archive" -C "$work" crane
  CRANE="$work/crane"
fi

# Reads a field of a JSON file without depending on jq.
json() { node -e 'const v=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));console.log(eval("v"+process.argv[2])??"")' "$1" "$2"; }

check() { # directory digest
  local dir="$1" digest="$2" blob name manifest
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "not a digest: $digest"
  [ -f "$dir/index.json" ] || fail "$dir is not an OCI layout"
  [ "$(json "$dir/index.json" .manifests.length)" = 1 ] || fail "the layout must hold exactly one image"
  [ "$(json "$dir/index.json" '.manifests[0].digest')" = "$digest" ] || fail "the layout holds another image than $digest"
  for blob in "$dir"/blobs/sha256/*; do
    name="$(basename "$blob")"
    [ "$(sha256sum < "$blob" | cut -d' ' -f1)" = "$name" ] || fail "damaged part: $name"
  done
  manifest="$dir/blobs/sha256/${digest#sha256:}"
  [ -f "$manifest" ] || fail "missing part: the manifest"
  # An index would name several images, or an attestation nobody tested.
  [ -n "$(json "$manifest" .config?.digest)" ] || fail "$digest is not a single image"
  for name in $(json "$manifest" '.layers.concat(v.config).map((part)=>part.digest.slice(7)).join(" ")'); do
    [ -f "$dir/blobs/sha256/$name" ] || fail "missing part: $name"
  done
  echo "layout holds $digest, every part intact"
}

case "${1:-}:$#" in
  install:2)
    mkdir -p "$2"
    cp "$CRANE" "$2/crane"
    ;;
  export:3)
    [ ! -e "$3" ] || fail "$3 exists already"
    # Downloads every layer and compares it with the manifest and the image configuration.
    "$CRANE" validate --remote "$2"
    "$CRANE" pull --format=oci "$2" "$3"
    check "$3" "${2##*@}"
    ;;
  check:3) check "$2" "$3" ;;
  publish:4)
    dir="$2" digest="$3" target="$4"
    check "$dir" "$digest"
    if found="$("$CRANE" digest "$target" 2>"$work/answer")"; then
      [ "$found" = "$digest" ] || fail "$target already names $found; a published tag is never moved"
      echo "$target already names this image"
    elif grep -qE 'MANIFEST_UNKNOWN|NAME_UNKNOWN|DENIED|404 Not Found|403 Forbidden' "$work/answer"; then
      # Whoever may push may also read, so an unreadable tag cannot be overwritten either.
      "$CRANE" push "$dir" "$target"
    else
      cat "$work/answer" >&2
      fail "could not tell whether $target exists; nothing was pushed"
    fi
    found="$("$CRANE" digest "$target")"
    [ "$found" = "$digest" ] || fail "$target names $found, not the tested $digest"
    "$CRANE" validate --remote "${target%:*}@$digest"
    echo "$target names the tested image $digest"
    ;;
  private:2)
    mkdir "$work/nobody"
    # Only a package that anybody can read tells a stranger that one of its tags does not exist.
    if DOCKER_CONFIG="$work/nobody" "$CRANE" digest "$2" >"$work/answer" 2>&1 || grep -q MANIFEST_UNKNOWN "$work/answer"; then
      fail "$2 can be read by anybody. Delete the package and check its settings; a public one cannot be made private"
    fi
    grep -qE 'UNAUTHORIZED|DENIED|401 Unauthorized|403 Forbidden' "$work/answer" \
      || { cat "$work/answer" >&2; fail "could not tell whether $2 is private"; }
    echo "$2 cannot be read without signing in"
    ;;
  *) sed -n '2,13p' "$0" >&2; exit 2 ;;
esac
