#!/usr/bin/env bash
# Toolchain-portable proofzoom extraction helper.
#
# Usage:
#   scripts/extract.sh <target-project-dir> <TheoremName> \
#     [--out <file>] [--bundle-dir <dir>] [--gzip] [--with-steps|--no-steps] \
#     [--use-target-toolchain]
#
# What it does:
#   1. Reads the target project's lean-toolchain and compares it with the
#      pinned extractor toolchain (tested with leanprover/lean4:v4.37.1).
#   2. Never modifies tracked files inside the target project. The extractor
#      sources are staged into <target>/.lake/proofzoom-extractor/extractor and
#      built there.
#   3. Builds the target project with lake (if needed) and runs the staged
#      extractor against it, forwarding output flags unchanged.
#
# If the target's toolchain differs, the script warns clearly and exits
# non-zero unless --use-target-toolchain is passed. That experimental mode
# stages the target toolchain into the build directory and attempts to build
# the extractor with it; Lean API changes between versions may still require
# source patches.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
EXTRACTOR_SRC="$REPO_ROOT/extractor"

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

if [[ $# -lt 2 || "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 2
fi

TARGET_DIR="$1"
THEOREM="$2"
shift 2

USE_TARGET_TOOLCHAIN=0
EXTRA_ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --use-target-toolchain)
      USE_TARGET_TOOLCHAIN=1
      shift
      ;;
    --out|--bundle-dir)
      if [[ $# -lt 2 ]]; then
        echo "extract.sh: $1 requires a path" >&2
        exit 2
      fi
      # Resolve relative output paths before changing into the staging dir.
      resolved="$(realpath -m -- "$2")"
      EXTRA_ARGS+=("$1" "$resolved")
      shift 2
      ;;
    --gzip|--with-steps|--no-steps)
      EXTRA_ARGS+=("$1")
      shift
      ;;
    *)
      EXTRA_ARGS+=("$1")
      shift
      ;;
  esac
done

if [[ ! -d "$TARGET_DIR" ]]; then
  echo "extract.sh: target project directory not found: $TARGET_DIR" >&2
  exit 1
fi
TARGET_ABS="$(cd "$TARGET_DIR" && pwd)"

if [[ ! -f "$TARGET_ABS/lean-toolchain" ]]; then
  echo "extract.sh: target project has no lean-toolchain file: $TARGET_ABS" >&2
  exit 1
fi
if [[ ! -f "$EXTRACTOR_SRC/lean-toolchain" ]]; then
  echo "extract.sh: extractor lean-toolchain missing at $EXTRACTOR_SRC" >&2
  exit 1
fi

TARGET_TC="$(tr -d '[:space:]' < "$TARGET_ABS/lean-toolchain")"
EXTRACTOR_TC="$(tr -d '[:space:]' < "$EXTRACTOR_SRC/lean-toolchain")"

echo "extract.sh: target toolchain:    $TARGET_TC"
echo "extract.sh: extractor toolchain: $EXTRACTOR_TC"

if [[ "$TARGET_TC" != "$EXTRACTOR_TC" ]]; then
  echo "extract.sh: WARNING: toolchain mismatch — Lean oleans are not portable across versions." >&2
  echo "extract.sh: Tested compatible pin: $EXTRACTOR_TC" >&2
  if [[ "$USE_TARGET_TOOLCHAIN" -eq 0 ]]; then
    echo "extract.sh: Re-run with --use-target-toolchain to experimentally build the staged extractor with $TARGET_TC." >&2
    exit 2
  fi
  echo "extract.sh: --use-target-toolchain enabled (experimental); build/runtime errors are possible." >&2
fi

export PATH="${HOME:-}/.elan/bin:$PATH"
if ! command -v lake >/dev/null 2>&1; then
  echo "extract.sh: lake not found on PATH (install elan/Lean first)" >&2
  exit 1
fi

STAGE_ROOT="$TARGET_ABS/.lake/proofzoom-extractor"
STAGE_EXTRACTOR="$STAGE_ROOT/extractor"
echo "extract.sh: staging extractor into $STAGE_EXTRACTOR"
rm -rf "$STAGE_EXTRACTOR"
mkdir -p "$STAGE_EXTRACTOR/ProofZoom"
cp "$EXTRACTOR_SRC/lean-toolchain" "$STAGE_EXTRACTOR/"
cp "$EXTRACTOR_SRC/lakefile.lean" "$STAGE_EXTRACTOR/"
cp "$EXTRACTOR_SRC/lake-manifest.json" "$STAGE_EXTRACTOR/"
cp "$EXTRACTOR_SRC/Main.lean" "$STAGE_EXTRACTOR/"
cp "$EXTRACTOR_SRC/ProofZoom.lean" "$STAGE_EXTRACTOR/"
cp "$EXTRACTOR_SRC/ProofZoom/"*.lean "$STAGE_EXTRACTOR/ProofZoom/"

if [[ "$USE_TARGET_TOOLCHAIN" -eq 1 ]]; then
  cp "$TARGET_ABS/lean-toolchain" "$STAGE_EXTRACTOR/lean-toolchain"
fi

echo "extract.sh: building target project (lake build)"
(cd "$TARGET_ABS" && lake build)

echo "extract.sh: building staged extractor"
(cd "$STAGE_EXTRACTOR" && lake build)

echo "extract.sh: extracting $THEOREM"
(cd "$STAGE_EXTRACTOR" && lake exe proofzoom "$TARGET_ABS" "$THEOREM" "${EXTRA_ARGS[@]}")
