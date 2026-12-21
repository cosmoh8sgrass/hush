#!/usr/bin/env bash
# Hush's output for every sample file, level and plan, checked with Snapmaker's firmware code.
#
#   bash verify/matrix.sh                  fixtures/corpus/ -> verify/evidence/matrix.json, EVIDENCE.md
#   bash verify/matrix.sh --corpus         every print file under corpus/ -> matrix-corpus.json
#   bash verify/matrix.sh --prove-checks   break an output on purpose, once per check
#   bash verify/matrix.sh FILE...          only these files; results stay in verify/out/matrix/
#
# Options: --jobs N, --out DIR, --keep. Needs Docker, bun and Python 3. The checks are listed
# in verify/matrix.py. Exit code: 0 every check passed, 1 a check failed, 2 the matrix could
# not run.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python="$(command -v python3 || command -v python)"

# matrix.py runs verify.sh for every file. On Windows a bare "bash" from Python can be WSL's,
# which cannot see Docker Desktop's paths, so it is given this shell.
HUSH_BASH="$BASH"
if command -v cygpath >/dev/null 2>&1; then
  HUSH_BASH="$(cygpath -m "$BASH")"
fi
export HUSH_BASH
exec "$python" "$here/matrix.py" "$@"
