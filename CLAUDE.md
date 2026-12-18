# Kitchen Dashboard – project context

## Goal
Wall-mounted kitchen dashboard for me (Aidan) and my fiancée, replacing a Skylight-style calendar.
Must match her design (screenshot provided separately): dark theme, rounded cards, "Good morning" greeting + date + clock,
Weather card, Today's Schedule, To-do List, Dinner Tonight, Upcoming Events (next 7 days),
bottom tab bar: Home, Calendar, Lists, Meals, Settings.
We must be able to add/check off to-dos and set meals from our phones on the home network.

## Hardware / system
- Raspberry Pi 5 (8GB), Raspberry Pi OS 64-bit (Debian 13 trixie), labwc (Wayland) desktop, autologin
- Hostname: MACHouse (machouse.local), user: ahmckeit, managed headless over SSH
- Screen blanking already disabled via raspi-config
- Display: HDMI monitor now; may switch to a touchscreen later (design should be touch-friendly)
- Location for weather: Creedmoor, NC (use Open-Meteo, no API key)

## Existing stuff on the Pi
- MagicMirror² is installed in ~/MagicMirror, run by pm2 (process name "MagicMirror"). Keep it as a fallback until the new dashboard works; then we'll `pm2 stop MagicMirror` and kiosk Chromium to the new app.
- MagicMirror's config (~/MagicMirror/config/config.js) contains my Google Calendar *secret iCal URL*. Don't hard-code it in this repo; read it from a .env file (gitignored).

## Tech choices
- Backend: Python + FastAPI, SQLite for to-dos and meals
- Frontend: plain HTML/CSS/JS (no heavy frameworks), served by the backend
- Calendar: start with the Google iCal feed; Google Calendar API later if needed
- Run as a systemd service so it starts on boot; Chromium in kiosk mode on the display

## How I want to work
- I'm an EE grad (FPGA/RTL, some Python) learning web dev/Linux as we go. Explain what you're doing and why, in short chunks.
- Build incrementally: home screen + to-do list first, then the rest.
- Ask before deleting anything or changing system-wide settings.

## Extra context (added from planning chat)

### Hardware history / reliability
- Original Samsung EVO Plus microSD failed (I/O errors after an apt upgrade; Imager verify failed). Now running on a SanDisk 128GB card. Power checked: vcgencmd get_throttled = 0x0.
- Keep SD writes reasonable (no chatty logging to disk, no frequent DB writes in loops). Later we may enable the overlay filesystem (raspi-config) to protect against power-loss corruption.

### Display
- Currently a landscape Sceptre HDMI monitor. Plan to buy a 22–24" USB touchscreen later (possibly portrait), so keep layout responsive and touch-friendly.
- MagicMirror runs fullscreen via Electron and will cover the screen while it's running; stop it (pm2 stop MagicMirror) when testing the new dashboard on the display.

### Ports / services
- MagicMirror uses port 8080. Use a different port for this app (e.g., 8000).
- Node 22 and pm2 are installed (from the MagicMirror install).
- The MagicMirror installer changed the Plymouth boot splash to a MagicMirror theme; we may change it later.

### Calendars
- My main Google calendar's secret iCal URL works but currently returns 0 events (it's mostly empty).
- Other calendars: "Aidan Events / To-Do" (shared with me; may not expose a secret iCal URL), "Holidays in United States". My fiancée will send her own secret iCal URL to add later.
- Google Birthdays and Google Tasks are NOT available via iCal (would need the Google API).
- Support multiple calendars with a color/person label per calendar (e.g., blue = Aidan, pink = Family/fiancée).

### Future feature ideas (not now, but design so they're easy to add)
- Phone control: mobile page saved to phone home screens ("Add to Home Screen" / PWA-style).
- Away/Home modes: detect our phones on Wi-Fi, switch to a photo/away screen or turn display off when we're both gone.
- PIR motion sensor on GPIO to wake/sleep the screen.
- Photo slideshow (Google Photos album or local folder) as idle/background.
- Grocery list, meal plan for the week, chore chart, dog tracker (fed/walked/meds), trash-day reminder, commute time to RTP, football scores/schedules.
- Night mode: screen off overnight on a schedule.
- Later: Home Assistant integration (lights, cameras), Tailscale for access away from home.

### Network
- Reach the Pi as machouse.local. Plan to set a DHCP reservation in the router. scp from Windows works.

## Current setup (as built)
- Code: `app/` (FastAPI: main.py API, db.py SQLite at data/dashboard.db, weather.py, calendars.py), `static/` (index.html, style.css, app.js).
- Calendars + location live in `.env` (gitignored): CAL<n>_NAME / CAL<n>_COLOR / CAL<n>_URL. Configured: CAL1 Aidan (blue), CAL2 Holidays (green), CAL3 Kaitlyn (pink), CAL4 Aidan Events (purple; shared "Aidan Events / To-Do" calendar Kaitlyn manages).
- Server: systemd *user* service `kitchen-dashboard` (deploy/kitchen-dashboard.service, symlinked into ~/.config/systemd/user). `systemctl --user restart kitchen-dashboard` after backend changes; front-end changes just need a page reload.
- Kiosk: ~/.config/labwc/autostart (copy of deploy/labwc-autostart) runs deploy/kiosk.sh via lwrespawn → Chromium `--kiosk --ozone-platform=wayland --password-store=basic` at http://localhost:8000/?kiosk. (Without --password-store=basic Chromium hangs on the keyring; without --ozone-platform=wayland it fails looking for X11.)
- Display orientation: currently LANDSCAPE (waiting on a vertical mount). Switch with `deploy/rotate.sh portrait` or `deploy/rotate.sh landscape` — copies deploy/kanshi.<mode>.config to ~/.config/kanshi/config and applies it live. Portrait = transform 90 (use 270 if upside-down). The page layout adapts automatically to either.
- MagicMirror: stopped in pm2 (`pm2 stop MagicMirror && pm2 save`). Fallback: `pm2 start MagicMirror`.
- Household data vs code (2026-12-16): ALL per-household data lives in data/ (gitignored by the code repo): dashboard.db, recipes.json, recipe-photos/. data/ is its own git repo pushed to the `data` branch of the same GitHub repo by deploy/backup.sh (nightly, kitchen-backup.timer): it commits recipes.json, dashboard.sql (text dump of the db) and photos (thumbs excluded; rebuilt on demand). `main` = code only, so other households can fork it.
- Recipe-book photos: uploaded from phones on the Meals tab -> data/recipe-photos/<name>.jpg (+ thumbs/). HEIC auto-converted to JPEG.
- Recipe box: data/recipes.json (new households start empty with DEFAULT_PANTRY). Started with 29 recipes transcribed from Kaitlyn's book (page photos in data/recipe-photos); ingredients stored as {qty, unit, item, note, optional}; `check` = things for her to verify; `pairs_with` = linked sides. app/recipes.py parses ingredient lines and builds the combined grocery list (pantry staples excluded). Meals can link recipe_id + sides. UI: Meals tab = Plan | Recipes; deep links /#recipe/<id>, /#pick/<day>, /#grocery.
- Auto photo->recipe (2026-12-16): app/recipe_reader.py. After an upload the page calls POST /api/recipe-reads {photos:[...]} (max 10); a background thread sends the photos (shrunk to 1568px) to Claude (claude-opus-5-5, structured output) and adds the recipes with a check flag + photo links (`photos` list). Needs ANTHROPIC_API_KEY in .env (hidden in the UI without it). Job status is in memory only. Photo viewer has "Make recipe from this" for re-reads.
- Siri: POST /api/lists/{grocery|todo}/quick-add {text} splits on commas/"and", skips duplicates, returns {message} for Siri to speak.
- Phones: http://machouse.local:8000 (or http://192.168.1.2:8000); `?kiosk` adds night-mode blanking + auto-return to Home.
- Linger enabled (`loginctl enable-linger ahmckeit`), so the user service runs even with no login session.
- Tailscale installed on the Pi (MagicDNS on). Away access: http://machouse:8000 (Tailscale IP 100.77.138.81). Fiancée to be invited to the tailnet later.
- GitHub backup: private repo git@github.com:Aidan-McKeithan/kitchen-dashboard.git (Pi SSH key ~/.ssh/id_ed25519 added to GitHub). Push after each commit. .env and data/ are NOT in git.

## Open items / next steps (as of 2026-11-16)
- Test a full reboot (`sudo reboot`): confirm server, kiosk, Tailscale come back and MagicMirror stays stopped.
- Switch to portrait when the vertical mount arrives (`deploy/rotate.sh portrait`).
- Ideas queued: recipe box + pick recipes in Meals + auto-generate weekly grocery list (ask what format Kaitlyn's recipe book is: physical/app/links);
  nightly backup of data/dashboard.db; optional PIN; Google Calendar API if iCal delay is annoying.
- Roadmap (agreed order):
  1. Siri Shortcut: "Hey Siri, add X to groceries" -> POST /api/lists/grocery over Tailscale (no app changes needed).
  2. DONE 2026-11-16: recipe box + recipe picking in Meals + weekly grocery list builder. Follow-up: Kaitlyn to review 7 flagged recipes; existing plan entries (Nov 16–20) are plain text, not linked to recipes.
  3. Common-item suggestions on Groceries from purchase history (frequency/interval of items added/checked; no AI).
  4. AI voice commands from the phone page ("add milk, tacos on Thursday"); wall-screen voice later would need a USB mic.
- Other households: deploy/install.sh sets up a fresh Pi (packages, venv, .env from deploy/env.example, data/ + backup, systemd units, linger, kiosk autostart, kanshi, no blanking). Plan: each household gets its own GitHub repo (a copy of this one, `upstream` remote = this repo) so shared features merge in and household-only features stay there. Rachel's unit (sister-in-law, built 2026-12-17): Pi 5 4GB, hostname rachel-kitchen (rachel-kitchen.local), user rachel (passwordless sudo, SSH key-only: this Pi's key), repo git@github.com:Aidan-McKeithan/kitchen-dashboard-rachel.git (her Pi has its own deploy key), Franklinton NC weather, CXK CF15T 15.6" touchscreen (SiS USB touch), landscape. Set up by hand following install.sh. Code reaches it by: push to her repo, then `ssh rachel@rachel-kitchen.local 'cd kitchen-dashboard && git pull && systemctl --user restart kitchen-dashboard'`.
- Tailscale: Kaitlyn's phone (iphone-13) joined via auth key, listed under Aidan's account. Tailnet owner = Aidan's Google login (check `tailscale status` for which). rachel-kitchen joined 2026-12-18 (SSH via `rachel@rachel-kitchen` works). Rachel's phone: her OWN Tailscale account + a share link for rachel-kitchen (Christmas gift, so share link goes on a card). Not done yet: disable key expiry on both Pis; her calendar iCal links (need her Google login, probably on Christmas); deploy key on her repo; her Wi-Fi.
- Feature ideas from Aidan (2026-12-18, discuss before building): (1) photo slideshow / screensaver that shuffles pictures after the screen hasn't been touched for a while (Aidan will provide photos); (2) an extra section/tab at the end, e.g. a "whiteboard" (draw/scribble notes).
