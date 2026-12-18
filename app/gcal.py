"""Google Calendar API: near-live events + adding events from the dashboard.

Why: Google only refreshes the private iCal links every few hours. Through the
API, changes show up within about a minute, and we can create events.

Setup (once): a free Google Cloud project with the Calendar API enabled and a
"Desktop app" OAuth client. Its id/secret go in .env as GOOGLE_CLIENT_ID /
GOOGLE_CLIENT_SECRET. Then each person signs in once from the More tab.

How sign-in works without a public website: Google sends the browser back to
http://localhost:8000/oauth/callback. On the Pi itself that just works. On a
phone that address doesn't load, so the page asks you to copy the address of
that failed page and paste it into the dashboard, which finishes the sign-in.

Tokens are saved in secrets/google.json (chmod 600, gitignored, NOT in data/,
so they never go to GitHub). Losing it only means signing in again.

Calendars keep their .env entries: a CAL<n>_URL that is a Google iCal link has
the calendar's id in it. If a signed-in account can read that calendar, the
dashboard uses the API for it; otherwise it keeps using the iCal link.
"""
import asyncio
import base64
import datetime as dt
import hashlib
import json
import os
import secrets
import time
import urllib.parse
from pathlib import Path

import httpx

BASE = Path(__file__).resolve().parent.parent
TOKENS = BASE / "secrets" / "google.json"
REDIRECT = "http://localhost:8000/oauth/callback"
SCOPES = "openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events"
API = "https://www.googleapis.com/calendar/v3"
EVENTS_TTL = 60          # seconds an events download is reused
LIST_TTL = 1800          # how often to re-check which calendars each account can see

_pending: dict[str, tuple[str, float]] = {}   # sign-in state -> (PKCE verifier, created)
_access: dict[str, tuple[str, float]] = {}    # email -> (access token, expires at)
_cal_map: dict[str, dict] = {}                # calendar id -> {"account", "role"}
_cal_map_at = 0.0
_cache: dict[tuple, tuple[float, list]] = {}  # (cal id, start, end) -> (fetched, events)
_lock = asyncio.Lock()


def client_id() -> str:
    return os.getenv("GOOGLE_CLIENT_ID", "").strip()


def configured() -> bool:
    return bool(client_id() and os.getenv("GOOGLE_CLIENT_SECRET", "").strip())


# ---------- saved sign-ins ----------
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
    _access.pop(email, None)
    _cal_map_at = 0
    _cache.clear()


# ---------- sign-in ----------
def start_url() -> str:
    """The Google sign-in page address (with a one-time state + PKCE challenge)."""
    now = time.time()
    for k in [k for k, (_, t) in _pending.items() if now - t > 1800]:
        del _pending[k]
    state = secrets.token_urlsafe(16)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    _pending[state] = (verifier, now)
    return "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": client_id(),
        "redirect_uri": REDIRECT,
        "response_type": "code",
        "scope": SCOPES,
        "access_type": "offline",        # we need a refresh token to keep working
        "prompt": "consent select_account",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    })


def parse_pasted(text: str) -> tuple[str, str]:
    """Pull code + state out of the pasted address of the page that didn't load."""
    q = urllib.parse.parse_qs(urllib.parse.urlparse(text.strip()).query)
    if "error" in q:
        raise ValueError("Google said: " + q["error"][0].replace("_", " "))
    if "code" not in q or "state" not in q:
        raise ValueError("That doesn't look like the right address. It should contain \"code=\".")
    return q["code"][0], q["state"][0]


async def finish(code: str, state: str) -> str:
    """Trade the one-time code for tokens; returns the account's email."""
    global _cal_map_at
    if state not in _pending:
        raise ValueError("That sign-in expired. Tap Connect again.")
    verifier, _ = _pending.pop(state)
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.post("https://oauth2.googleapis.com/token", data={
            "client_id": client_id(),
            "client_secret": os.getenv("GOOGLE_CLIENT_SECRET", "").strip(),
            "code": code,
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": REDIRECT,
        })
    if r.status_code != 200:
        raise ValueError("Google didn't accept that sign-in. Tap Connect and try again.")
    tok = r.json()
    if "refresh_token" not in tok:
        raise ValueError("Google didn't give long-term access. Tap Connect and try again.")
    # The id_token came straight from Google over HTTPS, so just read the email out of it.
    payload = tok["id_token"].split(".")[1]
    email = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["email"].lower()
    d = _load()
    d["accounts"][email] = {"refresh_token": tok["refresh_token"], "added": dt.date.today().isoformat()}
    _save(d)
    _access[email] = (tok["access_token"], time.time() + tok.get("expires_in", 3600) - 60)
    _cal_map_at = 0   # re-check which calendars are reachable
    _cache.clear()
    return email


# ---------- API calls ----------
async def _token(c: httpx.AsyncClient, email: str) -> str:
    tok, exp = _access.get(email, ("", 0))
    if tok and time.time() < exp:
        return tok
    acct = _load()["accounts"].get(email)
    if not acct:
        raise RuntimeError("not signed in")
    r = await c.post("https://oauth2.googleapis.com/token", data={
        "client_id": client_id(),
        "client_secret": os.getenv("GOOGLE_CLIENT_SECRET", "").strip(),
        "refresh_token": acct["refresh_token"],
        "grant_type": "refresh_token",
    })
    if r.status_code != 200:
        raise RuntimeError("sign-in no longer valid")
    j = r.json()
    _access[email] = (j["access_token"], time.time() + j.get("expires_in", 3600) - 60)
    return j["access_token"]


async def _refresh_map(c: httpx.AsyncClient) -> None:
    """Which signed-in account can see which calendar (and can it add events)."""
    global _cal_map, _cal_map_at
    if time.time() - _cal_map_at < LIST_TTL:
        return
    rank = {"owner": 3, "writer": 2, "reader": 1}
    new: dict[str, dict] = {}
    for email in accounts():
        try:
            r = await c.get(f"{API}/users/me/calendarList", params={"maxResults": 250},
                            headers={"Authorization": f"Bearer {await _token(c, email)}"})
            r.raise_for_status()
        except Exception:
            continue
        for item in r.json().get("items", []):
            role = item.get("accessRole")
            if role not in rank:
                continue   # free/busy only: no event details
            cur = new.get(item["id"])
            if not cur or rank[role] > rank[cur["role"]]:
                new[item["id"]] = {"account": email, "role": role}
    _cal_map, _cal_map_at = new, time.time()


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
    if not configured() or not accounts():
        return
    async with _lock:
        async with httpx.AsyncClient(timeout=15) as c:
            await _refresh_map(c)


def live(cal_id: str | None) -> dict | None:
    """Account + role for a calendar we can read through the API, else None."""
    return _cal_map.get(cal_id) if cal_id and configured() else None


def _convert(item: dict, tz) -> dict | None:
    if item.get("status") == "cancelled":
        return None
    s, e = item.get("start", {}), item.get("end", {})
    if "date" in s:   # all-day
        start = dt.datetime.combine(dt.date.fromisoformat(s["date"]), dt.time(), tz)
        end = dt.datetime.combine(dt.date.fromisoformat(e.get("date", s["date"])), dt.time(), tz)
        all_day = True
    elif "dateTime" in s:
        start = dt.datetime.fromisoformat(s["dateTime"]).astimezone(tz)
        end = dt.datetime.fromisoformat(e.get("dateTime", s["dateTime"])).astimezone(tz)
        all_day = False
    else:
        return None
    return {"title": item.get("summary") or "(no title)", "location": item.get("location") or None,
            "start": start.isoformat(), "end": end.isoformat(), "all_day": all_day}


async def events(cal_id: str, start: dt.datetime, end: dt.datetime, tz) -> list[dict]:
    """Events from the API (cached ~1 minute). Raises if Google can't be reached."""
    key = (cal_id, start.isoformat(), end.isoformat())
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < EVENTS_TTL:
        return hit[1]
    info = _cal_map[cal_id]
    out, page = [], None
    async with httpx.AsyncClient(timeout=15) as c:
        headers = {"Authorization": f"Bearer {await _token(c, info['account'])}"}
        while True:
            params = {"timeMin": start.isoformat(), "timeMax": end.isoformat(), "singleEvents": "true",
                      "orderBy": "startTime", "maxResults": 2500}
            if page:
                params["pageToken"] = page
            r = await c.get(f"{API}/calendars/{urllib.parse.quote(cal_id)}/events", params=params, headers=headers)
            r.raise_for_status()
            j = r.json()
            out += [ev for ev in (_convert(i, tz) for i in j.get("items", [])) if ev]
            page = j.get("nextPageToken")
            if not page:
                break
    if len(_cache) > 200:
        _cache.clear()
    _cache[key] = (time.time(), out)
    return out


async def add_event(cal_id: str, title: str, date: dt.date, all_day: bool,
                    start: dt.time | None, end: dt.time | None, tzname: str) -> None:
    info = _cal_map.get(cal_id)
    if not info or info["role"] not in ("owner", "writer"):
        raise ValueError("can't add events to that calendar")
    if all_day:
        body = {"summary": title, "start": {"date": date.isoformat()},
                "end": {"date": (date + dt.timedelta(days=1)).isoformat()}}
    else:
        s = dt.datetime.combine(date, start)
        e = dt.datetime.combine(date, end)
        if e <= s:
            e += dt.timedelta(days=1)   # e.g. 11 PM - 1 AM
        body = {"summary": title,
                "start": {"dateTime": s.isoformat(), "timeZone": tzname},
                "end": {"dateTime": e.isoformat(), "timeZone": tzname}}
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.post(f"{API}/calendars/{urllib.parse.quote(cal_id)}/events", json=body,
                         headers={"Authorization": f"Bearer {await _token(c, info['account'])}"})
    if r.status_code >= 400:
        raise ValueError("Google wouldn't add it. Try again in a minute.")
    for k in [k for k in _cache if k[0] == cal_id]:
        del _cache[k]   # so it shows up right away
