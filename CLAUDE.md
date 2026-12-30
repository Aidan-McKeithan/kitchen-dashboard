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

## Current setup (as built, updated 2026-12-18)

### Code layout
- `app/` (FastAPI): main.py (API + routes), db.py (SQLite at data/dashboard.db, settings, `rev` counter), weather.py (Open-Meteo, 10 days + hourly), calendars.py (iCal + live Google), gcal.py (Google Apps Script link), recipes.py, recipe_reader.py (Claude photo->recipe), photos.py (recipe photos), gallery.py (slideshow photos, app icon, whiteboard).
- `static/`: index.html, style.css, app.js (plain JS, no framework). Clients poll `/api/rev` every 4 s and re-render when it changes, so edits from any phone show everywhere within ~4 s (settings too). Static files are served no-cache.
- `deploy/`: install.sh (fresh Pi setup), kiosk.sh, labwc-autostart, kitchen-dashboard.service, kitchen-backup.service/.timer + backup.sh, rotate.sh + kanshi configs, env.example.

### Running it
- Server: systemd *user* service `kitchen-dashboard` (symlinked into ~/.config/systemd/user). `systemctl --user restart kitchen-dashboard` after backend changes; front-end changes just need a page reload. Linger is on, so it runs with no login.
- Kiosk: ~/.config/labwc/autostart runs deploy/kiosk.sh via lwrespawn -> Chromium `--kiosk --ozone-platform=wayland --password-store=basic` at http://localhost:8000/?kiosk. Reload the wall screen with `pkill -o -x chromium` (lwrespawn restarts it). Kiosk also reloads itself nightly at 3:30.
- `?kiosk` mode: night-mode blanking, auto-return to Home, idle slideshow, built-in on-screen keyboard, modals auto-close (weather after 2 min, others 3 min).
- Display: LANDSCAPE for now. `deploy/rotate.sh portrait|landscape` (portrait = transform 90; use 270 if upside-down). Layout adapts automatically.
- MagicMirror: stopped in pm2. Fallback: `pm2 start MagicMirror`.
- Screenshots of the wall: `XDG_RUNTIME_DIR=/run/user/$(id -u) WAYLAND_DISPLAY=wayland-0 grim -s 0.5 out.png`. Headless Chromium screenshots come out blank on this Pi; to view another page, open a temporary kiosk Chromium with its own `--user-data-dir`, grim it, then kill only that one.

### Data vs code
- ALL per-household data lives in data/ (gitignored by the code repo): dashboard.db, recipes.json, recipe-photos/, slideshow/, app-icon-*.png, whiteboard.png. data/ is its own git repo pushed to the `data` branch of the same GitHub repo by deploy/backup.sh (nightly 2:30 AM, kitchen-backup.timer; commits a text dump dashboard.sql + files; thumbs excluded, rebuilt on demand). `main` = code only.
- Secrets (gitignored, chmod 600, NOT backed up anywhere): `.env` (calendar iCal URLs CAL<n>_NAME/COLOR/URL, location, ANTHROPIC_API_KEY) and `secrets/google.json` (Apps Script links + tokens). If the SD card dies: re-copy iCal links from Google Calendar settings and re-Connect each Google account.
- Never print secret URLs or keys; never ask for keys/passwords in chat (use `read -s` over SSH).

### Features
- Tabs: Home, Calendar, Lists, Meals, More.
- Home: greeting (sun/moon follows real sunrise/sunset) + date + clock, Weather (tap -> full-screen forecast: now, next 24 h, 10 days with low-high bars and rain %; deep link /#weather), Today's Schedule, To-do, Dinner Tonight, Upcoming Events.
- Calendars: configured in .env (ours: Aidan blue, Holidays green, Kaitlyn pink, Aidan Events purple). Live Google: each Google account deploys a personal Apps Script web app (More > Calendars > Connect a Google account, done on a computer: paste the script at script.google.com, Deploy > Web app, Execute as Me, Anyone, paste the /exec URL back). The calendar ID is taken from the iCal URL, so matching calendars switch to "Live" automatically (60 s cache, one call per account). Live calendars that you own get "+ Add event" on the Calendar tab. If the script fails, it falls back to iCal ("Slow link", Google delays several hours). Google OAuth app route was abandoned: Google won't publish a personal app without homepage + privacy-policy URLs. Connected: Aidan's + Kaitlyn's accounts (2026-12-25). Gotchas: Google only shows the Allow screen when a function that touches the calendar runs, so the script has setup() to Run once; each Connect popup makes a NEW token, so keep one popup open from Copy script to Finish; "You need access" (403) = deployment not set to Anyone; Google calls go over IPv4 because Rachel's ISP resets IPv6 to script.googleusercontent.com.
- Lists: to-do + grocery. Siri: POST /api/lists/{grocery|todo}/quick-add {text} (splits on commas/"and", skips duplicates, returns {message}).
- Meals: 14-day plan + recipe box (data/recipes.json, ~37 recipes from Kaitlyn's book; `check` = things for her to verify; `pairs_with` = sides) + grocery list builder (pantry staples excluded). Deep links /#recipe/<id>, /#pick/<day>, /#grocery.
- Family recipe sharing (app/sharing.py, 2026-12-25): .env RECIPE_SHARE=Kaitlyn=machouse,Rachel=rachel-kitchen,Mom=moms-kitchen (same line on all 3 Pis; "me" = entry matching hostname). Each Pi fetches the others' OWN recipes (GET /api/recipes?own=1) every 15 min over Tailscale into data/shared-recipes.json (written only on change). Recipes page: All | Kaitlyn | Rachel | Mom tabs. Shared ids "rachel~<id>", photos "@rachel/<file>" served via /shared-photos/{key}/{name} (proxied). Other houses' recipes are read-only (PUT/DELETE/checked -> 403) but work for meal plans + grocery lists. Recipe-book photos are shared the same way (GET /api/recipe-photos?own=1; the photo grid follows the tab, thumbnails labeled by house in All). POST /api/recipes/sync forces a fetch.
- Recipe photos from phones (HEIC auto-converted). Auto photo->recipe: recipe_reader.py sends photos to Claude (claude-opus-5-5, structured output). Needs ANTHROPIC_API_KEY in .env (hidden in the UI without it). Out of credit shows a clear message; the photo stays saved and "Make recipe from this" retries.
- More tab = menu, each item opens its own page (deep link /#more/<page>): Whiteboard (shared finger/phone drawing, saved to data/whiteboard.png), Slideshow (wall screen idle photos; default 10 min idle, 8 s per photo; tap to stop), App icon (phones only; crop a family photo -> dynamic manifest + apple-touch-icon), Night mode, Pantry (phones only), Calendars (status + Google connect), Phone address.
- Wi-Fi setup (app/wifi.py, 2026-12-24): on the wall screen, after ~1 min with no internet a "Connect to Wi-Fi" popup lists networks; tap one, type the password with the on-screen keyboard. Also More > Wi-Fi, deep link /?kiosk#wifi. Uses `sudo -n nmcli`, so it only appears where nmcli runs without a password (see wifi-setup.sh below). Routes answer only requests from 127.0.0.1. A saved network with the same name gets its password fixed instead of duplicated; if the new password fails, the old one is put back. "Not now" snoozes 10 min. Auto-reconnect (2026-12-30, after Mom's Pi stayed offline overnight): NetworkManager gives up after a failed attempt (e.g. router rebooting), so (1) deploy/wifi-setup.sh (run by install.sh; once per Pi) sets `connection.autoconnect-retries 0` on every saved network (retry forever; NM has NO global default for this key, it warns 'unknown key' in conf.d), turns Wi-Fi power save off (/etc/NetworkManager/conf.d/90-kitchen-wifi.conf), and adds /etc/sudoers.d/020_kitchen-nmcli (passwordless sudo for nmcli only, so the popup works even where full sudo needs a password, e.g. MACHouse); wifi.py also sets retries 0 on any network it connects. Done on Rachel's 2026-12-30, and (2) while offline and not on any Wi-Fi the wall calls POST /api/wifi/retry about once a minute (tries saved networks in range, strongest first); the password popup only appears after ~4 failed retries or when no saved network is nearby, never over night mode, and closes itself if the Pi gets back online. On-screen keyboard has a #+= symbols layer.
- Look settings (2026-12-27, Rachel's request; all default OFF so other houses are unchanged): More > Look: Colors Dark/Light (`theme`, warm cream + olive), Home screen Cards/Big calendar (`home_layout=calendar`: compact header with date | time + weather and 3 days, big month grid, picked day's schedule, small Dinner Tonight; wall drifts back to today after 2 min), Notes page in Lists (`notes_enabled`, notes table: title + free text). Slideshow page: Fill the screen (`slideshow_collage`: 2-3 tall photos side by side, wide photos cover), Show weather (`slideshow_weather`), Start slideshow now (wall only). Rachel's has all of these on.
- Training (2026-12-30, ours only; `fitness_enabled` default OFF): More > Training. Log BJJ / workout / miles per person per day (activity table, PUT /api/activity {day, person, kind bjj|workout|run, amount; 0 = remove}). Marks (drawn SVG icons in each person's color; the Pis have NO emoji font, don't use emoji in the UI) fill the month grid; Home shows "This Week" progress bars toward weekly goals (`fitness_people` JSON: name, color, bjj, workout, miles; ours Aidan 4/4/5 mi, Kaitlyn 3/3/3 mi) and a flame streak = weeks in a row with every goal met (weeks Sun-Sat, rest days never break it). Log button fills in the picked calendar day. Renaming a person in the editor moves their logged days.
- Previewing a change for another house without touching ours: `git worktree add ~/kd-preview -b <branch>`, copy that house's data/ + .env (append SHARE_HOST=<their host>, skip secrets/google.json so nothing writes to their Google), run `systemd-run --user --unit=kd-preview --working-directory=$HOME/kd-preview ~/kitchen-dashboard/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8001`, view at http://machouse:8001/?kiosk. Afterwards stop the unit and `git worktree remove --force` (deletes the copied secrets).
- On-screen keyboard: drawn by the page itself (app.js `kb*`), kiosk only, finger taps only. squeekboard does NOT work (hidden behind fullscreen Chromium in labwc); don't add Chromium IME flags.

### Network / access
- Home: http://machouse.local:8000. LAN IP changes (was .2, now .3; no DHCP reservation yet), so don't rely on IPs.
- Tailscale (MagicDNS) on the Pi; key expiry disabled. Phones use ONE home-screen app at http://machouse:8000 (works home and away). Kaitlyn's iPhone is on the tailnet.
- Remote work: from a laptop with Tailscale signed into the same account: `ssh ahmckeit@machouse`, `cd kitchen-dashboard`, `claude --continue`.
- GitHub: private repo git@github.com:Aidan-McKeithan/kitchen-dashboard.git (this Pi's ~/.ssh/id_ed25519). Push after each commit. Commit identity: Aidan / ahmckeit@machouse.local (never a personal email).

## Rachel's unit (sister-in-law; Christmas gift; setup done 2026-12-18)
- Pi 5 4GB, hostname rachel-kitchen, user rachel (passwordless sudo, SSH key-only with this Pi's key). Reach it as `rachel@rachel-kitchen` (Tailscale) or rachel-kitchen.local (same LAN).
- Repo git@github.com:Aidan-McKeithan/kitchen-dashboard-rachel.git (her Pi has its own deploy key). Commit identity there: Rachel Kitchen / rachel@rachel-kitchen.local.
- Franklinton NC weather, CXK CF15T 15.6" touchscreen (SiS USB touch), landscape. On her tailnet node, key expiry disabled; her home Wi-Fi saved; 7 calendars in her .env; nightly data backup running.
- Deploy shared code to her: `git push origin main && git push git@github.com:Aidan-McKeithan/kitchen-dashboard-rachel.git main && ssh rachel@rachel-kitchen 'cd kitchen-dashboard && git pull -q && systemctl --user restart kitchen-dashboard && pkill -o -x chromium'`.
- Phones: Rachel and her husband each use their OWN free Tailscale account + a share link for rachel-kitchen (no access to our devices). They MUST use the full name http://rachel-kitchen.<tailnet>.ts.net:8000 (shown on More > Phone address); the short name only resolves on the owner's account. Sharing gotcha: the invitee must open the share link in Safari and tap Accept (machine then shows "Shared out" in the admin console). Husband connected 2026-12-21.

## Mom's unit (Christmas gift; setup done 2026-12-24)
- Pi 5 4GB, hostname moms-kitchen, user mom (passwordless sudo via /etc/sudoers.d/010_mom-nopasswd; SSH key-only with this Pi's key). Reach it as `mom@moms-kitchen` (Tailscale, key expiry disabled) or moms-kitchen.local.
- Repo git@github.com:Aidan-McKeithan/kitchen-dashboard-mom.git (her Pi has its own deploy key with write access). Commit identity: Mom Kitchen / mom@moms-kitchen.local.
- Raleigh NC weather. Same monitor/touchscreen model as Rachel's (screen goes in the HDMI port next to power = HDMI-A-1). Set up headless with deploy/install.sh. Starts empty: only the Holidays calendar, no recipes.
- Still to do at her house: her Wi-Fi, her calendars (iCal links + optional Google connect), her own Tailscale account + share link, full name http://moms-kitchen.<tailnet>.ts.net:8000.
- Fresh-Pi gotchas learned: Imager's key-only SSH means only this Pi can log in (reach it from another computer via `ssh -t ahmckeit@machouse.local ssh -t <user>@<host>.local`); Imager may leave sudo asking for a password, so add a NOPASSWD sudoers file first.

## Deploying after the gifts
- Each household is separate now. ASK which household(s) a change is for before pushing to Rachel's or Mom's repo/Pi.

## Open items (as of 2026-12-24)
- Christmas at Mom's: her Wi-Fi, calendars, Tailscale share link + home-screen app.
- Christmas at Rachel's: connect her Google account (Apps Script, on her laptop); add husband's calendar (+ Chi O if wanted) to her .env; share link + home-screen app (full ts.net address) for Rachel; confirm it's on her Wi-Fi.
- DONE 2026-12-24: Aidan's Mac (aidans-macbook-air) on Tailscale; SSH + `claude --continue` tested over hotspot.
- Kaitlyn's Google connected 2026-12-25. Still: test Add event end to end. Rachel's Google connect still failing (403 on her deployment) - redo with setup() step from home.
- Anthropic API: one account, $5 prepaid, auto-reload OFF, one key per Pi ("machouse", "rachel-kitchen"), added with `read -s`. Then test one photo.
- Family photos for slideshow + app icon on both dashboards; re-add home-screen icons after.
- Kaitlyn may get a touchscreen for our wall (keyboard ready); portrait mount pending.
- DONE 2026-12-18: full power-off/on test (server, kiosk, Tailscale came back; MagicMirror stayed stopped).
- Lower priority: DHCP reservation; Kaitlyn to review flagged recipes; grocery suggestions from history; API usage line in More; whiteboard preview on Home; AI voice commands; optional PIN.
