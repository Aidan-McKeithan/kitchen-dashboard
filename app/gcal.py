"""Google Calendar through a personal Apps Script: near-live events + adding events.

Why: Google only refreshes the private iCal links every few hours. A tiny
script in each person's own Google account (script.google.com, free) can read
their calendars live and add events. Because it's their own script running as
them, there's no OAuth app to publish or verify, and access doesn't expire.

Connecting (More > Calendars on a computer): the dashboard shows the script
with a random secret token baked in; the person pastes it into a new Apps
Script project, deploys it as a web app ("Execute as: me", "Anyone"), and
pastes the web-app link back. The link + token are saved in
secrets/google.json (chmod 600, gitignored, NOT in data/, never on GitHub).

Calendars keep their .env entries: a CAL<n>_URL that is a Google iCal link
contains the calendar's id. If a connected account's script can see that
calendar, the dashboard reads it live; otherwise it keeps the iCal link.
"""
import asyncio
import datetime as dt
import json
import secrets
import time
import urllib.parse
from pathlib import Path

import httpx

BASE = Path(__file__).resolve().parent.parent
TOKENS = BASE / "secrets" / "google.json"
EVENTS_TTL = 60          # seconds an events download is reused
LIST_TTL = 1800          # how often to re-check which calendars each account can see
SCRIPT_VERSION = 2

# What people paste into script.google.com. TOKEN is filled in per connection.
SCRIPT = r"""// Kitchen Dashboard calendar helper (v%(version)d). Lets your kitchen dashboard read
// your Google calendars right away and add events. Runs only as you, in your account.
const TOKEN = "%(token)s";

// Run this once (pick "setup" next to the Run button, click Run) so Google asks
// you to allow calendar access. The log should then say "... calendars OK".
function setup() { Logger.log(CalendarApp.getAllCalendars().length + " calendars OK"); }

function doGet(e) { return handle_(e.parameter); }
function doPost(e) { return handle_(JSON.parse(e.postData.contents)); }

function handle_(p) {
  if (p.token !== TOKEN) return out_({ error: "bad token" });
  try {
    if (p.action === "calendars") {
      return out_({
        email: Session.getEffectiveUser().getEmail(),
        calendars: CalendarApp.getAllCalendars().map(function (c) {
          return { id: c.getId(), name: c.getName(), owned: c.isOwnedByMe() };
        }),
      });
    }
    if (p.action === "events") {
      var start = new Date(p.start), end = new Date(p.end), result = {};
      String(p.ids).split(",").forEach(function (id) {
        var cal = CalendarApp.getCalendarById(id);
        if (!cal) return;
        result[id] = cal.getEvents(start, end).map(function (ev) {
          var allDay = ev.isAllDayEvent();
          return {
            title: ev.getTitle(), location: ev.getLocation(), all_day: allDay,
            start: allDay ? ymd_(ev.getAllDayStartDate()) : ev.getStartTime().toISOString(),
            end: allDay ? ymd_(ev.getAllDayEndDate()) : ev.getEndTime().toISOString(),
          };
        });
      });
      return out_({ events: result });
    }
    if (p.action === "add") {
      var cal = CalendarApp.getCalendarById(p.id);
      if (!cal) return out_({ error: "calendar not found" });
      if (p.all_day) {
        var d = p.date.split("-");
        cal.createAllDayEvent(p.title, new Date(+d[0], +d[1] - 1, +d[2]));
      } else {
        cal.createEvent(p.title, new Date(p.start), new Date(p.end));
      }
      return out_({ ok: true });
    }
    return out_({ error: "unknown action" });
  } catch (err) {
    return out_({ error: String(err) });
  }
}

function ymd_(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), "yyyy-MM-dd");
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
"""

_cal_map: dict[str, dict] = {}                # calendar id -> {"account", "writable"}
_cal_map_at = 0.0
_cache: dict[tuple, tuple[float, dict]] = {}  # (account, start, end) -> (fetched, {cal id: events})
_locks: dict[tuple, asyncio.Lock] = {}


def configured() -> bool:
    return True   # nothing to set up on the Pi; each person connects their own script


# ---------- saved connections ----------
def _load() -> dict:
    try:
        return json.loads(TOKENS.read_text())
    except Exception:
        return {"accounts": {}}


def _save(d: dict) -> None:
    TOKENS.parent.mkdir(mode=0o700, exist_ok=True)
    tmp = TOKENS.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, indent=1))
    tmp.chmod(0o600)
    tmp.replace(TOKENS)


def accounts() -> list[str]:
    return sorted(_load()["accounts"])


def disconnect(email: str) -> None:
    global _cal_map_at
    d = _load()
    d["accounts"].pop(email, None)
    _save(d)
    _cal_map_at = 0
    _cache.clear()


def new_script() -> dict:
    """The script to paste, with a fresh secret token."""
    token = secrets.token_urlsafe(24)
    return {"token": token, "code": SCRIPT % {"token": token, "version": SCRIPT_VERSION}}


def _client(timeout: float) -> httpx.AsyncClient:
    # IPv4 only: some home internet (Rachel's) resets IPv6 connections to
    # script.googleusercontent.com, where Apps Script sends its answers.
    return httpx.AsyncClient(timeout=timeout, transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0"))


async def _call(c: httpx.AsyncClient, acct: dict, **params) -> dict:
    # Apps Script answers through a redirect to googleusercontent.com.
    r = await c.post(acct["url"], json={"token": acct["token"], **params}, follow_redirects=True)
    r.raise_for_status()
    try:
        j = r.json()
    except ValueError:
        raise RuntimeError("the script didn't answer (is it deployed for \"Anyone\"?)")
    if "error" in j:
        raise RuntimeError(j["error"] or f"the script hit an error with no message: {r.text[:300]}")
    return j


async def connect(url: str, token: str) -> str:
    """Check the pasted web-app link works, then save it. Returns the account email."""
    global _cal_map_at
    url = url.strip()
    p = urllib.parse.urlparse(url)
    if p.scheme != "https" or p.hostname != "script.google.com" or not p.path.endswith("/exec"):
        raise ValueError("That isn't a web app link. It should start with https://script.google.com/ and end with /exec.")
    acct = {"url": url, "token": token}
    try:
        async with _client(90) as c:   # a script's first run can be slow
            j = await _call(c, acct, action="calendars")
    except httpx.TimeoutException:
        raise ValueError("Google took too long to answer (its first run can be slow). Click Finish again.")
    except Exception as e:
        why = str(e) or f"{type(e).__name__} {e!r}"
        print(f"gcal connect failed: {why}", flush=True)   # shows in journalctl
        raise ValueError(f"Couldn't reach the script: {why}. Check it's deployed with access \"Anyone\".")
    email = (j.get("email") or "google account").lower()
    d = _load()
    d["accounts"][email] = {**acct, "added": dt.date.today().isoformat()}
    _save(d)
    _cal_map_at = 0
    _cache.clear()
    return email


# ---------- which calendars each account can see ----------
def calendar_id(url: str) -> str | None:
    """The calendar id inside a Google iCal link, e.g. .../ical/<id>/private-.../basic.ics"""
    p = urllib.parse.urlparse(url)
    if p.hostname != "calendar.google.com":
        return None
    parts = p.path.split("/")
    try:
        return urllib.parse.unquote(parts[parts.index("ical") + 1]).lower()
    except (ValueError, IndexError):
        return None


async def prepare() -> None:
    global _cal_map, _cal_map_at
    accts = _load()["accounts"]
    if not accts or time.time() - _cal_map_at < LIST_TTL:
        return
    _cal_map_at = time.time()   # set first so concurrent requests don't all re-check
    new: dict[str, dict] = {}
    async with _client(60) as c:
        for email, acct in accts.items():
            try:
                j = await _call(c, acct, action="calendars")
            except Exception:
                continue
            for cal in j.get("calendars", []):
                cid = cal["id"].lower()
                # Holiday/birthday calendars are read-only; anything else we try (Google says no if not allowed).
                ro = cid.endswith("@group.v.calendar.google.com")
                if cid not in new or (cal.get("owned") and not new[cid]["owned"]):
                    new[cid] = {"account": email, "real_id": cal["id"], "owned": bool(cal.get("owned")), "writable": not ro}
    _cal_map = new
    if not new:
        _cal_map_at = time.time() - LIST_TTL + 120   # nothing reachable: try again in 2 minutes


def live(cal_id: str | None) -> dict | None:
    return _cal_map.get(cal_id) if cal_id else None


# ---------- events ----------
def _convert(e: dict, tz) -> dict:
    if e["all_day"]:
        start = dt.datetime.combine(dt.date.fromisoformat(e["start"]), dt.time(), tz)
        end = dt.datetime.combine(dt.date.fromisoformat(e["end"]), dt.time(), tz)
    else:
        start = dt.datetime.fromisoformat(e["start"].replace("Z", "+00:00")).astimezone(tz)
        end = dt.datetime.fromisoformat(e["end"].replace("Z", "+00:00")).astimezone(tz)
    return {"title": e.get("title") or "(no title)", "location": e.get("location") or None,
            "start": start.isoformat(), "end": end.isoformat(), "all_day": e["all_day"]}


async def events(cal_id: str, start: dt.datetime, end: dt.datetime, tz) -> list[dict]:
    """Events for one calendar. All of an account's calendars come in one call (cached ~1 min)."""
    info = _cal_map[cal_id]
    email = info["account"]
    key = (email, start.isoformat(), end.isoformat())
    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:   # the dashboard asks for every calendar at once; fetch once per account
        hit = _cache.get(key)
        if not hit or time.time() - hit[0] >= EVENTS_TTL:
            ids = [v["real_id"] for v in _cal_map.values() if v["account"] == email]
            acct = _load()["accounts"][email]
            async with _client(30) as c:
                j = await _call(c, acct, action="events", ids=",".join(ids),
                                start=start.isoformat(), end=end.isoformat())
            got = {k.lower(): [_convert(e, tz) for e in v] for k, v in j.get("events", {}).items()}
            if len(_cache) > 100:
                _cache.clear()
                _locks.clear()
            hit = _cache[key] = (time.time(), got)
    return hit[1].get(cal_id, [])


async def add_event(cal_id: str, title: str, date: dt.date, all_day: bool,
                    start: dt.time | None, end: dt.time | None, tz) -> None:
    info = _cal_map.get(cal_id)
    if not info or not info["writable"]:
        raise ValueError("can't add events to that calendar")
    params = {"action": "add", "id": info["real_id"], "title": title}
    if all_day:
        params.update(all_day=True, date=date.isoformat())
    else:
        s = dt.datetime.combine(date, start, tz)
        e = dt.datetime.combine(date, end, tz)
        if e <= s:
            e += dt.timedelta(days=1)   # e.g. 11 PM - 1 AM
        params.update(all_day=False, start=s.isoformat(), end=e.isoformat())
    try:
        async with _client(30) as c:
            await _call(c, _load()["accounts"][info["account"]], **params)
    except Exception as e:
        raise ValueError(f"Google wouldn't add it ({e}).")
    for k in [k for k in _cache if k[0] == info["account"]]:
        del _cache[k]   # so it shows up right away
