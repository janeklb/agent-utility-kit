#!/bin/sh
set -eu

deno=$1
policy=$2
instances=$3
data=$4
shift 4

usage() {
  printf 'Usage: idea-backend PROJECT [REMOTE_DEV_SERVER_ARGS...]\n' >&2
  exit 2
}

fail() {
  printf 'idea-backend: %s\n' "$1" >&2
  exit 1
}

[ "$#" -ge 1 ] && [ -n "$1" ] || usage
project=$1
shift

case "$project" in
  /*) ;;
  *)
    project_root=
    [ -r "$policy" ] || fail "Cannot read project root policy: $policy"
    # shellcheck source=/dev/null
    . "$policy"
    case "$project_root" in
      /*) project="${project_root%/}/$project" ;;
      *) fail 'Relative projects require --idea-backend-project-root at installation.' ;;
    esac
    ;;
esac

[ -d "$project" ] || fail "Project is not a directory: $project"
project=$(CDPATH='' cd -P -- "$project" && pwd -P && printf .)
newline='
'
project=${project%"$newline".}

project_name=${project##*/}
label=$(printf '%s' "${project_name:-root}" | LC_ALL=C /usr/bin/tr -c 'A-Za-z0-9._-' '_' | /usr/bin/cut -c 1-80)
project_hash=$(printf '%s' "$project" | /usr/bin/shasum -a 256)
instance="$instances/$label-${project_hash%% *}"
config_home=${XDG_CONFIG_HOME:-"$HOME/.config"}
"$deno" run --config "$data/deno.json" --lock "$data/deno.lock" --frozen \
  --cached-only --node-modules-dir=none --no-prompt --no-code-cache \
  --allow-read="$instances" --allow-read="$config_home/opencode" \
  --allow-write="$instances" --allow-write="$config_home/opencode" --allow-net=127.0.0.1 \
  "${0%/*}/prepare.ts" "$instances" "$instance" "$config_home" "$project"

properties_file="$instance/idea.properties"
[ -f "$properties_file" ] || fail "Missing IntelliJ properties: $properties_file"
mcp_port=$(/usr/bin/plutil -extract port raw -expect integer -o - "$instance/instance.json")
# Pass the properties file directly to the JVM, which parses these quotes.
properties_option=$(printf '%s' "$properties_file" | /usr/bin/sed "s/'/'\"'\"'/g")
# shellcheck disable=SC2089,SC2090
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:+$JAVA_TOOL_OPTIONS }-Didea.properties.file='$properties_option' -Didea.mcp.server.force.enable=true -Didea.mcp.server.force.port=$mcp_port"
printf 'IntelliJ MCP endpoint: http://127.0.0.1:%s/stream\n' "$mcp_port" >&2

REMOTE_DEV_TRUST_PROJECTS=1 exec "/Applications/IntelliJ IDEA.app/Contents/bin/remote-dev-server.sh" run "$project" "$@"
