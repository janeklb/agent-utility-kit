# Sourced by the installed Bash -p launcher after loading its fixed policy file.
set -euo pipefail

# This is a local macOS runner. Do not let project PATH, HOME, TMPDIR, or
# Deno startup variables change its executable or permission policy.
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
export LC_ALL=C
unset CDPATH

if (( $# != 0 )); then
  printf 'Usage: %s < script.ts\n' "$0" >&2
  exit 64
fi

fail() {
  printf 'run-secure-js: %s\n' "$*" >&2
  exit 77
}

cwd="$(pwd -P)"
home_directory="$(/bin/realpath "$home_directory")"
# Reject home and its ancestors even if an allowed root is reconfigured later.
if [[ "$cwd" = / || "$cwd" = "$home_directory" || "$home_directory" = "$cwd/"* ]]; then
  fail "Refusing home directory or ancestor: $cwd"
fi
allowed=false
for root in "${allowed_roots[@]}"; do
  root="$(/bin/realpath "$root")" || fail "Allowed root is missing: $root"
  case "$cwd" in
    "$root"|"$root/"*) allowed=true; break ;;
  esac
done
[[ "$allowed" = true ]] || fail "Working directory is outside allowed locations: $cwd"
cd -- "$cwd"

# Ignore caller TMPDIR. OpenCode supplies the session ID per shell invocation;
# never infer it from cwd or PID. Keep scratch (and Deno's cache) after failure.
umask 077
temporary_root="$(/usr/bin/getconf DARWIN_USER_TEMP_DIR)"
temporary_root="$(/bin/realpath "$temporary_root")"
scratch_parent="$temporary_root/opencode"
if [[ "$cwd" = *,* || "$scratch_parent" = *,* ]]; then
  fail "Comma in working or scratch path (cwd: $cwd; scratch parent: $scratch_parent). Exiting as a deliberately lazy short-circuit to simplify the code instead of escaping Deno permission lists."
fi
[[ ! -L "$scratch_parent" ]] || fail "Scratch parent must not be a symlink: $scratch_parent"
/bin/mkdir -p "$scratch_parent"
if [[ "${OPENCODE_SESSION_ID+x}" = x ]]; then
  [[ "$OPENCODE_SESSION_ID" =~ ^ses_[A-Za-z0-9_-]{1,128}$ ]] || fail "Invalid OPENCODE_SESSION_ID"
  scratch_directory="$scratch_parent/run-secure-js.session.$OPENCODE_SESSION_ID"
  [[ ! -L "$scratch_directory" ]] || fail "Session scratch must be a private owned directory: $scratch_directory"
  /bin/mkdir -p "$scratch_directory"
  [[ -d "$scratch_directory" && ! -L "$scratch_directory" && -O "$scratch_directory" &&
    "$(/usr/bin/stat -f '%Lp' "$scratch_directory")" = 700 ]] || fail "Session scratch must be a private owned directory: $scratch_directory"
else
  # Standalone callers without an OpenCode identity retain per-invocation scratch.
  scratch_directory="$(/usr/bin/mktemp -d "$scratch_parent/run-secure-js.XXXXXXXX")"
fi

printf 'Read-only working directory: %s\n' "$cwd" >&2
printf 'Scratch directory (retained; Deno.args[0]): %s\n' "$scratch_directory" >&2

exec /usr/bin/env -i \
  HOME="$scratch_directory" \
  TMPDIR="$scratch_directory" \
  DENO_DIR="$scratch_directory/.deno" \
  DENO_NO_UPDATE_CHECK=1 \
  NO_COLOR=1 \
  PATH=/usr/bin:/bin \
  "$deno_binary" run \
  --ext=ts \
  --no-config \
  --no-lock \
  --no-code-cache \
  --no-remote \
  --no-npm \
  --node-modules-dir=none \
  --no-prompt \
  --allow-read="$cwd,$scratch_directory" \
  --allow-write="$scratch_directory" \
  --deny-import \
  --deny-net \
  --deny-env \
  --deny-sys \
  --deny-run \
  --deny-ffi \
  - "$scratch_directory"
