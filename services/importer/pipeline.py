"""F3 import pipeline: the startImport resolver and the Step Functions task handlers.

Flow (state machine ImportRecipe, defined in amplify/backend.ts):
  Fetch → Extract → (isRecipe?) → Save → done        any error → MarkFailed
With IMPORT_AGENT=on, Extract is a turn of the add-recipe agent (services/recipe_agent) instead of one AI call. It can
also end with a question for the cook: the job becomes NEEDS_INPUT and the execution ends. The cook's reply
(replyToImport) starts a new execution that goes straight to Extract with {"turn", "reply"}.
Each state updates the ImportJob through AppSync (IAM), so the app's onUpdateImportJob subscription shows live
progress. The draft recipe is created through AppSync too.

Environment: GRAPHQL_URL, STATE_MACHINE_ARN (start only), IMPORT_BUCKET, AI_PROVIDER, GEMINI_API_KEY (secret),
IMPORT_AGENT (on | off).
"""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlencode, urlparse

import boto3

from services.importer import answer as answers
from services.importer import draft as drafts
from services.importer import sources
from services.importer.sources import SourceError
from services.shared import llm as ai
from services.shared.llm import Media

log = logging.getLogger()
log.setLevel(logging.INFO)

DUPLICATE_DAYS = 30
DAILY_LIMIT = 2000  # while developing; 20 for release
JOB_TTL_DAYS = 7
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_AUDIO_BYTES = 15 * 1024 * 1024
LINK_TYPES = ("YOUTUBE", "ARTICLE")


# ───────────── secrets and clients ─────────────

_loaded = False


def _load_secrets() -> None:
    """Amplify custom functions get secrets as SSM paths in AMPLIFY_SSM_ENV_CONFIG."""
    global _loaded
    if _loaded:
        return
    _loaded = True
    config = json.loads(os.environ.get("AMPLIFY_SSM_ENV_CONFIG") or "{}")
    if not config:
        return
    paths = [p for v in config.values() for p in (v.get("path"), v.get("sharedPath")) if p]
    found = {p["Name"]: p["Value"] for p in
             boto3.client("ssm").get_parameters(Names=paths, WithDecryption=True).get("Parameters", [])}
    for key, v in config.items():
        value = found.get(v.get("path")) or found.get(v.get("sharedPath"))
        if value:
            os.environ[key] = value


def gql(query: str, variables: dict) -> dict:
    """A GraphQL call to the app's AppSync API, signed with the Lambda's IAM role."""
    import urllib.request

    from botocore.auth import SigV4Auth
    from botocore.awsrequest import AWSRequest

    url = os.environ["GRAPHQL_URL"]
    body = json.dumps({"query": query, "variables": variables})
    session = boto3.Session()
    req = AWSRequest(method="POST", url=url, data=body, headers={"Content-Type": "application/json"})
    SigV4Auth(session.get_credentials(), "appsync", session.region_name or "ap-south-1").add_auth(req)
    http = urllib.request.Request(url, data=body.encode(), headers=dict(req.headers), method="POST")
    with urllib.request.urlopen(http, timeout=15) as res:
        out = json.loads(res.read())
    if out.get("errors"):
        raise RuntimeError(f"AppSync: {out['errors'][0].get('message')}")
    return out["data"]


JOB_FIELDS = "id ownerId sourceType status progressMessage recipeId error executionArn ttl createdAt updatedAt \
agentMessage agentTurn quickReplies agentForm input { url text s3Keys }"


def update_job(job_id: str, **fields) -> None:
    gql(f"mutation U($input: UpdateImportJobInput!) {{ updateImportJob(input: $input) {{ {JOB_FIELDS} }} }}",
        {"input": {"id": job_id, **fields}})


# ───────────── startImport (AppSync resolver) ─────────────

def _caller(event) -> str:
    ident = event.get("identity") or {}
    sub = ident.get("sub") or (ident.get("claims") or {}).get("sub")
    if not sub:
        raise ValueError("Sign in to import recipes.")
    return sub


def _imports_today(owner: str) -> int:
    since = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    data = gql("""query Q($o: String!, $since: String!) {
      importsByOwner(ownerId: $o, createdAt: {gt: $since}, limit: 25) { items { id } } }""",
               {"o": owner, "since": since})
    return len(data["importsByOwner"]["items"])


def validate(args: dict) -> dict:
    """Normalise startImport arguments → {sourceType, url?, text?, s3Keys?}. Raises ValueError with a message
    the app can show."""
    st = (args.get("sourceType") or "").upper()
    url, text, keys = args.get("url"), args.get("text"), [k for k in args.get("s3Keys") or [] if k]
    if st in LINK_TYPES or st == "SHARED" or (st == "TEXT" and not url and sources.first_url(text or "") and
                                             len((text or "").split()) <= 12):
        # A pasted or shared link (possibly with some words around it): the link decides the type.
        url = url or sources.first_url(text or "")
        if not url:
            raise ValueError("Paste a YouTube or recipe website link.")
        if not sources.youtube_id(url):
            return {"sourceType": "ARTICLE", "url": url}
        page = text if sources.from_phone(text) else None  # the video's description and language, read by the app
        return {"sourceType": "YOUTUBE", "url": url, **({"text": page[:sources.MAX_TEXT]} if page else {})}
    if st == "TEXT":
        if len((text or "").strip()) < 20:
            raise ValueError("That's too short to be a recipe. Add the ingredients and steps.")
        return {"sourceType": "TEXT", "text": text.strip()[:sources.MAX_TEXT]}
    if st in ("IMAGE", "VOICE"):
        need = (1, 4) if st == "IMAGE" else (1, 1)
        if not need[0] <= len(keys) <= need[1]:
            raise ValueError("Add 1 to 4 photos." if st == "IMAGE" else "Record a voice note first.")
        if any(not k.startswith("imports/") or ".." in k for k in keys):
            raise ValueError("Those files can't be imported.")
        return {"sourceType": st, "s3Keys": keys}
    raise ValueError("Unknown import type.")


def link_key(url: str | None) -> str | None:
    """What makes two links "the same recipe": the YouTube video id, or host + path without tracking bits."""
    if not url:
        return None
    vid = sources.youtube_id(url)
    if vid:
        return f"yt:{vid}"
    u = urlparse(url.strip())
    keep = [(k, v) for k, v in parse_qsl(u.query)
            if not k.lower().startswith("utm_") and k.lower() not in {"si", "fbclid", "gclid", "igsh", "feature", "ref"}]
    host = (u.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    return f"{host}{u.path.rstrip('/')}" + (f"?{urlencode(keep)}" if keep else "")


def _recent_duplicate(owner: str, url: str) -> dict | None:
    """A recipe imported from the same link in the last 30 days (plan §F3: offer to open it instead)."""
    key, since = link_key(url), datetime.now(timezone.utc) - timedelta(days=DUPLICATE_DAYS)
    token = None
    for _ in range(10):  # up to 1000 recipes
        data = gql("""query Q($o: String!, $t: String) { recipesByOwner(ownerId: $o, limit: 100, nextToken: $t) {
          items { id title createdAt source { url } } nextToken } }""", {"o": owner, "t": token})["recipesByOwner"]
        for r in data["items"]:
            created = datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00"))
            if created >= since and link_key((r.get("source") or {}).get("url")) == key:
                return r
        token = data.get("nextToken")
        if not token:
            return None
    return None


def start_import(event, _context):
    _load_secrets()
    owner = _caller(event)
    args = event.get("arguments") or {}
    inp = validate(args)
    if inp.get("url") and not args.get("force"):
        dup = _recent_duplicate(owner, inp["url"])
        if dup:  # not a real job: the app sees the "duplicate-" id and offers to open the recipe
            now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
            d = datetime.fromisoformat(dup["createdAt"].replace("Z", "+00:00"))
            when = f"{d.day} {d:%b}"
            return {"id": f"duplicate-{dup['id']}", "ownerId": owner, "sourceType": inp["sourceType"],
                    "status": "READY", "recipeId": dup["id"], "input": {"url": inp["url"]},
                    "progressMessage": f"You imported “{dup['title']}” from this link on {when}.",
                    "createdAt": now, "updatedAt": now}
    if _imports_today(owner) >= DAILY_LIMIT:
        raise ValueError(f"You've imported {DAILY_LIMIT} recipes today. Try again tomorrow.")
    now = datetime.now(timezone.utc)
    job = gql(f"mutation C($input: CreateImportJobInput!) {{ createImportJob(input: $input) {{ {JOB_FIELDS} }} }}", {
        "input": {"ownerId": owner, "sourceType": inp["sourceType"], "status": "QUEUED",
                  "progressMessage": "Getting started…",
                  "input": {k: inp.get(k) for k in ("url", "text", "s3Keys") if inp.get(k)},
                  "ttl": int((now + timedelta(days=JOB_TTL_DAYS)).timestamp()),
                  "createdAt": now.strftime("%Y-%m-%dT%H:%M:%S.000Z")}})["createImportJob"]
    execution = boto3.client("stepfunctions").start_execution(
        stateMachineArn=os.environ["STATE_MACHINE_ARN"], name=f"{job['id']}-{uuid.uuid4().hex[:6]}",
        input=json.dumps({"jobId": job["id"], "ownerId": owner, **inp}))
    update_job(job["id"], executionArn=execution["executionArn"])
    job["executionArn"] = execution["executionArn"]
    return job


# ───────────── answerDraft (AppSync resolver) ─────────────

LINE_FIELDS = "raw name canonicalName quantity unit grams gramsEstimated preparation group optional foodItemId"
STEP_FIELDS = "order text durationMin resource handsOn dependsOn"
DRAFT_FIELDS = (f"id ownerId title status servings prepTimeMin cookTimeMin totalTimeMin missingFields "
                f"ingredients {{ {LINE_FIELDS} }} steps {{ {STEP_FIELDS} }}")


def answer_draft(event: dict) -> dict:
    """The cook answers one of a draft's questions, typed (`answer`) or spoken (`s3Key`, a recording under
    imports/). → {recipeId, answered, reply, remaining}."""
    _load_secrets()
    owner = _caller(event)
    args = event.get("arguments") or {}
    rid, question = args.get("recipeId"), (args.get("question") or "").strip()
    text, key = (args.get("answer") or "").strip()[:2000], args.get("s3Key")
    if not rid or not question or not (text or key):
        raise ValueError("Type or record an answer first.")
    recipe = gql(f"query G($id: ID!) {{ getRecipe(id: $id) {{ {DRAFT_FIELDS} }} }}", {"id": rid})["getRecipe"]
    if not recipe or recipe.get("ownerId") != owner:
        raise ValueError("This recipe is no longer in your book.")
    client = ai.llm()
    if client is None:
        raise ValueError("Answering is switched off right now. Edit the recipe instead.")
    media = None
    if key:
        if not key.startswith("imports/") or ".." in key:
            raise ValueError("That recording can't be used.")
        if "audio" not in client.accepts:
            raise ValueError("Type your answer instead; voice answers need the Gemini setting.")
        blob, mime = _s3_get(key, MAX_AUDIO_BYTES)
        media = [Media(kind="audio", mime=_guess_mime(key, mime, "audio/mp4"), data=blob)]
    out = answers.ask(client, recipe, question, text or None, media)
    changes, answered = answers.apply(recipe, out, question)
    if changes:
        gql("mutation U($input: UpdateRecipeInput!) { updateRecipe(input: $input) { id } }",
            {"input": {"id": rid, **changes}})
    remaining = changes.get("missingFields", recipe.get("missingFields") or [])
    reply = (out.get("reply") or "").strip()[:300] or ("Got it." if answered else "Sorry, could you say that again?")
    return {"recipeId": rid, "answered": answered, "reply": reply, "remaining": [m for m in remaining if m]}


# ───────────── replyToImport (AppSync resolver) ─────────────

def _form_values(raw) -> list[dict]:
    """The filled-in form (AWSJSON) as plain, short values. Anything else in it is dropped."""
    try:
        rows = json.loads(raw) if isinstance(raw, str) else raw
    except json.JSONDecodeError:
        raise ValueError("That didn't come through. Try again.") from None
    out = []
    for r in (rows if isinstance(rows, list) else [])[:80]:
        if not isinstance(r, dict) or not isinstance(r.get("id"), str):
            continue
        q = r.get("quantity")
        out.append({"id": r["id"][:100], "text": str(r.get("text") or "")[:80], "blank": r.get("blank") is True,
                    "quantity": q if isinstance(q, (int, float)) and not isinstance(q, bool) else None,
                    "unit": r["unit"] if isinstance(r.get("unit"), str) else None})
    return out


def reply_to_import(event: dict) -> dict:
    """The cook replies to the agent's message `turn`, typed or spoken. → the job, now being worked on."""
    owner = _caller(event)
    args = event.get("arguments") or {}
    job_id, turn, key = args.get("jobId"), args.get("turn"), args.get("s3Key")
    text = (args.get("text") or "").strip()[:2000]
    values = _form_values(args.get("values"))
    if not job_id or not (text or key or values):
        raise ValueError("Type or record an answer first.")
    if key and (not key.startswith("imports/") or ".." in key):
        raise ValueError("That recording can't be used.")
    job = gql(f"query G($id: ID!) {{ getImportJob(id: $id) {{ {JOB_FIELDS} }} }}", {"id": job_id})["getImportJob"]
    if not job or job.get("ownerId") != owner:
        raise ValueError("I lost track of that recipe. Please add it again.")
    if job["status"] != "NEEDS_INPUT":
        raise ValueError("I'm still working on your last message.")
    if turn != job.get("agentTurn"):
        raise ValueError("That question was answered already.")
    inp = {k: v for k, v in (job.get("input") or {}).items() if v and k != "text"}  # the notes already hold a text
    working = {"status": "EXTRACTING", "progressMessage": "Working on your answer…"}
    update_job(job_id, **working)
    sfn = boto3.client("stepfunctions")
    try:
        # One execution per question: a double tap gets the same name and the second start is refused.
        sfn.start_execution(
            stateMachineArn=os.environ["STATE_MACHINE_ARN"], name=f"{job_id}-r{turn}",
            input=json.dumps({"jobId": job_id, "ownerId": owner, "sourceType": job["sourceType"], "turn": turn,
                              "reply": {"text": text, "s3Key": key, "values": values}, **inp}))
    except sfn.exceptions.ExecutionAlreadyExists:
        pass
    except Exception:
        update_job(job_id, status="NEEDS_INPUT")
        raise
    return {**job, **working}


def resolve(event, _context):
    """AppSync entry point for this function's fields."""
    field = (event.get("info") or {}).get("fieldName") or event.get("fieldName")
    if field == "replyToImport":
        return reply_to_import(event)
    if field == "answerDraft":
        return answer_draft(event)
    return start_import(event, _context)


# ───────────── Step Functions tasks ─────────────

def _s3_get(key: str, cap: int) -> tuple[bytes, str]:
    obj = boto3.client("s3").get_object(Bucket=os.environ["IMPORT_BUCKET"], Key=key)
    if obj["ContentLength"] > cap:
        raise SourceError("That file is too big.")
    return obj["Body"].read(), obj.get("ContentType") or "application/octet-stream"


def _guess_mime(key: str, mime: str, default: str) -> str:
    if mime and mime != "application/octet-stream" and "/" in mime:
        return mime
    ext = key.rsplit(".", 1)[-1].lower()
    return {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "heic": "image/heic",
            "m4a": "audio/mp4", "mp4": "audio/mp4", "aac": "audio/aac", "mp3": "audio/mpeg", "wav": "audio/wav",
            "ogg": "audio/ogg", "webm": "audio/webm", "3gp": "audio/3gpp"}.get(ext, default)


def _transcribe(key: str, job_id: str) -> str:
    """Amazon Transcribe with language identification (en-IN, hi-IN). Used when the AI can't hear audio."""
    tx = boto3.client("transcribe")
    name = f"supermom-{job_id}"
    tx.start_transcription_job(
        TranscriptionJobName=name, Media={"MediaFileUri": f"s3://{os.environ['IMPORT_BUCKET']}/{key}"},
        IdentifyLanguage=True, LanguageOptions=["en-IN", "hi-IN"], OutputBucketName=os.environ["IMPORT_BUCKET"],
        OutputKey=f"transcripts/{name}.json")
    for _ in range(80):  # up to ~4 minutes
        j = tx.get_transcription_job(TranscriptionJobName=name)["TranscriptionJob"]
        if j["TranscriptionJobStatus"] == "COMPLETED":
            body, _ = _s3_get(f"transcripts/{name}.json", 5 * 1024 * 1024)
            return json.loads(body)["results"]["transcripts"][0]["transcript"]
        if j["TranscriptionJobStatus"] == "FAILED":
            raise SourceError("I couldn't make out the recording. Try again somewhere quieter.")
        time.sleep(3)
    raise SourceError("Transcribing took too long.")


def load_content(event: dict, client) -> sources.Content:
    st, accepts = event["sourceType"], client.accepts
    if st == "YOUTUBE":
        return sources.youtube(event["url"], accepts, sources.from_phone(event.get("text")))
    if st == "ARTICLE":
        return sources.article(event["url"])
    if st == "TEXT":
        return sources.text(event["text"])
    if st == "IMAGE":
        blobs = []
        for k in event["s3Keys"]:
            b, mime = _s3_get(k, MAX_IMAGE_BYTES)
            blobs.append((b, _guess_mime(k, mime, "image/jpeg")))
        return sources.images(blobs)
    if st == "VOICE":
        k = event["s3Keys"][0]
        if "audio" in accepts:
            b, mime = _s3_get(k, MAX_AUDIO_BYTES)
            return sources.voice(b, _guess_mime(k, mime, "audio/mp4"), accepts)
        update_job(event["jobId"], status="TRANSCRIBING", progressMessage="Listening to your recording…")
        return sources.voice(b"", "", accepts, transcribe=lambda: _transcribe(k, event["jobId"]))
    raise SourceError("Unknown import type.")


PROGRESS = {
    "YOUTUBE": "Watching the video…", "ARTICLE": "Reading the page…", "IMAGE": "Reading your photos…",
    "VOICE": "Listening to your recording…", "TEXT": "Reading your recipe…",
}


def step_fetch(event: dict) -> dict:
    """Check the source is readable and collect title/creator. Media is re-read in Extract (payload limits)."""
    update_job(event["jobId"], status="FETCHING", progressMessage=PROGRESS[event["sourceType"]])
    if event["sourceType"] == "ARTICLE":  # fetch now so a dead link fails fast with a clear message
        c = sources.article(event["url"])
        return {**event, "fetched": {"text": c.text, "title": c.title, "creator": c.creator, "url": c.url,
                                     "hint": c.hint}}
    if event["sourceType"] == "YOUTUBE":
        meta = sources.youtube_meta(f"https://www.youtube.com/watch?v={sources.youtube_id(event['url'])}")
        if not meta and not sources.youtube_id(event["url"]):
            raise SourceError("That doesn't look like a YouTube video link.")
        return {**event, "fetched": {"title": meta.get("title"), "creator": meta.get("author_name")}}
    return event


def _content(event: dict, client) -> sources.Content:
    """The source, using what Fetch already read."""
    f = event.get("fetched") or {}
    if event["sourceType"] == "ARTICLE" and f.get("text"):
        return sources.Content(text=f["text"], title=f.get("title"), creator=f.get("creator"), url=f.get("url"),
                               hint=f.get("hint", ""))
    return load_content(event, client)


def agent_on() -> bool:
    return os.environ.get("IMPORT_AGENT", "off").lower() == "on"


def step_extract(event: dict) -> dict:
    _load_secrets()
    client = ai.llm()
    if client is None:
        raise SourceError("Recipe import is switched off right now.")
    if event.get("reply") or agent_on():  # a conversation the agent started is finished by the agent
        return _agent_turn(event, client)
    update_job(event["jobId"], status="EXTRACTING", progressMessage="Writing out the recipe…")
    f = event.get("fetched") or {}
    c = _content(event, client)
    d = drafts.extract(client, c.text, c.media, c.hint)
    log.info(json.dumps({"jobId": event["jobId"], "isRecipe": d.get("isRecipe"),
                         "ingredients": len(d["ingredients"]), "usage": getattr(client, "usage", None)}))
    meta = {"title": c.title, "creator": c.creator or f.get("creator"), "url": c.url or event.get("url")}
    return {"jobId": event["jobId"], "ownerId": event["ownerId"], "sourceType": event["sourceType"],
            "s3Keys": event.get("s3Keys"), "draft": d, "meta": meta, "isRecipe": bool(d.get("isRecipe"))}


def _agent_turn(event: dict, client) -> dict:
    """Extract, done by the agent (services/recipe_agent): its first turn, or the cook's reply to question `turn`.
    The returned isRecipe / asked decide the next state."""
    from services.recipe_agent import agent, session

    job_id, kind = event["jobId"], event["sourceType"]
    reply, audio, text = event.get("reply"), None, None
    if reply:
        s = session.load(job_id, event["turn"])
        text, key = reply.get("text"), reply.get("s3Key")
        if key and "audio" in client.accepts:
            blob, mime = _s3_get(key, MAX_AUDIO_BYTES)
            audio = Media(kind="audio", mime=_guess_mime(key, mime, "audio/mp4"), data=blob)
        elif key:
            heard = _transcribe(key, f"{job_id}-r{event['turn']}")
            text = "\n".join(x for x in (text, heard) if x)
    else:
        s = session.Session(jobId=job_id, sourceType=kind)
    out = agent.run(
        s, client=client, load=lambda: _content(event, client), reply=text, reply_audio=audio,
        values=(reply or {}).get("values"),
        progress=lambda status, message: update_job(
            job_id, status=status, progressMessage=PROGRESS[kind] if status == "FETCHING" else message))
    log.info(json.dumps({"jobId": job_id, "agent": out.trace}))
    o, f = out.outcome, event.get("fetched") or {}
    if o.kind == "ask":
        session.save(s)
        update_job(job_id, status="NEEDS_INPUT", agentMessage=o.message, agentTurn=s.turn,
                   quickReplies=o.quick_replies or [], agentForm=json.dumps(o.form) if o.form else None,
                   progressMessage="Waiting for your answer")
        return {"jobId": job_id, "isRecipe": False, "asked": True}
    base = {"jobId": job_id, "ownerId": event["ownerId"], "sourceType": kind, "s3Keys": event.get("s3Keys")}
    if reply:  # if saving fails, the Catch can still reopen the question
        base |= {"turn": event["turn"], "reply": reply}
    if o.kind == "reject":
        return {**base, "draft": {"reason": o.message}, "isRecipe": False, "asked": False}
    meta = {"title": s.meta.get("title"), "creator": s.meta.get("creator") or f.get("creator"),
            "url": s.meta.get("url") or event.get("url")}
    # agentTurn on the finished job tells the app the questions are done (missingFields then only marks blanks).
    update_job(job_id, agentMessage=o.message or None, agentTurn=s.turn, quickReplies=[], agentForm=None)
    return {**base, "draft": agent.final_draft(s), "meta": meta, "isRecipe": True, "asked": False}


def step_not_recipe(event: dict) -> dict:
    reason = (event.get("draft") or {}).get("reason") or "This doesn't look like a recipe."
    update_job(event["jobId"], status="NOT_A_RECIPE", progressMessage=reason, error=reason)
    return {"jobId": event["jobId"], "status": "NOT_A_RECIPE"}


def _creator(event: dict) -> dict:
    name = (event["draft"].get("creatorName") or (event.get("meta") or {}).get("creator") or "").strip()
    if event["sourceType"] in ("YOUTUBE", "ARTICLE") and name:
        return {"type": "EXTERNAL", "name": name[:80]}
    if event["sourceType"] in ("VOICE", "TEXT", "IMAGE") and name:
        return {"type": "SELF", "name": name[:80]}  # "Mom's rajma": still the user's own recipe, credited
    return {"type": "SELF", "name": "Me"}


def step_save(event: dict) -> dict:
    """Nutrition (F4) + create the draft recipe + mark the job READY."""
    _load_secrets()
    update_job(event["jobId"], status="COMPUTING_NUTRITION", progressMessage="Working out nutrition…")
    src = {"type": event["sourceType"], "importJobId": event["jobId"]}
    if (event.get("meta") or {}).get("url"):
        src["url"] = event["meta"]["url"]
    if event.get("s3Keys"):
        src["s3Keys"] = event["s3Keys"]
    recipe = drafts.to_recipe(event["draft"], owner_id=event["ownerId"], source=src, creator=_creator(event))
    try:
        from services.nutrition.recipe import add_nutrition

        add_nutrition(recipe)
    except Exception as e:  # the draft is still useful without numbers; the app recalculates on save
        log.warning("nutrition failed: %s", e)
    clean = {k: v for k, v in recipe.items() if v is not None}
    created = gql("mutation C($input: CreateRecipeInput!) { createRecipe(input: $input) { id title } }",
                  {"input": clean})["createRecipe"]
    update_job(event["jobId"], status="READY", recipeId=created["id"],
               progressMessage=f"“{created['title']}” is ready to review.")
    return {"jobId": event["jobId"], "status": "READY", "recipeId": created["id"]}


FRIENDLY = "Something went wrong while importing. Try again, or paste the recipe text."


def _ask_again(event: dict, why: str | None) -> bool:
    """A reply couldn't be processed. The recipe so far is safe, so the cook just sends the reply again."""
    from services.recipe_agent import session

    try:
        s = session.load(event["jobId"], event["turn"])
        s.turn += 1
        if s.turn > 20:  # it keeps failing
            return False
        session.save(s)
    except Exception:
        log.exception("could not reopen the question")
        return False
    update_job(event["jobId"], status="NEEDS_INPUT", agentTurn=s.turn, progressMessage="Waiting for your answer",
               agentMessage=why or "Sorry, I had trouble with that. Could you send your answer again?")
    return True


def step_fail(event: dict) -> dict:
    err = event.get("error") or {}  # {"Error", "Cause"} added by the Catch (resultPath $.error)
    cause = err.get("Cause") or ""
    message = FRIENDLY
    try:  # a SourceError raised in a task carries a message meant for the user
        c = json.loads(cause)
        if c.get("errorType") == "SourceError":
            message = c.get("errorMessage") or FRIENDLY
    except (json.JSONDecodeError, TypeError, AttributeError):
        pass
    log.warning("import %s failed: %s", event.get("jobId"), cause[:500])
    if event.get("reply") and _ask_again(event, message if message != FRIENDLY else None):
        return {"jobId": event["jobId"], "status": "NEEDS_INPUT"}
    update_job(event["jobId"], status="FAILED", progressMessage=message, error=message)
    return {"jobId": event["jobId"], "status": "FAILED"}


STEPS = {"fetch": step_fetch, "extract": step_extract, "save": step_save, "notRecipe": step_not_recipe,
         "fail": step_fail}


def step(event, _context):
    """Step Functions task entry point: {"step": "fetch" | "extract" | "save" | "notRecipe" | "fail", ...}."""
    name = event.pop("step")
    state = event.get("input", event)
    return STEPS[name](dict(state))
