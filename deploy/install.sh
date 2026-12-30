#!/bin/bash
# One-shot setup of a Kitchen Dashboard on a fresh Raspberry Pi
# (Raspberry Pi OS 64-bit with desktop, autologin on). Safe to run again.
#
#   git clone <this household's repo> ~/kitchen-dashboard
#   ~/kitchen-dashboard/deploy/install.sh
#
# What it does, step by step (each step prints what it's doing):
#   1. installs the few system packages we need          (sudo)
#   2. makes the Python environment (.venv)
#   3. creates .env from deploy/env.example if missing   (fill it in afterwards)
#   4. sets up data/ (this household's data) + its nightly GitHub backup;
#      if the GitHub repo already has a "data" branch, it's restored from there
#   5. installs + starts the server and backup timer (systemd user units)
#   6. lets them run without anyone logged in (linger) + phone-like Wi-Fi
#      reconnect and the Wi-Fi popup (deploy/wifi-setup.sh)  (sudo)
#   7. kiosk: Chromium fullscreen at login, landscape screen, no screen blanking (sudo)
set -euo pipefail

APP="$HOME/kitchen-dashboard"
DEPLOY="$APP/deploy"
say() { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }

if [ "$(readlink -f "$(dirname "$0")/..")" != "$(readlink -f "$APP")" ]; then
  echo "Please clone the repo to $APP first (the systemd units expect that path)."; exit 1
fi

say "1/7 System packages"
sudo apt-get update -qq
sudo apt-get install -y -qq git python3-venv curl chromium kanshi wlr-randr

say "2/7 Python environment"
[ -d "$APP/.venv" ] || python3 -m venv "$APP/.venv"
"$APP/.venv/bin/pip" install -q --upgrade pip
"$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"

say "3/7 Settings (.env)"
if [ -f "$APP/.env" ]; then
  echo ".env already exists, leaving it alone."
else
  cp "$DEPLOY/env.example" "$APP/.env"
  echo "Created .env from the template. Fill in calendars + location: nano $APP/.env"
fi
chmod 600 "$APP/.env"

say "4/7 Household data + backup"
REMOTE=$(git -C "$APP" remote get-url origin)
mkdir -p "$APP/data"
if [ -d "$APP/data/.git" ]; then
  echo "data/ backup already set up."
elif [ -z "$(ls -A "$APP/data")" ] && git ls-remote --exit-code --heads "$REMOTE" data >/dev/null 2>&1; then
  echo "Found a backup on GitHub; restoring it into data/."
  rmdir "$APP/data"
  git clone -q -b data "$REMOTE" "$APP/data"
  if [ -f "$APP/data/dashboard.sql" ] && [ ! -f "$APP/data/dashboard.db" ]; then
    "$APP/.venv/bin/python" -c "import sqlite3; c=sqlite3.connect('$APP/data/dashboard.db'); c.executescript(open('$APP/data/dashboard.sql').read()); c.commit()"
  fi
else
  git -C "$APP/data" init -q -b data
  git -C "$APP/data" remote add origin "$REMOTE"
  echo "Started a new, empty household. Backups go to the 'data' branch of $REMOTE"
fi
cat > "$APP/data/.gitignore" <<'EOF'
# Backed up: recipes.json, dashboard.sql (text copy of the database), recipe-photos/*.jpg
dashboard.db
dashboard.db-journal
*.tmp
recipe-photos/thumbs/
slideshow/thumbs/
EOF
for k in user.name user.email; do  # commit identity for backups = the code repo's
  v=$(git -C "$APP" config "$k" || true); [ -n "$v" ] && git -C "$APP/data" config "$k" "$v"
done
git -C "$APP/data" config user.name >/dev/null || git -C "$APP/data" config user.name "$(hostname)"
git -C "$APP/data" config user.email >/dev/null || git -C "$APP/data" config user.email "$USER@$(hostname).local"

say "5/7 Server + nightly backup (systemd user units)"
mkdir -p "$HOME/.config/systemd/user"
for u in kitchen-dashboard.service kitchen-backup.service kitchen-backup.timer; do
  ln -sf "$DEPLOY/$u" "$HOME/.config/systemd/user/$u"
done
systemctl --user daemon-reload
systemctl --user enable --now kitchen-dashboard.service kitchen-backup.timer

say "6/7 Run without a login session (linger) + Wi-Fi reconnect"
sudo loginctl enable-linger "$USER"
"$DEPLOY/wifi-setup.sh"

say "7/7 Kiosk screen"
mkdir -p "$HOME/.config/labwc" "$HOME/.config/kanshi"
if [ -f "$HOME/.config/labwc/autostart" ] && ! grep -q kiosk.sh "$HOME/.config/labwc/autostart"; then
  cp "$HOME/.config/labwc/autostart" "$HOME/.config/labwc/autostart.before-kitchen"
fi
sed "s#HOME_DIR#$HOME#" "$DEPLOY/labwc-autostart" > "$HOME/.config/labwc/autostart"
[ -f "$HOME/.config/kanshi/config" ] || cp "$DEPLOY/kanshi.landscape.config" "$HOME/.config/kanshi/config"
sudo raspi-config nonint do_blanking 1 || echo "(couldn't turn off screen blanking; do it in raspi-config > Display)"

for i in $(seq 1 20); do curl -s -o /dev/null http://localhost:8000/api/rev && break; sleep 1; done
say "Done"
echo "Server:  $(systemctl --user is-active kitchen-dashboard)   (http://$(hostname).local:8000)"
echo "Next:    nano $APP/.env   (calendars, LAT/LON), then: systemctl --user restart kitchen-dashboard"
echo "Reboot to start the wall-screen kiosk: sudo reboot"
