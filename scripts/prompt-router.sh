#!/usr/bin/env bash
# UserPromptSubmit hook: suggests use-zanker for clear frontend UX/UI prompts, silent otherwise.
# Never blocks a prompt: any failure, including a missing Node.js, exits 0 with no output.
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
command -v node >/dev/null 2>&1 || exit 0
node "$SCRIPT_DIR/../src/prompt-router.mjs" || true
exit 0
