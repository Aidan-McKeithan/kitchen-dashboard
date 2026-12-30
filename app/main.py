"""Kitchen Dashboard web server.

Run:  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
Serves the page in ../static and a small JSON API under /api.
"""
import datetime as dt
import json
import re
import socket
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent.parent
load_dotenv(BASE / ".env")  # must happen before calendars reads env vars

from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import BaseModel, Field, field_validator  # noqa: E402

from fastapi import File, UploadFile  # noqa: E402

from . import calendars, db, gallery, gcal, photos, recipe_reader, recipes, sharing, weather, wifi  # noqa: E402
import asyncio  # noqa: E402
import httpx  # noqa: E402
from fastapi.responses import Response  # noqa: E402


@asynccontextmanager
async def lifespan(_app):
    db.init()
    recipes.load()
    sharing.load()

    def changed():
        db.rev += 1
    task = asyncio.create_task(sharing.loop(changed))
    yield
    task.cancel()


app = FastAPI(title="Kitchen Dashboard", lifespan=lifespan)


@app.middleware("http")
async def no_cache(request: Request, call_next):
    # Make browsers always re-check files, so code updates show up on reload.
    resp = await call_next(request)
    resp.headers.setdefault("Cache-Control", "no-cache")   # unless a route chose its own
    return resp


# ---------- page ----------
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(BASE / "static" / "index.html")


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    # Built on the fly so it points at this household's icon (family photo, if set).
    m = json.loads((BASE / "static" / "manifest.webmanifest").read_text())
    v = gallery.icon_version()
    m["icons"] = [
        {"src": f"/app-icon-180.png?v={v}", "sizes": "180x180", "type": "image/png"},
        {"src": f"/app-icon-512.png?v={v}", "sizes": "512x512", "type": "image/png"},
    ]
    return JSONResponse(m, media_type="application/manifest+json")


@app.get("/app-icon-{size}.png", include_in_schema=False)
def app_icon(size: int):
    if size not in (180, 512):
        raise HTTPException(404)
    return FileResponse(gallery.icon_path(size), media_type="image/png")


# ---------- change polling ----------
@app.get("/api/rev")
def get_rev():
    return {"rev": db.rev}


# ---------- lists (to-do, groceries, ...) ----------
LIST_NAME = re.compile(r"^[a-z0-9-]{1,30}$")


def _check_list(name: str) -> None:
    if not LIST_NAME.match(name):
        raise HTTPException(400, "bad list name")


class ItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=200)


class ItemPatch(BaseModel):
    done: bool | None = None
    text: str | None = Field(default=None, min_length=1, max_length=200)


@app.get("/api/lists/{name}")
def list_items(name: str):
    _check_list(name)
    return db.query("SELECT * FROM items WHERE list = ? ORDER BY done, id", (name,))


@app.post("/api/lists/{name}")
def add_item(name: str, item: ItemIn):
    _check_list(name)
    cur = db.write("INSERT INTO items(list, text) VALUES (?, ?)", (name, item.text.strip()))
    return {"id": cur.lastrowid}


class QuickAddIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


# Split spoken/typed text like "milk, eggs and bread" into separate items.
# (Trade-off: "mac and cheese" becomes two items; easy to fix on the list.)
_SPLIT = re.compile(r"\s*(?:,|;|\n|\band\b)\s*", re.I)
LIST_LABELS = {"grocery": "groceries", "todo": "your to-do list"}


@app.post("/api/lists/{name}/quick-add")
def quick_add(name: str, body: QuickAddIn):
    """For Siri Shortcuts: add several items from one sentence, reply with a sentence Siri can speak."""
    _check_list(name)
    existing = {r["text"].lower() for r in db.query("SELECT text FROM items WHERE list = ? AND done = 0", (name,))}
    added, skipped = [], []
    for part in _SPLIT.split(body.text)[:20]:
        item = part.strip(" .!?").strip()
        if not item:
            continue
        item = item[0].upper() + item[1:]
        if item.lower() in existing:
            skipped.append(item.lower())
            continue
        db.write("INSERT INTO items(list, text) VALUES (?, ?)", (name, item[:200]))
        existing.add(item.lower())
        added.append(item.lower())

    def join(xs):
        return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]

    label = LIST_LABELS.get(name, f"the {name} list")
    msg = []
    if added:
        msg.append(f"Added {join(added)} to {label}.")
    if skipped:
        msg.append(f"{join(skipped).capitalize()} {'was' if len(skipped) == 1 else 'were'} already on it.")
    return {"added": added, "skipped": skipped, "message": " ".join(msg) or "I didn't catch anything to add."}


@app.patch("/api/items/{item_id}")
def update_item(item_id: int, patch: ItemPatch):
    if patch.done is not None:
        db.write(
            "UPDATE items SET done = ?, done_at = CASE WHEN ? THEN datetime('now','localtime') END WHERE id = ?",
            (int(patch.done), int(patch.done), item_id),
        )
    if patch.text is not None:
        db.write("UPDATE items SET text = ? WHERE id = ?", (patch.text.strip(), item_id))
    return {"ok": True}


@app.delete("/api/items/{item_id}")
def delete_item(item_id: int):
    db.write("DELETE FROM items WHERE id = ?", (item_id,))
    return {"ok": True}


@app.post("/api/lists/{name}/clear-done")
def clear_done(name: str):
    _check_list(name)
    db.write("DELETE FROM items WHERE list = ? AND done = 1", (name,))
    return {"ok": True}


# ---------- meals ----------
class MealIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    prep_min: int | None = Field(default=None, ge=0, le=1440)
    cook_min: int | None = Field(default=None, ge=0, le=1440)
    url: str | None = Field(default=None, max_length=500)
    recipe: str | None = Field(default=None, max_length=5000)
    recipe_id: str | None = Field(default=None, max_length=80)   # from the recipe box
    sides: list[str] = Field(default_factory=list, max_length=10)  # recipe ids served alongside

    @field_validator("url")
    @classmethod
    def http_only(cls, v):
        # Only allow real web links (blocks "javascript:" tricks).
        if v and not re.match(r"^https?://", v.strip(), re.I):
            raise ValueError("recipe link must start with http:// or https://")
        return v.strip() if v else None


def _check_day(day: str) -> None:
    try:
        dt.date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "day must be YYYY-MM-DD")


@app.get("/api/meals")
def get_meals(start: str | None = None, days: int = 7):
    first = dt.date.fromisoformat(start) if start else dt.date.today()
    last = first + dt.timedelta(days=max(1, min(days, 62)) - 1)
    rows = db.query("SELECT * FROM meals WHERE day BETWEEN ? AND ?", (first.isoformat(), last.isoformat()))
    for r in rows:
        r["sides"] = json.loads(r["sides"] or "[]")
    return {r["day"]: r for r in rows}


@app.put("/api/meals/{day}")
def set_meal(day: str, meal: MealIn):
    _check_day(day)
    for rid in [meal.recipe_id, *meal.sides]:
        if rid and not recipes.get(rid):
            raise HTTPException(400, f"unknown recipe {rid}")
    db.write(
        "INSERT OR REPLACE INTO meals(day, name, prep_min, cook_min, url, recipe, recipe_id, sides) VALUES (?,?,?,?,?,?,?,?)",
        (day, meal.name.strip(), meal.prep_min, meal.cook_min, meal.url, meal.recipe,
         meal.recipe_id, json.dumps(meal.sides)),
    )
    return {"ok": True}


@app.delete("/api/meals/{day}")
def clear_meal(day: str):
    _check_day(day)
    db.write("DELETE FROM meals WHERE day = ?", (day,))
    return {"ok": True}


# ---------- recipe box ----------
class RecipeIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    section: str = Field(default="Dinner", max_length=30)
    page: int | None = Field(default=None, ge=0, le=9999)
    serves: str | None = Field(default=None, max_length=20)
    prep_min: int | None = Field(default=None, ge=0, le=2880)
    cook_min: int | None = Field(default=None, ge=0, le=2880)
    ingredients_text: str = Field(default="", max_length=5000)   # one ingredient per line
    steps_text: str = Field(default="", max_length=10000)        # one step per line
    notes: str = Field(default="", max_length=2000)


def _recipe_fields(body: RecipeIn) -> dict:
    steps = [re.sub(r"^\s*\d+[.)]\s*", "", line).strip() for line in body.steps_text.splitlines()]
    return {
        "title": body.title.strip(),
        "section": body.section.strip() or "Dinner",
        "page": body.page,
        "serves": (body.serves or "").strip() or None,
        "prep_min": body.prep_min,
        "cook_min": body.cook_min,
        "ingredients": [i for i in map(recipes.parse_line, body.ingredients_text.splitlines()) if i],
        "steps": [st for st in steps if st],
        "notes": body.notes.strip(),
    }


@app.get("/api/recipes")
def list_recipes(own: bool = False):
    data = recipes.all_data()
    if own:   # what other dashboards fetch: just this house's recipes
        return {"recipes": data["recipes"]}
    names, me = sharing.households()
    mine = [{**r, "owner": me, "mine": True} for r in data["recipes"]]
    return {"sections": recipes.SECTIONS, "pantry": data["pantry"], "recipes": mine + sharing.shared_recipes(),
            "households": names, "me": me}


def _only_mine(rid: str):
    if sharing.is_shared_id(rid):
        raise HTTPException(403, f"This is {sharing.owner_of(rid)}'s recipe. Only their dashboard can change it.")


@app.post("/api/recipes/sync")
async def sync_recipes():
    """Fetch the other houses' recipes now instead of waiting for the 15-minute check."""
    await sharing.refresh(lambda: None)
    db.rev += 1
    return {"ok": True}


@app.get("/shared-photos/{key}/{name}", include_in_schema=False)
async def shared_photo(key: str, name: str, thumb: bool = False):
    """Another house's recipe photo, fetched from their dashboard."""
    host = sharing.host_for(key)
    if not host or "/" in name or ".." in name:
        raise HTTPException(404)
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get(f"http://{host}:8000/recipe-photos/{name}", params={"thumb": 1} if thumb else None)
    except httpx.HTTPError:
        raise HTTPException(504, "That house's dashboard is offline")
    if r.status_code != 200:
        raise HTTPException(404)
    return Response(r.content, media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})


@app.post("/api/recipes")
def create_recipe(body: RecipeIn):
    r = recipes.upsert(None, _recipe_fields(body))
    db.rev += 1
    return r


@app.put("/api/recipes/{rid}")
def update_recipe(rid: str, body: RecipeIn):
    _only_mine(rid)
    if not recipes.get(rid):
        raise HTTPException(404)
    r = recipes.upsert(rid, {**_recipe_fields(body), "check": []})  # saving = reviewed
    db.rev += 1
    return r


@app.delete("/api/recipes/{rid}")
def delete_recipe(rid: str):
    _only_mine(rid)
    recipes.delete(rid)
    db.rev += 1
    return {"ok": True}


@app.post("/api/recipes/{rid}/checked")
def recipe_checked(rid: str):
    _only_mine(rid)
    recipes.clear_check(rid)
    db.rev += 1
    return {"ok": True}


class PantryIn(BaseModel):
    items: list[str] = Field(max_length=300)


@app.put("/api/pantry")
def put_pantry(body: PantryIn):
    recipes.set_pantry([i[:60] for i in body.items])
    db.rev += 1
    return {"pantry": recipes.all_data()["pantry"]}


@app.get("/api/groceries/preview")
def grocery_preview(start: str | None = None, days: int = 7):
    first = dt.date.fromisoformat(start) if start else dt.date.today()
    last = first + dt.timedelta(days=max(1, min(days, 31)) - 1)
    meals = db.query("SELECT * FROM meals WHERE day BETWEEN ? AND ?", (first.isoformat(), last.isoformat()))
    on_list = {r["text"].lower() for r in db.query("SELECT text FROM items WHERE list = 'grocery' AND done = 0")}
    planned = sum(1 for m in meals if m["recipe_id"])
    return {"planned": planned, "items": recipes.grocery_preview(meals, on_list)}


class BulkIn(BaseModel):
    items: list[str] = Field(max_length=200)


@app.post("/api/lists/{name}/bulk")
def bulk_add(name: str, body: BulkIn):
    _check_list(name)
    existing = {r["text"].lower() for r in db.query("SELECT text FROM items WHERE list = ? AND done = 0", (name,))}
    added = 0
    for text in body.items:
        t = text.strip()[:200]
        if t and t.lower() not in existing:
            db.write("INSERT INTO items(list, text) VALUES (?, ?)", (name, t))
            existing.add(t.lower())
            added += 1
    return {"added": added}


# ---------- recipe photos ----------
@app.post("/api/recipe-photos")
def upload_recipe_photo(file: UploadFile = File(...)):
    """One photo per request (the page uploads them one at a time to show progress)."""
    try:
        name = photos.save(file.file.read(photos.MAX_BYTES + 1))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.rev += 1  # let other screens know the photo list changed
    return {"name": name}


@app.get("/api/recipe-photos")
def list_recipe_photos(own: bool = False):
    if own:   # what other dashboards fetch
        return photos.list_photos()
    _, me = sharing.households()
    return [{**p, "owner": me, "mine": True} for p in photos.list_photos()] + sharing.shared_photos()


@app.get("/recipe-photos/{name}", include_in_schema=False)
def get_recipe_photo(name: str, thumb: bool = False):
    try:
        p = photos.path_for(name, thumb)
        if thumb:
            photos.ensure_thumb(name)
    except ValueError:
        raise HTTPException(404)
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p, media_type="image/jpeg")


@app.delete("/api/recipe-photos/{name}")
def delete_recipe_photo(name: str):
    try:
        photos.delete(name)
    except ValueError:
        raise HTTPException(404)
    db.rev += 1
    return {"ok": True}


# ---------- slideshow photos & app icon ----------
@app.post("/api/slides")
def upload_slide(file: UploadFile = File(...)):
    try:
        name = gallery.save_slide(file.file.read(gallery.MAX_BYTES + 1))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.rev += 1
    return {"name": name}


@app.get("/api/slides")
def list_slides():
    return {"slides": gallery.list_slides(), "icon": gallery.has_icon(), "icon_v": gallery.icon_version()}


@app.get("/slides/{name}", include_in_schema=False)
def get_slide(name: str, thumb: bool = False):
    try:
        p = gallery.slide_path(name, thumb)
    except ValueError:
        raise HTTPException(404)
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p, media_type="image/jpeg")


@app.delete("/api/slides/{name}")
def delete_slide(name: str):
    try:
        gallery.delete_slide(name)
    except ValueError:
        raise HTTPException(404)
    db.rev += 1
    return {"ok": True}


@app.post("/api/app-icon")
def upload_icon(file: UploadFile = File(...)):
    try:
        gallery.save_icon(file.file.read(gallery.MAX_BYTES + 1))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.rev += 1
    return {"ok": True}


@app.delete("/api/app-icon")
def delete_icon():
    gallery.delete_icon()
    db.rev += 1
    return {"ok": True}


# ---------- whiteboard ----------
@app.get("/api/whiteboard")
def whiteboard_info():
    return {"v": gallery.whiteboard_version()}


@app.get("/whiteboard.png", include_in_schema=False)
def whiteboard_png():
    if not gallery.WHITEBOARD.exists():
        raise HTTPException(404)
    return FileResponse(gallery.WHITEBOARD, media_type="image/png")


@app.put("/api/whiteboard")
def save_whiteboard(file: UploadFile = File(...)):
    try:
        v = gallery.save_whiteboard(file.file.read(5 * 1024 * 1024 + 1))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.rev += 1
    return {"v": v}


@app.delete("/api/whiteboard")
def clear_whiteboard():
    gallery.clear_whiteboard()
    db.rev += 1
    return {"v": 0}


# ---------- reading photos into recipes (Claude) ----------
@app.get("/api/recipe-reads")
def list_recipe_reads():
    return {"enabled": recipe_reader.enabled(), "jobs": recipe_reader.jobs()}


@app.post("/api/recipe-reads")
def start_recipe_read(body: recipe_reader.ReadIn):
    if not recipe_reader.enabled():
        raise HTTPException(400, "photo reading isn't set up (no API key)")
    try:
        return recipe_reader.start(body.photos)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---------- notes (free text, e.g. Christmas lists) ----------
class NoteIn(BaseModel):
    title: str = Field("", max_length=200)
    body: str = Field("", max_length=20000)


@app.get("/api/notes")
def get_notes():
    return db.query("SELECT id, title, body, updated_at FROM notes ORDER BY updated_at DESC, id DESC")


@app.post("/api/notes")
def add_note(n: NoteIn):
    cur = db.write("INSERT INTO notes(title, body) VALUES (?, ?)", (n.title.strip(), n.body.rstrip()))
    return {"id": cur.lastrowid}


@app.put("/api/notes/{nid}")
def edit_note(nid: int, n: NoteIn):
    cur = db.write("UPDATE notes SET title = ?, body = ?, updated_at = datetime('now','localtime') WHERE id = ?",
                   (n.title.strip(), n.body.rstrip(), nid))
    if not cur.rowcount:
        raise HTTPException(404, "note not found")
    return {"ok": True}


@app.delete("/api/notes/{nid}")
def delete_note(nid: int):
    db.write("DELETE FROM notes WHERE id = ?", (nid,))
    return {"ok": True}


# ---------- training (BJJ / workout days, miles) ----------
class ActivityIn(BaseModel):
    day: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    person: str = Field(min_length=1, max_length=20)
    kind: str = Field(pattern=r"^(bjj|workout|run)$")
    amount: float = Field(ge=0, le=100)     # 0 = remove; miles for run, 1 otherwise


@app.get("/api/activity")
def get_activity():
    return db.query("SELECT day, person, kind, amount FROM activity "
                    "WHERE day >= date('now','localtime','-400 days') ORDER BY day")


@app.put("/api/activity")
def put_activity(a: ActivityIn):
    people = [p["name"] for p in json.loads(get_settings().get("fitness_people") or "[]")]
    if a.person not in people:
        raise HTTPException(400, "unknown person")
    if a.amount <= 0:
        db.write("DELETE FROM activity WHERE day = ? AND person = ? AND kind = ?", (a.day, a.person, a.kind))
    else:
        amt = round(a.amount, 2) if a.kind == "run" else 1
        db.write("INSERT OR REPLACE INTO activity(day, person, kind, amount) VALUES (?, ?, ?, ?)",
                 (a.day, a.person, a.kind, amt))
    return {"ok": True}


def _check_people(v: str) -> None:
    try:
        people = json.loads(v)
        assert isinstance(people, list) and len(people) <= 6
        names = set()
        for p in people:
            assert isinstance(p, dict) and set(p) <= {"name", "color", "bjj", "workout", "miles"}
            assert isinstance(p.get("name"), str) and 1 <= len(p["name"].strip()) <= 20 and p["name"] not in names
            names.add(p["name"])
            assert re.fullmatch(r"#[0-9a-fA-F]{6}", p.get("color", ""))
            assert all(isinstance(p.get(k, 0), int) and 0 <= p.get(k, 0) <= 14 for k in ("bjj", "workout"))
            assert isinstance(p.get("miles", 0), (int, float)) and 0 <= p.get("miles", 0) <= 200
    except Exception:
        raise HTTPException(400, "fitness_people must be a list of {name, color #rrggbb, bjj, workout, miles}")


# ---------- settings ----------
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


@app.get("/api/settings")
def get_settings():
    return {r["key"]: r["value"] for r in db.query("SELECT key, value FROM settings")}


@app.put("/api/settings")
def put_settings(values: dict[str, str]):
    for k, v in values.items():
        if k not in db.DEFAULT_SETTINGS:
            raise HTTPException(400, f"unknown setting {k}")
        if k in ("night_start", "night_end") and not TIME_RE.match(v):
            raise HTTPException(400, f"{k} must be HH:MM")
        if k == "theme" and v not in ("dark", "light"):
            raise HTTPException(400, "theme must be dark or light")
        if k == "home_layout" and v not in ("classic", "calendar"):
            raise HTTPException(400, "home_layout must be classic or calendar")
        if k in ("night_enabled", "slideshow_enabled", "slideshow_collage", "slideshow_weather", "notes_enabled", "fitness_enabled") and v not in ("0", "1"):
            raise HTTPException(400, f"{k} must be 0 or 1")
        if k in ("slideshow_idle_min", "slideshow_secs") and not (v.isdigit() and 1 <= int(v) <= 240):
            raise HTTPException(400, f"{k} must be a number from 1 to 240")
        if k == "fitness_people":
            _check_people(v)
            # Same people, one renamed in the editor: move their logged days to the new name.
            before = json.loads(get_settings().get("fitness_people") or "[]")
            after = json.loads(v)
            if len(before) == len(after):
                for a, b in zip(before, after):
                    if a["name"] != b["name"] and b["name"] not in {x["name"] for x in before}:
                        db.write("UPDATE activity SET person = ? WHERE person = ?", (b["name"], a["name"]))
        db.write("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (k, v))
    return get_settings()


# ---------- weather & calendars ----------
@app.get("/api/weather")
async def get_weather():
    try:
        return await weather.get()
    except RuntimeError as e:
        raise HTTPException(503, str(e))


@app.get("/api/events")
async def get_events(days: int = 30, start: str | None = None):
    """Events from `start` (YYYY-MM-DD, default today) for `days` days."""
    first = None
    if start:
        try:
            first = dt.date.fromisoformat(start)
        except ValueError:
            raise HTTPException(400, "start must be YYYY-MM-DD")
    return await calendars.get_events(max(1, min(days, 90)), first)


_ts_name = None


def _tailscale_name():
    """Full Tailscale name (e.g. name.tailXXXX.ts.net). People this Pi is
    *shared* with must use it; the short name only works on the owner's devices."""
    global _ts_name
    if _ts_name is None:
        try:
            out = subprocess.run(["tailscale", "status", "--self", "--json"],
                                 capture_output=True, text=True, timeout=5).stdout
            _ts_name = json.loads(out)["Self"]["DNSName"].rstrip(".")
        except Exception:
            return ""   # not cached, so it's retried next time
    return _ts_name


@app.get("/api/info")
def get_info():
    """This Pi's network names, for the "open on your phone" help in More."""
    return {"hostname": socket.gethostname().lower(), "tsname": _tailscale_name()}


@app.get("/api/calendars")
async def get_calendars():
    await gcal.prepare()
    return calendars.status()


class EventIn(BaseModel):
    cal: int                                   # dashboard calendar number (CAL<n>)
    title: str = Field(min_length=1, max_length=200)
    date: dt.date
    all_day: bool = False
    start: dt.time | None = None
    end: dt.time | None = None


@app.post("/api/events")
async def add_event(body: EventIn):
    c = calendars.by_id(body.cal)
    if not c:
        raise HTTPException(400, "unknown calendar")
    if not body.all_day and (body.start is None or body.end is None):
        raise HTTPException(400, "pick a start and end time")
    try:
        await gcal.add_event(c["gid"], body.title.strip(), body.date, body.all_day,
                             body.start, body.end, calendars.TZ)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


# ---------- Google accounts (personal Apps Script; see app/gcal.py) ----------
@app.get("/api/google")
async def google_status():
    return {"configured": gcal.configured(), "accounts": gcal.accounts()}


@app.post("/api/google/script")
def google_script():
    """A fresh copy of the script to paste into script.google.com (with its own secret)."""
    return gcal.new_script()


class ConnectIn(BaseModel):
    url: str = Field(max_length=500)
    token: str = Field(min_length=20, max_length=100)


@app.post("/api/google/connect")
async def google_connect(body: ConnectIn):
    try:
        email = await gcal.connect(body.url, body.token)
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.rev += 1
    return {"email": email}


@app.delete("/api/google/{email}")
def google_disconnect(email: str):
    gcal.disconnect(email)
    db.rev += 1
    return {"ok": True}


# ---------- Wi-Fi setup (wall screen only) ----------
def _local_only(request: Request):
    """Only the Pi's own screen may change its Wi-Fi, not phones on the network."""
    if request.client is None or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Wi-Fi can only be changed on the dashboard screen")


class WifiIn(BaseModel):
    ssid: str = Field(min_length=1, max_length=64)
    password: str = Field("", max_length=128)


@app.get("/api/wifi")
def wifi_status(request: Request):
    _local_only(request)
    return wifi.status()


@app.get("/api/wifi/networks")
def wifi_networks(request: Request):
    _local_only(request)
    if not wifi.available():
        raise HTTPException(404, "Wi-Fi setup isn't available on this dashboard")
    try:
        return wifi.scan()
    except Exception as e:
        raise HTTPException(500, str(e))


@app.post("/api/wifi/retry")
def wifi_retry(request: Request):
    """Wall screen, while offline: try the saved networks again (like a phone does)."""
    _local_only(request)
    return wifi.reconnect()


@app.post("/api/wifi/connect")
def wifi_connect(body: WifiIn, request: Request):
    _local_only(request)
    if not wifi.available():
        raise HTTPException(404, "Wi-Fi setup isn't available on this dashboard")
    try:
        return wifi.connect(body.ssid, body.password)
    except ValueError as e:
        raise HTTPException(400, str(e))
