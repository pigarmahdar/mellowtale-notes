#!/usr/bin/env bash
set -euo pipefail

# Sync only the dedicated Obsidian Blog folder into Quartz content/
VAULT_BLOG="/Users/pigarmahdargmail.com/Documents/Bacon Notes/2. Mellow & Tale/06 Writing/Blog/"
QUARTZ_CONTENT="./content/"

if [[ ! -d "$VAULT_BLOG" ]]; then
  echo "Error: Obsidian Blog folder not found at: $VAULT_BLOG" >&2
  exit 1
fi

rsync -av --delete \
  --exclude='.DS_Store' \
  --exclude='.obsidian/' \
  --exclude='.gitkeep' \
  "$VAULT_BLOG" "$QUARTZ_CONTENT"

MODE="${1:-sync}"

case "$MODE" in
  sync)
    echo "Synced Obsidian Blog folder into content/."
    ;;
  preview)
    npx quartz build --serve
    ;;
  publish)
    npx quartz build
    git add content/
    if git diff --cached --quiet; then
      echo "No content changes to commit."
    else
      git commit -m "Publish notes: $(date '+%Y-%m-%d %H:%M')"
    fi
    git push
    ;;
  *)
    echo "Usage: $0 [sync|preview|publish]" >&2
    exit 1
    ;;
esac
