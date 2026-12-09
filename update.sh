#!/bin/sh
# Copy the deployed app files into this working tree.
# Run from the repository root: sh update.sh
set -e
SITE=${SITE:-https://bug-catcher-code-r6pzaq-preview.freebuff.site}
for f in server.js lib/runpod.js lib/runpod-rules.js lib/runpod-headline.js \
  lib/superplane.js lib/entire.js lib/entire-headline.js \
  public/index.html public/style.css public/app.js; do
  mkdir -p "$(dirname "$f")"
  curl -fsSL "$SITE/$f" -o "$f"
  echo "wrote $f"
done
