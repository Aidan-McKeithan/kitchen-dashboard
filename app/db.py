"""SQLite storage for lists (to-dos, groceries), meals and settings.

One shared connection guarded by a lock: FastAPI runs our plain `def`
endpoints in a thread pool, and sqlite connections aren't thread-safe.
We only write when a person actually changes something (SD-card friendly).
"""
import sqlite3
import threading
import time
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "dashboard.db"

_lock = threading.Lock()
_con: sqlite3.Connection | None = None

# "Revision" number: bumped on every write. Screens/phones poll it cheaply
# and only re-download data when it changes. Starts at the boot time so a
# server restart also looks like a change.
rev = int(time.time())

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id         INTEGER PRIMARY KEY,
    list       TEXT NOT NULL,
    text       TEXT NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    done_at    TEXT
);
CREATE INDEX IF NOT EXISTS items_list ON items(list);

CREATE TABLE IF NOT EXISTS meals (
    day      TEXT PRIMARY KEY,          -- YYYY-MM-DD
    name     TEXT NOT NULL,
    prep_min INTEGER,
    cook_min INTEGER,
    url      TEXT,
    recipe   TEXT
);

CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS activity (       -- Training: BJJ / workout days, miles run
    day    TEXT NOT NULL,                     -- YYYY-MM-DD
    person TEXT NOT NULL,                     -- a name from the fitness_people setting
    kind   TEXT NOT NULL,                     -- bjj | workout | run
    amount REAL NOT NULL DEFAULT 1,           -- miles for run, 1 otherwise
    PRIMARY KEY (day, person, kind)
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

DEFAULT_SETTINGS = {
    "night_enabled": "1",
    "night_start": "23:00",
    "night_end": "06:00",
    "slideshow_enabled": "1",
    "slideshow_idle_min": "10",   # minutes untouched before photos start (wall screen only)
    "slideshow_secs": "8",        # seconds per photo
    "theme": "dark",              # dark | light
    "home_layout": "classic",     # classic (cards) | calendar (big month + schedule + dinner)
    "slideshow_weather": "0",     # 1 = today's weather under the slideshow clock
    "slideshow_collage": "0",     # 1 = put 2-3 tall photos side by side to fill the screen
    "notes_enabled": "0",         # 1 = Notes tab on the Lists page
    "fitness_enabled": "0",       # 1 = Training: log BJJ/workouts/miles, marks on the calendar, weekly goals
    "fitness_people": "[]",       # JSON: [{"name","color","bjj","workout","miles"}] weekly goals per person
}


def init() -> None:
    global _con
    DB_PATH.parent.mkdir(exist_ok=True)
    _con = sqlite3.connect(DB_PATH, check_same_thread=False)
    _con.row_factory = sqlite3.Row
    with _lock:
        _con.executescript(SCHEMA)
        # Upgrades for databases created before these columns existed.
        cols = {r[1] for r in _con.execute("PRAGMA table_info(meals)")}
        if "recipe_id" not in cols:
            _con.execute("ALTER TABLE meals ADD COLUMN recipe_id TEXT")
        if "sides" not in cols:
            _con.execute("ALTER TABLE meals ADD COLUMN sides TEXT")  # JSON list of recipe ids
        for k, v in DEFAULT_SETTINGS.items():
            _con.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v))
        # Housekeeping once per start: forget items completed over a week ago.
        _con.execute("DELETE FROM items WHERE done = 1 AND done_at < datetime('now','localtime','-7 days')")
        _con.commit()


def query(sql: str, args: tuple = ()) -> list[dict]:
    with _lock:
        return [dict(r) for r in _con.execute(sql, args).fetchall()]


def write(sql: str, args: tuple = ()) -> sqlite3.Cursor:
    global rev
    with _lock:
        cur = _con.execute(sql, args)
        _con.commit()
        rev += 1
        return cur
