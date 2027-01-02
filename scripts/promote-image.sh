#!/usr/bin/env bash
# Carries one tested image from the job that tested it to the registry, without rebuilding or
# repacking it. The image travels as an OCI layout: the registry's own manifest and compressed
# layers, byte for byte, so its digest cannot change on the way. See docs/deployment/release.md.
#
#   promote-image.sh export <registry>/<name>@<digest> <directory>    copy an image out of a registry
#   promote-image.sh check <directory> <digest>                       the layout holds exactly that image
#   promote-image.sh publish <directory> <digest> <registry>/<name>:<tag>
#                                      push it; refuses a tag that already names another image
#   promote-image.sh channel <image> <version> <digest> <alpha|beta>  advance a channel after validation
#   promote-image.sh tags <registry>/<name>                        list published tags as JSON
#   promote-image.sh public <registry>/<name>:<tag> <digest>          anonymous access to the tested image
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
    elif grep -qE 'MANIFEST_UNKNOWN|NAME_UNKNOWN|404 Not Found' "$work/answer"; then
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
  channel:5)
    image="$2" version="$3" digest="$4" channel="$5"
    [[ "$channel" = alpha || "$channel" = beta ]] || fail "only alpha and beta may move"
    [[ "$version" = *-"$channel".* ]] || fail "version does not belong to $channel"
    decision="$(node "$(dirname "$0")/channel-alias.mjs" "$version" "")"
    [ "$("$CRANE" digest "$image:$version")" = "$digest" ] || fail "the immutable version does not name the tested image"
    previous=""
    if previous="$("$CRANE" digest "$image:$channel" 2>"$work/answer")"; then
      "$CRANE" config "$image@$previous" > "$work/config.json"
      current="$(json "$work/config.json" '.config.Labels["org.opencontainers.image.version"]')"
      [ -n "$current" ] || fail "the existing alias has no release version label"
      decision="$(node "$(dirname "$0")/channel-alias.mjs" "$version" "$current")"
    elif ! grep -qE 'MANIFEST_UNKNOWN|NAME_UNKNOWN|404 Not Found' "$work/answer"; then
      cat "$work/answer" >&2
      fail "could not inspect the channel; nothing was retagged"
    fi
    if [ "$decision" = keep ]; then
      echo "$image:$channel stays at newer release $current; $version does not downgrade it"
      exit 0
    fi
    if [ "$decision" = same ]; then
      [ "$previous" = "$digest" ] || fail "the same release version has another digest"
    else
      "$CRANE" tag "$image@$digest" "$channel"
    fi
    [ "$("$CRANE" digest "$image:$channel")" = "$digest" ] || fail "the channel does not name the tested image"
    CRANE="$CRANE" bash "$0" public "$image:$channel" "$digest"
    echo "$image:$channel points to $version ($digest), without rebuilding"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      printf '\nChannel alias: `%s:%s` -> `%s` (`%s`)\n' "$image" "$channel" "$version" "$digest" >> "$GITHUB_STEP_SUMMARY"
    fi
    ;;
  tags:2)
    # crane follows registry pagination. Do not turn denied access or network errors into an empty list.
    if "$CRANE" ls "$2" >"$work/tags" 2>"$work/answer"; then
      node -e 'const fs=require("node:fs");console.log(JSON.stringify(fs.readFileSync(process.argv[1],"utf8").split(/\r?\n/).filter(Boolean)))' "$work/tags"
    elif grep -qE 'NAME_UNKNOWN|404 Not Found' "$work/answer"; then
      echo '[]'
    else
      cat "$work/answer" >&2
      fail "could not list published versions; no version was selected"
    fi
    ;;
  public:3)
    mkdir "$work/nobody"
    # No credential helpers or saved login from the earlier authenticated push.
    found="$(DOCKER_CONFIG="$work/nobody" "$CRANE" digest "$2")" \
      || fail "$2 cannot be fetched anonymously"
    [ "$found" = "$3" ] || fail "anonymous pull returned $found, not the tested $3"
    DOCKER_CONFIG="$work/nobody" "$CRANE" validate --remote "${2%:*}@$3"
    echo "$2 is publicly readable and names the tested image $3"
    ;;
  *) sed -n '2,13p' "$0" >&2; exit 2 ;;
esac


