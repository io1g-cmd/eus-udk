#!/usr/bin/env bash
# Publish a clean mirror of the current tree to the GitHub backup/distribution repo.
#
#   linetree  = the single source of truth (full history, private files, daily work)
#   eus-udk   = a public snapshot mirror: one squashed commit, no private files,
#               no co-author trailers, authored as the GitHub identity.
#
# This never rewrites linetree history and never touches your working tree. It builds a
# fresh snapshot commit straight from HEAD's tree, drops the PRIVATE list, and force-
# pushes it to the mirror's branch. Run it whenever you want GitHub to catch up:
#
#   scripts/publish-github.sh            # run the test gate, then publish
#   scripts/publish-github.sh --dry-run   # run the gate + build the snapshot, don't push
#   scripts/publish-github.sh --skip-tests # publish now even if the gate is slow/unavailable
#
# The test gate (npm test) is our stand-in for GitHub Actions: since Actions is gated
# behind a billing lock on the Free plan, the gate runs here, locally, before anything
# is pushed. A real assertion failure stops the publish.
#
# Override with env: GITHUB_REMOTE, GITHUB_BRANCH, GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

REMOTE="${GITHUB_REMOTE:-github}"
BRANCH="${GITHUB_BRANCH:-main}"
RUN_TESTS=1
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) RUN_TESTS=0 ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done
export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-io1g-cmd}"
export GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-243322013+io1g-cmd@users.noreply.github.com}"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME"
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

# Files that stay local: private notes, host-specific scripts, dev output. site/ is public.
PRIVATE=(
  plan_draft.txt
  backup.ps1
  index.php
  tools/mc-r6-2.err
  tools/modechurn-out2.txt
  tools/modechurn-out3.txt
  tools/modechurn-out4.txt
  tools/modechurn-out5.txt
)

if ! git remote get-url "$REMOTE" >/dev/null 2>&1; then
  echo "no remote '$REMOTE'. Add it once with:"
  echo "  git remote add github https://github.com/io1g-cmd/eus-udk.git"
  exit 1
fi

BASE="$(git rev-parse HEAD)"
echo "snapshot from $BASE"

# --- test gate (our local stand-in for GitHub Actions) -------------------------------
if [ "$RUN_TESTS" = "1" ]; then
  echo "running test gate: npm test"
  if ! npm test; then
    echo ""
    echo "test gate FAILED — not publishing. Fix the failures, or re-run with --skip-tests."
    exit 1
  fi
  echo "test gate passed."
else
  echo "test gate skipped (--skip-tests)."
fi

# Build a throwaway index from HEAD, drop private files, write a clean tree.
export GIT_INDEX_FILE="$(mktemp)"
trap 'rm -f "$GIT_INDEX_FILE"' EXIT
git read-tree "$BASE"
for f in "${PRIVATE[@]}"; do git rm --cached -q --ignore-unmatch "$f"; done
TREE="$(git write-tree)"

# commit-tree with NO parent makes this an orphan snapshot: the mirror carries a single
# clean commit, so no local history (and none of its co-author trailers) ever reaches
# GitHub. commit-tree also takes only our message, so no trailer can leak through.
COMMIT="$(git commit-tree "$TREE" -m "EUS UDK — public snapshot (backup/distribution)")"
git update-ref refs/publish/"$BRANCH" "$COMMIT"
echo "snapshot commit $COMMIT ($(git ls-tree -r --name-only "$TREE" | wc -l | tr -d ' ') files)"

if [ "$DRY_RUN" = "1" ]; then
  echo "dry-run: snapshot built, not pushed."
  exit 0
fi

if ! git push -f "$REMOTE" "$COMMIT:refs/heads/$BRANCH" 2>push.err; then
  cat push.err >&2
  if grep -q "GH013\|secret" push.err; then
    echo ""
    echo "Push protection flagged a secret. Either remove it, or open the URL above"
    echo "(unblock-secret/...) to allow it, then re-run."
  fi
  rm -f push.err
  exit 1
fi
rm -f push.err
echo "published -> $REMOTE/$BRANCH"
