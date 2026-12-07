#!/usr/bin/env bash
# What did wrangler's own debug log say? Prints, for each file in wrangler's
# log directory, its error blocks and its last few messages, and nothing else.
#
# CI runs this when an e2e job fails (.github/workflows/deploy.yml). It used to
# `cat` every file in full: close to a megabyte each, nearly all of it debug
# chatter and repeated warnings, printed AFTER the Playwright output. That pushed
# the test failure out of view, and past the ~37 KB tail the GitHub API returns
# for a job log, so the one error block the step was there to surface was
# exactly what nobody could read (issue #569). The Playwright report is
# uploaded as an artifact anyway; this only has to be readable when someone
# reaches for it.
#
# Run it locally the same way:
#
#   bash web/scripts/wrangler-debug-logs.sh                 # the default amounts below
#   bash web/scripts/wrangler-debug-logs.sh 500             # more of a file with errors
#   WRANGLER_LOG_PATH=some/dir bash web/scripts/wrangler-debug-logs.sh
#
# Locally the directory keeps 30 days of sessions, so expect many files; in CI
# it holds this run's alone.
#
# How to read it: wrangler appends one block per message,
#
#   --- 2026-12-07T09:18:52.419Z warn
#   <the message>
#   ---
#
# at every level from `debug` up, whatever WRANGLER_LOG says (WRANGLER_LOG sets
# what reaches the terminal, not the file). The `error` blocks are the payload.
# This is not the request log: wrangler's debug log names no requests. For
# those, and for what was in flight when wrangler died, see
# web/scripts/wrangler-crashes.sh.
set -euo pipefail

# How much of each file's end to print, debug blocks left out (they are the
# metrics and inspector chatter, a block every few seconds). A file with an
# error block gets more, for what led up to it. A file without one is usually
# a command that finished cleanly, like the migrations, and its end is a table.
#
# The sizes are small on purpose. The GitHub API returns only about the last
# 37 KB of a job log, each line costs about 30 bytes of timestamp there, and
# the Playwright summary sits just above this step: CI run 47790414049 printed
# 48 KB here with 200 lines a file, which was still too much.
tail_lines="${1:-100}"
quiet_tail_lines="${WRANGLER_DEBUG_LOG_QUIET_TAIL:-20}"
# The first this many error blocks of each file. A sick run can log an error
# per request, and a dump of thousands of them would bury the failure again.
max_errors="${WRANGLER_DEBUG_LOG_MAX_ERRORS:-20}"

# Where wrangler writes: WRANGLER_LOG_PATH if set (a directory, or one .log
# file), otherwise the logs directory in its global config. That is
# ~/.config/.wrangler on Linux unless XDG_CONFIG_HOME moves it, and ~/.wrangler
# where an older wrangler made one first.
logs="${WRANGLER_LOG_PATH:-}"
if [ -z "$logs" ]; then
  logs="${XDG_CONFIG_HOME:-$HOME/.config}/.wrangler/logs"
  if [ ! -d "$logs" ] && [ -d "$HOME/.wrangler/logs" ]; then
    logs="$HOME/.wrangler/logs"
  fi
fi

files=()
if [ -f "$logs" ]; then
  files=("$logs")
elif [ -d "$logs" ]; then
  shopt -s nullglob
  files=("$logs"/*.log)
  shopt -u nullglob
fi

if [ "${#files[@]}" -eq 0 ]; then
  echo "wrangler-debug-logs: no wrangler log files at $logs (wrangler did not start, or WRANGLER_WRITE_LOGS turned them off)."
  exit 0
fi

# A group folds in the Actions log viewer; anywhere else the marker would be
# noise.
group() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::group::$*" || echo "=== $*"; }
endgroup() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::endgroup::" || echo; }

# Print the error blocks of one file, numbered by line, up to max_errors.
# A block runs from its `--- <time> error` header to the next line that is
# exactly `---`.
error_blocks() {
  awk -v max="$max_errors" '
    /^--- [0-9]{4}-[0-9]{2}-[0-9]{2}T[^ ]+ [a-z]+$/ {
      if ($3 == "error") {
        n++
        if (n <= max) { inside = 1; printf "%6d: %s\n", NR, $0 }
        next
      }
    }
    inside {
      printf "%6d: %s\n", NR, $0
      if ($0 == "---") inside = 0
    }
    END {
      if (n > max) printf "(and %d more error blocks; the first %d are above)\n", n - max, max
    }
  ' "$1"
}

# The file without its debug blocks, for the tail.
without_debug() {
  awk '
    /^--- [0-9]{4}-[0-9]{2}-[0-9]{2}T[^ ]+ [a-z]+$/ { skip = ($3 == "debug") }
    !skip { print }
    skip && $0 == "---" { skip = 0 }
  ' "$1"
}

# Every file's size and error count first, outside any group, so the dump says
# where to look before anything is folded away.
echo "wrangler-debug-logs: ${#files[@]} file(s) in $logs:"
total_errors=0
for f in "${files[@]}"; do
  lines=$(wc -l <"$f" | tr -d ' ')
  bytes=$(wc -c <"$f" | tr -d ' ')
  errors=$(grep -cE '^--- [0-9]{4}-[0-9]{2}-[0-9]{2}T[^ ]+ error$' "$f" || true)
  total_errors=$((total_errors + errors))
  printf '  %s  %s lines, %s bytes, %s error block(s)\n' "$(basename "$f")" "$lines" "$bytes" "$errors"
done
if [ "$total_errors" -eq 0 ]; then
  echo "wrangler-debug-logs: no error blocks in any file; the end of each follows."
fi
echo

for f in "${files[@]}"; do
  group "$(basename "$f")"
  if grep -qE '^--- [0-9]{4}-[0-9]{2}-[0-9]{2}T[^ ]+ error$' "$f"; then
    echo "--- error blocks (line numbers in the file) ---"
    error_blocks "$f"
    echo
    n="$tail_lines"
  else
    echo "--- no error blocks ---"
    n="$quiet_tail_lines"
  fi
  echo "--- the last $n lines, debug blocks left out ---"
  without_debug "$f" | tail -n "$n"
  endgroup
done
