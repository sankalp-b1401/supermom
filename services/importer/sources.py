"""Reading each import source into (text, media, meta) for the extractor (plan F3, "Source handling").

- YouTube: title + channel from oEmbed (no key), and the description and spoken language from the watch page. YouTube
  often refuses that page to cloud servers, so the app reads it on the phone and sends both along. Gemini watches the video itself (it reads YouTube links); Claude on Bedrock can't, so it gets the captions as well.
- Article: HTTP GET with an SSRF guard, 5 s timeout, 2 MB cap. schema.org Recipe JSON-LD first, readable text
  otherwise.
- Photos and voice notes: bytes from S3. Gemini reads them directly; for Bedrock, voice goes through Transcribe.
- Text: as is.
"""

from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import urllib.parse
import urllib.request
from dataclasses import dataclass, field

from services.shared.llm import Media

MAX_BYTES = 2 * 1024 * 1024
MAX_TEXT = 60_000  # characters (~15k tokens): plenty for a recipe, keeps Step Functions payloads small
UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128 Mobile Safari/537.36"


class SourceError(Exception):
    """A problem the user can act on (shown as the job's error)."""


@dataclass
class Content:
    text: str = ""
    media: list[Media] = field(default_factory=list)
    title: str | None = None
    creator: str | None = None  # channel or author
    url: str | None = None
    hint: str = ""
    language: str | None = None  # what a video is spoken in, if its page says so


# ───────────── URLs ─────────────

YT_ID = re.compile(r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/|live/|embed/)|youtu\.be/)([A-Za-z0-9_-]{11})")


def youtube_id(url: str) -> str | None:
    m = YT_ID.search(url or "")
    return m.group(1) if m else None


def first_url(text: str) -> str | None:
    """The first http(s) link in shared or pasted text ("Check this out https://youtu.be/…")."""
    m = re.search(r"https?://[^\s<>\"']+", text or "")
    return m.group(0).rstrip(").,!?") if m else None


def _check_host(url: str) -> None:
    """SSRF guard: http(s) only, and every address the host resolves to must be public."""
    p = urllib.parse.urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise SourceError("That doesn't look like a web link.")
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80))
    except socket.gaierror:
        raise SourceError("I couldn't reach that website.") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast:
            raise SourceError("That link points to a private address.")


class _GuardedRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_host(newurl)  # every hop is checked, not just the first URL
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url: str, timeout: float = 5.0) -> tuple[str, str]:
    """GET a public page → (final url, text). Raises SourceError on anything the user should hear about."""
    _check_host(url)
    opener = urllib.request.build_opener(_GuardedRedirects)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-IN,en;q=0.9"})
    try:
        with opener.open(req, timeout=timeout) as res:
            body = res.read(MAX_BYTES + 1)
            final = res.geturl()
            charset = res.headers.get_content_charset() or "utf-8"
    except urllib.error.HTTPError as e:
        if e.code in (401, 402, 403):
            raise SourceError("That page is behind a login or paywall. Paste the recipe text instead.") from None
        raise SourceError(f"The website answered with an error ({e.code}).") from None
    except (urllib.error.URLError, TimeoutError, socket.timeout):
        raise SourceError("That website took too long to answer.") from None
    return final, body[:MAX_BYTES].decode(charset, errors="replace")


# ───────────── articles ─────────────

def recipe_json_ld(page: str) -> dict | None:
    """The schema.org Recipe object from a page's JSON-LD blocks (handles @graph and lists)."""
    for block in re.findall(r"<script[^>]+application/ld\+json[^>]*>(.*?)</script>", page, re.S | re.I):
        try:
            data = json.loads(html.unescape(block.strip()))
        except json.JSONDecodeError:
            continue
        stack = [data]
        while stack:
            node = stack.pop()
            if isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, dict):
                t = node.get("@type")
                types = t if isinstance(t, list) else [t]
                if "Recipe" in types:
                    return node
                stack.extend(v for k, v in node.items() if k in ("@graph", "mainEntity", "itemListElement"))
    return None


def _compact_recipe(r: dict) -> dict:
    """Only the fields that matter, so the model reads the recipe and not the SEO noise."""
    def steps(x):
        out = []
        for s in x if isinstance(x, list) else [x]:
            if isinstance(s, str):
                out.append(s)
            elif isinstance(s, dict):
                if s.get("@type") == "HowToSection":
                    out.append(f"[{s.get('name', '')}]")
                    out.extend(steps(s.get("itemListElement") or []))
                else:
                    out.append(s.get("text") or s.get("name") or "")
        return [html.unescape(re.sub(r"<[^>]+>", " ", t)).strip() for t in out if t]

    author = r.get("author")
    if isinstance(author, list):
        author = author[0] if author else None
    if isinstance(author, dict):
        author = author.get("name")
    keep = {
        "name": r.get("name"), "description": r.get("description"), "author": author,
        "recipeYield": r.get("recipeYield"), "prepTime": r.get("prepTime"), "cookTime": r.get("cookTime"),
        "totalTime": r.get("totalTime"), "recipeCuisine": r.get("recipeCuisine"),
        "recipeCategory": r.get("recipeCategory"), "recipeIngredient": r.get("recipeIngredient"),
        "recipeInstructions": steps(r.get("recipeInstructions") or []),
    }
    return {k: v for k, v in keep.items() if v}


def readable_text(page: str) -> str:
    page = re.sub(r"<(script|style|noscript|svg|header|footer|nav|aside|form)[^>]*>.*?</\1>", " ", page, flags=re.S | re.I)
    page = re.sub(r"<(br|p|li|h\d|tr|div)[^>]*>", "\n", page, flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", " ", page))
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    return re.sub(r"\n\s*\n+", "\n", text).strip()


def _meta(page: str, prop: str) -> str | None:
    m = re.search(rf'<meta[^>]+(?:property|name)=["\']{prop}["\'][^>]+content=["\']([^"\']+)', page, re.I)
    return html.unescape(m.group(1)).strip() if m else None


def article(url: str) -> Content:
    final, page = fetch(url)
    r = recipe_json_ld(page)
    title = _meta(page, "og:title")
    site = _meta(page, "og:site_name")
    if r:
        rec = _compact_recipe(r)
        return Content(text=json.dumps(rec, ensure_ascii=False)[:MAX_TEXT], title=rec.get("name") or title,
                       creator=rec.get("author") or site, url=final,
                       hint="Source: schema.org Recipe data published by a recipe website.")
    text = readable_text(page)
    if len(text) < 200:
        raise SourceError("I couldn't read any text on that page. Paste the recipe text instead.")
    return Content(text=text[:MAX_TEXT], title=title, creator=_meta(page, "author") or site, url=final,
                   hint="Source: the text of a web page. Skip the story, ads and comments; find the recipe.")


# ───────────── YouTube ─────────────

def youtube_meta(url: str) -> dict:
    """Title and channel via oEmbed (public, no API key)."""
    q = urllib.parse.urlencode({"url": url, "format": "json"})
    try:
        _, body = fetch(f"https://www.youtube.com/oembed?{q}")
        return json.loads(body)
    except (SourceError, json.JSONDecodeError):
        return {}


# Hindi and Urdu are written as Hinglish (recipe_agent/wording.py). A language that isn't here is left for the AI to name.
SPOKEN = {"en": "English", "hi": "Hinglish", "ur": "Hinglish", "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi",
          "bn": "Bengali", "ta": "Tamil", "te": "Telugu", "kn": "Kannada", "ml": "Malayalam", "or": "Odia"}
MAX_DESCRIPTION = 6000


def youtube_page(video_id: str) -> str:
    """The watch page, or "" if YouTube won't serve it: everything read from it is a bonus."""
    try:
        return fetch(f"https://www.youtube.com/watch?v={video_id}&hl=en", timeout=8)[1]
    except SourceError:
        return ""


def youtube_description(page: str) -> str:
    """What the channel wrote under the video, often with the full ingredient list."""
    m = re.search(r'"shortDescription":"((?:[^"\\]|\\.)*)"', page)
    if m:
        try:
            return tidy_description(json.loads(f'"{m.group(1)}"'))
        except json.JSONDecodeError:
            return ""
    # A server taken for a robot gets the page without its player, but the text under the video can still be there,
    # as JSON inside a JavaScript string.
    at = page.find("attributedDescriptionBodyText")
    if at < 0:
        return ""
    part = re.sub(r"\\x([0-9a-f]{2})", lambda x: chr(int(x.group(1), 16)), page[at:at + 40_000], flags=re.I).replace("\\\\", "\\")
    start = part.find('"content":')
    try:
        return tidy_description(json.JSONDecoder().raw_decode(part, start + len('"content":'))[0]) if start >= 0 else ""
    except json.JSONDecodeError:
        return ""


def tidy_description(text: str) -> str:
    """A description without its links, hashtags and ruled lines."""
    lines = str(text).splitlines()
    kept = [x.strip() for x in lines if re.search(r"[^\W_]", x) and not re.search(r"https?://|www\.", x)
            and not re.fullmatch(r"\s*(?:#\S+\s*)+", x)]
    return "\n".join(kept)[:MAX_DESCRIPTION]


def _caption_tracks(page: str) -> list[dict]:
    at = page.find('"captionTracks":')
    if at < 0:
        return []
    try:
        tracks, _ = json.JSONDecoder().raw_decode(page, at + len('"captionTracks":'))
    except json.JSONDecodeError:
        return []
    return [t for t in tracks if isinstance(t, dict)] if isinstance(tracks, list) else []


def youtube_language(page: str) -> str | None:
    """The language the video was made in. Its own audio track says so; YouTube's dubbed tracks are passed over, and so
    are typed captions, which are often translations."""
    codes = [m.group(1) for m in re.finditer(r'"audioTrack":\{[^{}]*?"id":"([a-z]{2,3})[^"]*","audioIsDefault":true', page)]
    codes += [t.get("languageCode", "") for t in _caption_tracks(page) if t.get("kind") == "asr"]
    return next((SPOKEN.get(c.split("-")[0]) for c in codes), None)


def youtube_page_text(page: str) -> str:
    """Description + captions (for providers that can't watch the video). YouTube often blocks captions from cloud IPs,
    so the description alone is the usual result."""
    out = []
    description = youtube_description(page)
    if description:
        out.append("Description:\n" + description)
    tracks = _caption_tracks(page)
    if tracks:
        try:
            track = next((t for t in tracks if t.get("kind") == "asr"), tracks[0])
            _, xml = fetch(html.unescape(track["baseUrl"]), timeout=8)
            words = html.unescape(re.sub(r"<[^>]+>", " ", xml))
            out.append("Transcript:\n" + re.sub(r"\s+", " ", words))
        except (SourceError, KeyError):
            pass
    return "\n\n".join(out)[:MAX_TEXT]


def from_phone(text: str | None) -> dict | None:
    """What the app read from the video's page: {"description", "language" (a code)}. None if it sent nothing usable."""
    try:
        told = json.loads(text or "")
    except json.JSONDecodeError:
        return None
    if not isinstance(told, dict) or not (told.get("description") or told.get("language")):
        return None
    return {"description": tidy_description(told.get("description") or ""),
            "language": SPOKEN.get(str(told.get("language") or "").lower().split("-")[0])}


def youtube(url: str, accepts: frozenset[str], told: dict | None = None) -> Content:
    vid = youtube_id(url)
    if not vid:
        raise SourceError("That doesn't look like a YouTube video link.")
    watch = f"https://www.youtube.com/watch?v={vid}"
    meta = youtube_meta(watch)
    c = Content(title=meta.get("title"), creator=meta.get("author_name"), url=watch)
    head = f"Video title: {c.title or 'unknown'}\nChannel: {c.creator or 'unknown'}"
    page = "" if told and "youtube" in accepts else youtube_page(vid)
    told = told or {"description": youtube_description(page), "language": youtube_language(page)}
    c.language = told["language"] or ("Hinglish" if re.search(r"[ऀ-ॿ]", c.title or "") else None)
    if "youtube" in accepts:
        c.media = [Media(kind="youtube", uri=watch)]
        description = told["description"]
        c.text = f"{head}\n\nDescription:\n{description}" if description else head
        c.hint = ("Source: a YouTube cooking video (attached). Use what is said and shown, plus on-screen text.")
        if description:
            c.hint += (" If the description has the recipe, its amounts and servings are the channel's own: use them, "
                       "also where the video seems to show something else. It may be in another language than the video.")
    else:
        body = youtube_page_text(page)
        if not body:
            raise SourceError("I couldn't read that video's description or captions. Paste or dictate the recipe.")
        c.text = f"{head}\n\n{body}"
        c.hint = "Source: a YouTube video's description and transcript."
    return c


# ───────────── photos, voice, text ─────────────

def images(blobs: list[tuple[bytes, str]]) -> Content:
    return Content(media=[Media(kind="image", mime=mime, data=b) for b, mime in blobs[:4]],
                   hint="Source: photos of a recipe (handwritten note, cookbook pages or screenshots), in order. "
                        "Read every page; if a photo is too blurry to read, say so in missingFields.")


def voice(blob: bytes, mime: str, accepts: frozenset[str], transcribe=None) -> Content:
    hint = ("Source: the cook dictating a recipe, often in Hinglish. Keep their amounts; turn rambling into clean "
            "lines and steps. The creator is the person speaking unless they name someone ('Mom's rajma').")
    if "audio" in accepts:
        return Content(media=[Media(kind="audio", mime=mime, data=blob)], hint=hint)
    if transcribe is None:
        raise SourceError("Voice import isn't available right now. Type the recipe instead.")
    return Content(text=transcribe(), hint=hint)


def text(t: str) -> Content:
    t = (t or "").strip()
    if len(t) < 20:
        raise SourceError("That's too short to be a recipe. Add the ingredients and steps.")
    return Content(text=t[:MAX_TEXT], hint="Source: recipe text typed or pasted by the user.")
