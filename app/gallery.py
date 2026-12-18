"""Household pictures: the wall-screen slideshow and the phone home-screen icon.

Both live in data/ (backed up nightly, separate per household):
  data/slideshow/<id>.jpg         a slideshow photo, shrunk to screen size
  data/slideshow/thumbs/<id>.jpg  small preview for the grid on the More tab
  data/app-icon-512.png / -180.png  the family-photo app icon (cropped square in the browser)
If there's no custom icon, the built-in one in static/ is used.
"""
import io
import re
import secrets
import time
from pathlib import Path

from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()

DATA = Path(__file__).resolve().parent.parent / "data"
SLIDES = DATA / "slideshow"
THUMBS = SLIDES / "thumbs"
STATIC = Path(__file__).resolve().parent.parent / "static"
MAX_BYTES = 25 * 1024 * 1024
SCREEN = 1920            # long side; the wall screen is 1920x1080, so bigger is wasted SD space
NAME_RE = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{6}\.jpg$")


def _open(data: bytes) -> Image.Image:
    if len(data) > MAX_BYTES:
        raise ValueError("photo is larger than 25 MB")
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)  # bake in phone rotation
        return img.convert("RGB")
    except Exception:
        raise ValueError("that file isn't a photo I can read")


# ---------- slideshow ----------
def save_slide(data: bytes) -> str:
    img = _open(data)
    THUMBS.mkdir(parents=True, exist_ok=True)
    name = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3) + ".jpg"
    full = img.copy()
    full.thumbnail((SCREEN, SCREEN))
    full.save(SLIDES / name, "JPEG", quality=85)
    img.thumbnail((400, 400))
    img.save(THUMBS / name, "JPEG", quality=75)
    return name


def list_slides() -> list[str]:
    return sorted(p.name for p in SLIDES.glob("*.jpg")) if SLIDES.exists() else []


def slide_path(name: str, thumb: bool = False) -> Path:
    if not NAME_RE.match(name):
        raise ValueError("bad photo name")
    p = (THUMBS if thumb else SLIDES) / name
    if thumb and not p.exists() and (SLIDES / name).exists():  # thumbs aren't backed up
        THUMBS.mkdir(parents=True, exist_ok=True)
        img = Image.open(SLIDES / name)
        img.thumbnail((400, 400))
        img.save(p, "JPEG", quality=75)
    return p


def delete_slide(name: str) -> None:
    for p in (slide_path(name), THUMBS / name):
        p.unlink(missing_ok=True)


# ---------- app icon ----------
def icon_path(size: int) -> Path:
    """The household's icon if one was set, else the built-in one."""
    custom = DATA / f"app-icon-{size}.png"
    return custom if custom.exists() else STATIC / f"icon-{size}.png"


def has_icon() -> bool:
    return (DATA / "app-icon-512.png").exists()


def icon_version() -> int:
    """Changes whenever the icon changes, so phones don't keep a stale copy."""
    p = DATA / "app-icon-512.png"
    return int(p.stat().st_mtime) if p.exists() else 0


def save_icon(data: bytes) -> None:
    img = _open(data)
    side = min(img.size)  # the page already crops square; this is just a safety net
    left, top = (img.width - side) // 2, (img.height - side) // 2
    img = img.crop((left, top, left + side, top + side))
    DATA.mkdir(exist_ok=True)
    for size in (512, 180):
        img.resize((size, size), Image.LANCZOS).save(DATA / f"app-icon-{size}.png", "PNG", optimize=True)


def delete_icon() -> None:
    for size in (512, 180):
        (DATA / f"app-icon-{size}.png").unlink(missing_ok=True)


# ---------- whiteboard ----------
# One drawing per household: data/whiteboard.png (transparent PNG; the page
# draws it on a dark background). Saved by the page a moment after drawing stops.
WHITEBOARD = DATA / "whiteboard.png"


def whiteboard_version() -> int:
    return WHITEBOARD.stat().st_mtime_ns // 1000 if WHITEBOARD.exists() else 0  # microseconds: fits a JS number exactly


def save_whiteboard(data: bytes) -> int:
    if len(data) > 5 * 1024 * 1024:
        raise ValueError("drawing is too large")
    try:
        img = Image.open(io.BytesIO(data))
        if img.format != "PNG" or img.size[0] > 4000 or img.size[1] > 4000:
            raise ValueError
    except Exception:
        raise ValueError("that isn't a whiteboard drawing")
    DATA.mkdir(exist_ok=True)
    tmp = WHITEBOARD.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(WHITEBOARD)   # swap in whole, so a reader never sees half a file
    return whiteboard_version()


def clear_whiteboard() -> None:
    WHITEBOARD.unlink(missing_ok=True)
