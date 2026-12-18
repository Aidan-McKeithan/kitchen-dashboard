"""Turn uploaded recipe photos into recipes automatically, using Claude.

Flow: phone uploads photos -> page calls POST /api/recipe-reads with their
names -> we start a background thread that sends the photos to Claude and asks
for structured recipes -> new recipes land in the recipe box with a yellow
"please double-check" flag.

Needs ANTHROPIC_API_KEY in .env. Without it the feature just stays hidden.
Cost is a few cents per recipe; nothing is sent anywhere unless a person
uploads photos and asks for them to be read.
"""
import base64
import io
import os
import secrets
import threading
import time
from typing import Literal

from PIL import Image
from pydantic import BaseModel, Field

from . import db, photos, recipes

MODEL = "claude-opus-5-5"
MAX_PHOTOS = 10
LONG_EDGE = 1568  # Claude downsizes anything bigger anyway; smaller = cheaper + faster upload

PROMPT = f"""These are photos of recipes for a family's kitchen recipe box: pages of a
handwritten/printed recipe book, recipe cards, or phone screenshots of recipe websites.
The photos are in upload order. Several photos may be pages of ONE recipe (e.g. a
website split over 3 screenshots), or the photos may hold several different recipes.

Transcribe every recipe you find:
- title: the recipe's name as written (fix obvious spelling only).
- section: one of {", ".join(recipes.SECTIONS)}.
- serves / prep_min / cook_min: only if stated (null otherwise).
- ingredients: one line each, formatted "qty unit item, note", e.g.
  "1 1/2 cups chicken broth, warm" or "2 cloves garlic, minced" or "salt and pepper".
  Use fractions like 1/2 and 1 1/2. Add " (optional)" if the recipe says optional.
  Put package sizes in the note, not the item: "2 cans black beans, 15 oz, drained".
  Never invent an amount: if none is written, leave it out.
- steps: the directions, one step per entry, no numbering. Keep the writer's wording
  but drop website filler (life stories, ads, "jump to recipe", ratings, comments).
- notes: handwritten side notes, tips, what to serve it with. Empty if none.
- unsure: short questions for the cook about anything you could not read with
  confidence or had to guess (e.g. "Chili oil: tsp or tbsp?"). Empty if all clear.
- photos: the 1-based numbers of the photos this recipe came from.

If a photo has no recipe or is unreadable, say so in `problem` (else leave it empty)."""


class RecipeOut(BaseModel):
    title: str
    section: Literal[tuple(recipes.SECTIONS)]  # type: ignore[valid-type]
    serves: str | None
    prep_min: int | None
    cook_min: int | None
    ingredients: list[str]
    steps: list[str]
    notes: str
    unsure: list[str]
    photos: list[int]


class ReadResult(BaseModel):
    recipes: list[RecipeOut]
    problem: str


class ReadIn(BaseModel):
    photos: list[str] = Field(min_length=1, max_length=MAX_PHOTOS)


# Recent jobs, kept in memory only (they're just status messages for the page).
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


def enabled() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY"))


def jobs() -> list[dict]:
    with _lock:
        return sorted(_jobs.values(), key=lambda j: j["started"], reverse=True)[:5]


def start(names: list[str]) -> dict:
    for n in names:
        if not photos.path_for(n).exists():  # path_for also validates the name
            raise ValueError(f"no photo named {n}")
    job = {"id": secrets.token_hex(4), "photos": names, "status": "reading",
           "message": "", "recipes": [], "started": time.time()}
    with _lock:
        _jobs[job["id"]] = job
        for old in sorted(_jobs, key=lambda k: _jobs[k]["started"])[:-10]:
            del _jobs[old]  # keep the dict small
    threading.Thread(target=_run, args=(job,), daemon=True).start()
    db.rev += 1
    return job


def _image_block(name: str) -> dict:
    img = Image.open(photos.path_for(name))
    img.thumbnail((LONG_EDGE, LONG_EDGE))
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=85)
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                        "data": base64.standard_b64encode(buf.getvalue()).decode()}}


def _run(job: dict) -> None:
    try:
        job["recipes"], job["message"] = _read(job["photos"])
        job["status"] = "done" if job["recipes"] else "failed"
    except Exception as e:  # report anything to the page instead of dying silently
        job["status"], job["message"] = "failed", _friendly(e)
    db.rev += 1  # tell screens/phones to refresh


def _read(names: list[str]) -> tuple[list[dict], str]:
    import anthropic  # imported here so the app still starts if the package is missing

    content = []
    for i, n in enumerate(names, 1):
        content += [{"type": "text", "text": f"Photo {i}:"}, _image_block(n)]
    content.append({"type": "text", "text": PROMPT})

    client = anthropic.Anthropic()
    resp = client.beta.messages.parse(
        model=MODEL,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",  # if the main model declines, the API retries on a suitable fallback
        messages=[{"role": "user", "content": content}],
        output_format=ReadResult,
    )
    if resp.stop_reason == "refusal":
        return [], "Claude wouldn't read these photos."
    if resp.stop_reason == "max_tokens" or resp.parsed_output is None:
        return [], "The answer got cut off. Try fewer photos at a time."
    result: ReadResult = resp.parsed_output

    existing = {r["title"].strip().lower() for r in recipes.all_data()["recipes"]}
    added = []
    for r in result.recipes:
        if not r.title.strip() or not r.ingredients:
            continue
        used = [names[i - 1] for i in r.photos if 1 <= i <= len(names)] or names[:1]
        check = list(r.unsure) or ["Read automatically from a photo: give it a quick look."]
        if r.title.strip().lower() in existing:
            check.append(f'You may already have a recipe called "{r.title.strip()}".')
        rec = recipes.upsert(None, {
            "title": r.title.strip()[:100],
            "section": r.section,
            "page": None,
            "serves": (r.serves or "").strip()[:20] or None,
            "prep_min": r.prep_min if r.prep_min and 0 < r.prep_min <= 2880 else None,
            "cook_min": r.cook_min if r.cook_min and 0 < r.cook_min <= 2880 else None,
            "ingredients": [i for i in map(recipes.parse_line, r.ingredients) if i],
            "steps": [s.strip() for s in r.steps if s.strip()],
            "notes": r.notes.strip(),
            "check": check,
            "photo": used[0],
            "photos": used,
        })
        added.append({"id": rec["id"], "title": rec["title"]})
    return added, result.problem.strip() or ("" if added else "No recipe found in these photos.")


def _friendly(e: Exception) -> str:
    import anthropic

    if isinstance(e, anthropic.AuthenticationError):
        return "The Claude API key isn't working."
    if isinstance(e, anthropic.APIStatusError) and "credit balance" in str(e).lower():
        return ("Out of Claude credit. Add credit at console.anthropic.com, then open the photo "
                "and tap \"Make recipe from this\". Your photo is saved.")
    if isinstance(e, anthropic.PermissionDeniedError):
        return "The Claude account needs credit or permission."
    if isinstance(e, anthropic.RateLimitError):
        return "Claude is busy. Try again in a minute."
    if isinstance(e, anthropic.APIConnectionError):
        return "Couldn't reach Claude. Is the internet up?"
    if isinstance(e, anthropic.APIStatusError):
        return f"Claude had a problem ({e.status_code}). Try again later."
    return "Something went wrong reading the photos."
