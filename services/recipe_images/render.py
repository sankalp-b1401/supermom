"""Asks Cloudflare's free image model for one picture, checks it and cuts the dish out of its background.

Workers AI gives 10,000 "neurons" a day at no charge (about 90 pictures); on the Workers Free plan anything past that is
refused, never billed. A request that was turned away because the model was busy is sent again. One that timed out isn't: it
may have used up part of the day's allowance.
"""

from __future__ import annotations

import base64
import io
import json
import time
import urllib.error
import urllib.request
import uuid
from typing import Callable

from PIL import Image, ImageDraw, ImageFilter, ImageOps

from services.recipe_images.prompt import dish_of, form_for, vessel_for

URL = "https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}"
TIMEOUT_S = 75
BUSY_WAITS_S = (5, 15)
USED_UP = 3036  # today's free allowance is gone
MAX_BYTES = 24 * 1024 * 1024
SIDE = 1024
GRID = 512  # the outline is worked out at this size


class Superseded(Exception):
    """The recipe no longer needs this picture. Raised before anything is sent."""


class Refused(Exception):
    """Cloudflare said no. `code` is its own number for why."""

    def __init__(self, code):
        super().__init__(f"Cloudflare {code}")
        self.code = code


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # the token only ever goes to URL


def _open(req, timeout):
    return urllib.request.build_opener(NoRedirect()).open(req, timeout=timeout)


def _multipart(form: dict[str, str]) -> tuple[bytes, str]:
    edge, out = uuid.uuid4().hex, io.BytesIO()
    for name, value in form.items():
        out.write(f'--{edge}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    out.write(f"--{edge}--\r\n".encode())
    return out.getvalue(), f"multipart/form-data; boundary={edge}"


def picture_in(reply: dict) -> bytes:
    data = (reply.get("result") or {}).get("image") if reply.get("success", True) else None
    if not isinstance(data, str) or not data:
        raise ValueError("There is no picture in the answer.")
    return base64.b64decode(data, validate=True)


# ───── cutting the dish out ─────

def _backdrop(px: bytes, n: int) -> Callable[[int], tuple[float, float, float]]:
    """The background's colour at any pixel. It is lighter on one side than the other, so each edge is followed by its own
    median in eight stretches, and the middle is blended from the four edges."""
    def edge(at: Callable[[int], int]) -> list[tuple]:
        step, marks = n // 8, []
        for s in range(8):
            found = [at(k) * 3 for k in range(s * step, (s + 1) * step)]
            marks.append(tuple(sorted(px[f + c] for f in found)[step // 2] for c in range(3)))
        line = []
        for k in range(n):
            t = min(max(k / step - 0.5, 0), 7)
            a = min(int(t), 6)
            line.append(tuple(x + (y - x) * (t - a) for x, y in zip(marks[a], marks[a + 1])))
        return line

    top, bottom = edge(lambda k: 2 * n + k), edge(lambda k: (n - 3) * n + k)
    left, right = edge(lambda k: k * n + 2), edge(lambda k: k * n + n - 3)

    def colour(i: int) -> tuple[float, float, float]:
        y, x = divmod(i, n)
        near = [1 / (d + 1) for d in (y, n - 1 - y, x, n - 1 - x)]
        sides = (top[x], bottom[x], left[y], right[y])
        return tuple(sum(w * side[c] for w, side in zip(near, sides)) / sum(near) for c in range(3))
    return colour


def _hull(points: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """The tightest outline around the points with no dents in it."""
    def half(ordered):
        out = []
        for p in ordered:
            while len(out) > 1 and ((out[-1][0] - out[-2][0]) * (p[1] - out[-2][1])
                                    - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0])) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]
    points = sorted(set(points))
    return half(points) + half(points[::-1])


def _outline(image: Image.Image, vessel: str) -> Image.Image | None:
    """A mask of the dish: everything the plain background, or a shadow on it, doesn't reach from the edges. Everything
    but a cup has no dents in its outline, which gives a clean edge and keeps a clear glass rim the background shows through.
    None when there is no telling them apart (a white background behind a white plate)."""
    small = image.convert("RGB").resize((GRID, GRID), Image.Resampling.BOX).filter(ImageFilter.GaussianBlur(0.8))
    px, n = small.tobytes(), GRID
    colour = _backdrop(px, n)
    corners = [colour(i) for i in (0, n - 1, n * (n - 1), n * n - 1)]
    if max(map(max, corners)) > 215 or min(map(max, corners)) < 40:
        return None

    def behind(i: int) -> bool:
        p, back = px[i * 3:i * 3 + 3], colour(i)
        k = sum(a * b for a, b in zip(p, back)) / sum(c * c for c in back)  # how bright it is beside the background: a shadow is darker
        return 0.03 < k < 1.15 and sum((a - k * b) ** 2 for a, b in zip(p, back)) < 20 ** 2

    back = Image.frombytes("L", (n, n), bytes(255 if behind(i) else 0 for i in range(n * n)))
    back = back.filter(ImageFilter.MedianFilter(5))
    framed = Image.new("L", (n + 2, n + 2), 255)  # a way round the outside, so every edge is reached from one corner
    framed.paste(back, (1, 1))
    ImageDraw.floodfill(framed, (0, 0), 128)
    dish = framed.point(lambda v: 0 if v == 128 else 255)
    dish = dish.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))  # drops wisps of steam and specks

    best, size = None, 0
    while box := dish.point(lambda v: 255 if v == 255 else 0).getbbox():  # each separate thing in turn: the dish is the largest
        row = dish.crop((box[0], box[1], box[2], box[1] + 1)).tobytes()
        ImageDraw.floodfill(dish, (box[0] + row.index(255), box[1]), 100)
        count = dish.histogram()[100]
        if count > size:
            best, size = dish.point(lambda v: 255 if v == 100 else 0), count
        dish = dish.point(lambda v: 0 if v == 100 else v)
    if best is None:
        return None
    best = best.crop((1, 1, n + 1, n + 1))
    rim = [best.getpixel(at) for k in range(0, n, 4) for at in ((k, 0), (k, n - 1), (0, k), (n - 1, k))]
    if not 0.08 < size / (n * n) < 0.95 or sum(map(bool, rim)) / len(rim) > 0.1:
        return None
    if vessel != "cup":
        rows = [(y, best.crop((0, y, n, y + 1)).getbbox()) for y in range(n)]
        points = [(x, y) for y, b in rows if b for x in (b[0], b[2] - 1)]
        if vessel == "glass":  # the same on both sides: one half makes up for what the other lost
            box = best.getbbox()
            points += [(box[0] + box[2] - 1 - x, y) for x, y in points]
        big = image.width / n
        best = Image.new("L", image.size, 0)
        ImageDraw.Draw(best).polygon([((x + 0.5) * big, (y + 0.5) * big) for x, y in _hull(points)], fill=255)
    else:
        best = best.filter(ImageFilter.GaussianBlur(2)).resize(image.size, Image.Resampling.BICUBIC)
        best = best.point(lambda v: 255 if v > 127 else 0)
    # A little in from the edge, so no grey line is left around the plate.
    return best.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(1))


def _fill(image: Image.Image) -> Image.Image:
    """Crops a cut-out so it just fits the app's round frame: a plate fills it edge to edge, a glass stands inside it."""
    mask = image.getchannel("A").point(lambda a: 255 if a > 15 else 0)
    box = mask.getbbox()
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    small = mask.resize((256, 256), Image.Resampling.NEAREST)
    scale, seen = image.width / 256, small.tobytes()
    far = max(((i % 256 + 0.5) * scale - cx) ** 2 + ((i // 256 + 0.5) * scale - cy) ** 2 for i, v in enumerate(seen) if v) ** 0.5
    r = far + scale / 2
    return image.crop((round(cx - r), round(cy - r), round(cx + r), round(cy + r)))


def tidy(raw: bytes, vessel: str = "auto") -> bytes:
    """Checks the picture, cuts the dish out and saves it as a WebP without metadata. Raises if it can't be used. If the
    outline can't be found it stays whole: the app's round frame still shows the dish."""
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("The picture's size is wrong.")
    with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
        if im.width != im.height or not 512 <= im.width <= 4096 or getattr(im, "n_frames", 1) != 1:
            raise ValueError("The picture's shape is wrong.")
        image = ImageOps.exif_transpose(im).convert("RGB")
    if max(high - low for low, high in image.getextrema()) < 24:
        raise ValueError("The picture is blank.")
    if outline := _outline(image, vessel):
        image.putalpha(outline)
        image = _fill(image)
    image.thumbnail((SIDE, SIDE), Image.Resampling.LANCZOS)
    image.info.clear()
    out = io.BytesIO()
    image.save(out, format="WEBP", quality=90, method=5)
    return out.getvalue()


# ───── asking ─────

def _why(e: urllib.error.HTTPError) -> int:
    try:
        return int(json.loads(e.read(20_000))["errors"][0]["code"])
    except Exception:  # noqa: BLE001 - the HTTP status says enough
        return e.code


def render(recipe: dict, model: str, account: str, token: str, still_wanted: Callable[[], bool]) -> bytes:
    """`still_wanted` is asked last, each time a request is ready to go."""
    body, kind = _multipart(form_for(recipe))
    for wait in (*BUSY_WAITS_S, None):
        req = urllib.request.Request(URL.format(account=account, model=model), data=body, method="POST", headers={
            "Content-Type": kind, "Authorization": f"Bearer {token}", "User-Agent": "recipe-images/1.0"})
        if not still_wanted():
            raise Superseded
        try:
            with _open(req, TIMEOUT_S) as res:
                answer = res.read(2 * MAX_BYTES + 1)
            break
        except urllib.error.HTTPError as e:
            code = _why(e)
            if wait is None or code == USED_UP or e.code not in (429, 503):
                raise Refused(code) from None
            time.sleep(wait)
    if len(answer) > 2 * MAX_BYTES:
        raise ValueError("The answer is too large.")
    return tidy(picture_in(json.loads(answer)), vessel_for(dish_of(recipe)["dish_name"]))
