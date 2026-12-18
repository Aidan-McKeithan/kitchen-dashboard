#!/bin/sh
# Nightly backup of this household's data/ folder (recipes, lists, meals, photos)
# to the `data` branch of the household's own private GitHub repo.
# data/ is its own git repo (install.sh sets it up). Run by kitchen-backup.timer.
set -e
cd "$(dirname "$(readlink -f "$0")")/../data"
[ -d .git ] || { echo "data/ is not a git repo; run deploy/install.sh"; exit 1; }

# The live SQLite file can change mid-copy, so back up a plain-text dump instead.
../.venv/bin/python - <<'EOF'
import os, sqlite3
db = sqlite3.connect("dashboard.db")
with open("dashboard.sql.tmp", "w") as f:
    for line in db.iterdump():
        f.write(line + "\n")
db.close()
os.replace("dashboard.sql.tmp", "dashboard.sql")
EOF

git add -A
if git diff --cached --quiet; then echo "data unchanged"; exit 0; fi
git commit -q -m "Backup $(date +%F)"
git push -q origin HEAD:data && echo "data backed up"
