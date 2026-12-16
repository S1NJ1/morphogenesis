#!/bin/bash
# Torus Morphogenesis for macOS: serves the Torus Labs on this Mac only and opens Morphogenesis.
# Texture Lab and Morphogenesis share one local address, so looks pass between them.
# First run: right-click this file > Open (macOS asks once because it came from the internet).
cd "$(dirname "$0")/dist" || exit 1
PORT=8765
URL="http://127.0.0.1:$PORT/motion.html"
if curl -sf -o /dev/null "http://127.0.0.1:$PORT/handoff.js"; then
  # The Labs are already being served (the other launcher is open): just open this one.
  open "$URL"; exit 0
fi
if command -v python3 >/dev/null 2>&1 && python3 -c "import http.server" >/dev/null 2>&1; then
  (sleep 1; open "$URL") &
  echo "Torus Labs are running at http://127.0.0.1:$PORT (close this window to stop them)"
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
else
  # No Python: open the files directly in Chrome. Looks then move between the Labs as saved studies.
  if [ -d "/Applications/Google Chrome.app" ]; then open -a "Google Chrome" "motion.html"; else open "motion.html"; fi
fi
