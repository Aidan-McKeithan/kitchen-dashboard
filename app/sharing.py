"""Family recipe sharing between dashboards (over Tailscale).

Every household keeps (and backs up) only its OWN recipes. Each dashboard
fetches the others' recipes every 15 minutes and shows them read-only under
tabs on the Recipes page, so a recipe added at one house shows up at all of
them. Only the owning house can edit or delete a recipe.

Configured in .env, the SAME line on every dashboard:
    RECIPE_SHARE=Kaitlyn=machouse,Rachel=rachel-kitchen,Mom=moms-kitchen
(name = the tab title, host = that Pi's Tailscale name). This dashboard is the
entry whose host matches its own hostname. Without the line, nothing is shared.

Shared recipes get ids like "rachel~chicken-pot-pie" so they never clash with
our own, and photo names like "@rachel/IMG_1234.jpg" (served via /shared-photos/).
"""

import asyncio
import json
import os
import re
import socket
import time
from pathlib import Path

import httpx

FILE = Path(__file__).resolve().parent.parent / "data" / "shared-recipes.json"
EVERY = 15 * 60          # seconds between fetches
SEP = "~"

_shared: dict = {}       # key -> {"name", "fetched", "ok", "recipes": [...]}


def _config():
    """[(name, host, key)] in the configured order, and our own key (or None)."""
    out = []
    for part in os.environ.get("RECIPE_SHARE", "").split(","):
        if "=" in part:
            name, host = (s.strip() for s in part.split("=", 1))
            if name and host:
                out.append((name, host.lower(), re.sub(r"[^a-z0-9]+", "", name.lower()) or host))
    me = (os.environ.get("SHARE_HOST") or socket.gethostname()).lower()   # SHARE_HOST: preview copies pretend to be another house
    mine = next((k for _, h, k in out if h == me), None)
    return out, (mine if out else None)


def households():
    """Tab names in order, and which one is this dashboard (None = sharing off)."""
    cfg, mine = _config()
    if not mine:
        return [], None
    return [n for n, _, _ in cfg], next(n for n, _, k in cfg if k == mine)


def peers():
    cfg, mine = _config()
    return [(n, h, k) for n, h, k in cfg if k != mine] if mine else []


def load():
    global _shared
    try:
        _shared = json.loads(FILE.read_text())
    except (OSError, ValueError):
        _shared = {}


def _save():
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(_shared, ensure_ascii=False) + "\n")
    tmp.replace(FILE)


def _rewrite(key: str, name: str, r: dict) -> dict:
    """A peer's recipe as we show it: prefixed id/links/photos, owner set, check flags dropped."""
    r = dict(r)
    r["id"] = f"{key}{SEP}{r['id']}"
    r["pairs_with"] = [f"{key}{SEP}{p}" for p in r.get("pairs_with", [])]
    pics = r.get("photos") or ([r["photo"]] if r.get("photo") else [])
    r["photos"] = [f"@{key}/{p}" for p in pics]
    r["photo"] = None
    r["check"] = []
    r["owner"] = name
    r["mine"] = False
    return r


def shared_recipes() -> list[dict]:
    cfg, mine = _config()
    if not mine:
        return []
    out = []
    for name, _, key in cfg:
        if key != mine and key in _shared:
            out += [_rewrite(key, name, r) for r in _shared[key].get("recipes", [])]
    return out


def shared_photos() -> list[dict]:
    """Other houses' recipe-book photos, named "@rachel/<file>" (served via /shared-photos/)."""
    cfg, mine = _config()
    if not mine:
        return []
    out = []
    for name, _, key in cfg:
        if key != mine and key in _shared:
            out += [{"name": f"@{key}/{p['name']}", "owner": name, "mine": False} for p in _shared[key].get("photos", [])]
    return out


def get(rid: str) -> dict | None:
    if SEP not in rid:
        return None
    return next((r for r in shared_recipes() if r["id"] == rid), None)


def is_shared_id(rid: str) -> bool:
    return SEP in rid


def owner_of(rid: str) -> str:
    key = rid.split(SEP, 1)[0]
    return next((n for n, _, k in _config()[0] if k == key), "another house")


def host_for(key: str) -> str | None:
    return next((h for _, h, k in peers() if k == key), None)


async def refresh(on_change=None):
    """Fetch every peer's own recipes once. Keeps the old copy if a peer is offline."""
    changed = False
    async with httpx.AsyncClient(timeout=20) as c:
        for name, host, key in peers():
            try:
                r = await c.get(f"http://{host}:8000/api/recipes", params={"own": 1})
                r.raise_for_status()
                recs = r.json()["recipes"]
                p = await c.get(f"http://{host}:8000/api/recipe-photos", params={"own": 1})
                p.raise_for_status()
                pics = [{"name": x["name"]} for x in p.json()]
            except Exception as e:
                print(f"recipe sharing: {name} ({host}) unreachable: {e!r}", flush=True)
                continue
            old = _shared.get(key, {})
            if old.get("recipes") != recs or old.get("photos") != pics:
                _shared[key] = {"name": name, "recipes": recs, "photos": pics}
                changed = True
    for key in [k for k in _shared if k not in {k for _, _, k in peers()}]:
        del _shared[key]               # a house was removed from RECIPE_SHARE
        changed = True
    if changed:
        _save()                         # only write the SD card when something changed
        if on_change:
            on_change()


async def loop(on_change):
    await asyncio.sleep(10)
    while True:
        if peers():
            try:
                await refresh(on_change)
            except Exception as e:
                print(f"recipe sharing failed: {e!r}", flush=True)
        await asyncio.sleep(EVERY)
