"""F3 importer: offline tests (no network except where marked, no AI)."""

import json

import pytest

from services.importer import draft as drafts
from services.importer import pipeline, sources
from services.importer.sources import SourceError
from services.shared.llm import FakeLlm

PAGE = """<html><head><meta property="og:title" content="Best Rajma"><meta property="og:site_name" content="Desi Blog">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":"x"},
{"@type":"Recipe","name":"Rajma Masala","author":{"@type":"Person","name":"Asha"},"recipeYield":"4 servings",
"recipeIngredient":["1 cup rajma","2 onions"],"recipeInstructions":[{"@type":"HowToSection","name":"Cook",
"itemListElement":[{"@type":"HowToStep","text":"Soak rajma overnight."},{"@type":"HowToStep","text":"Pressure cook."}]}]}]}
</script></head><body><p>My grandmother's story...</p></body></html>"""


def test_youtube_ids():
    for u in ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "https://youtu.be/dQw4w9WgXcQ?si=abc",
              "https://youtube.com/shorts/dQw4w9WgXcQ", "https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ"]:
        assert sources.youtube_id(u) == "dQw4w9WgXcQ"
    assert sources.youtube_id("https://example.com/watch?v=1") is None


def test_first_url_from_shared_text():
    assert sources.first_url("Try this! https://youtu.be/dQw4w9WgXcQ.") == "https://youtu.be/dQw4w9WgXcQ"


def test_json_ld_recipe_in_graph():
    r = sources.recipe_json_ld(PAGE)
    assert r and r["name"] == "Rajma Masala"
    c = sources._compact_recipe(r)
    assert c["author"] == "Asha" and c["recipeInstructions"] == ["[Cook]", "Soak rajma overnight.", "Pressure cook."]


@pytest.mark.parametrize("url", ["http://127.0.0.1/x", "http://localhost/", "http://169.254.169.254/latest/meta-data",
                                 "http://10.0.0.5/", "file:///etc/passwd", "ftp://example.com/"])
def test_ssrf_guard_blocks_private(url):
    with pytest.raises(SourceError):
        sources._check_host(url)


def test_validate_links_and_text():
    assert pipeline.validate({"sourceType": "TEXT", "text": "look https://youtu.be/dQw4w9WgXcQ"}) == {
        "sourceType": "YOUTUBE", "url": "https://youtu.be/dQw4w9WgXcQ"}
    assert pipeline.validate({"sourceType": "ARTICLE", "url": "https://x.com/rajma"})["sourceType"] == "ARTICLE"
    long_text = "Rajma: 1 cup rajma, 2 onions. Soak overnight then pressure cook with spices for six whistles."
    assert pipeline.validate({"sourceType": "TEXT", "text": long_text})["sourceType"] == "TEXT"
    with pytest.raises(ValueError):
        pipeline.validate({"sourceType": "TEXT", "text": "hi"})
    with pytest.raises(ValueError):
        pipeline.validate({"sourceType": "IMAGE", "s3Keys": ["private/x.jpg"]})
    with pytest.raises(ValueError):
        pipeline.validate({"sourceType": "IMAGE", "s3Keys": [f"imports/a/{i}.jpg" for i in range(5)]})


ANSWER = {"isRecipe": True, "title": "Rajma", "servings": None, "course": ["Lunch", "Brunch"],
          "ingredients": [{"raw": "1 cup rajma", "name": "rajma", "canonicalName": "kidney beans", "quantity": 1,
                           "unit": "CUP"}, {"raw": " ", "name": "x"},
                          {"raw": "Salt to taste", "name": "namak", "unit": "SPOON"}],
          "steps": [{"text": "Soak overnight.", "resource": "NONE", "handsOn": False, "durationMin": 480},
                    {"text": "Pressure cook.", "resource": "STOVE", "handsOn": False}],
          "missingFields": ["How much rajma do you use?"], "creatorName": "Mom"}


def test_extract_cleans_answer():
    fake = FakeLlm(default=ANSWER)
    d = drafts.extract(fake, "rajma recipe text")
    assert "<content>" in fake.calls[0]
    assert len(d["ingredients"]) == 2 and d["ingredients"][1]["unit"] is None
    assert d["steps"][1]["resource"] == "NONE" and d["course"] == ["Lunch"]


def test_to_recipe_defaults_servings_and_flags_it():
    d = drafts.clean(ANSWER)
    r = drafts.to_recipe(d, owner_id="u1", source={"type": "TEXT"}, creator={"type": "SELF", "name": "Mom"})
    assert r["status"] == "DRAFT" and r["servings"] == 2
    assert r["missingFields"][0] == drafts.SERVINGS_QUESTION
    assert r["steps"][0] == {"order": 1, "text": "Soak overnight.", "durationMin": 480, "resource": "NONE",
                             "handsOn": False}


def test_not_a_recipe_when_no_ingredients():
    d = drafts.clean({"isRecipe": True, "title": "Vlog", "ingredients": [], "steps": [], "missingFields": []})
    assert d["isRecipe"] is False and d["reason"]


def test_fail_step_passes_user_messages(monkeypatch):
    seen = {}
    monkeypatch.setattr(pipeline, "update_job", lambda jid, **f: seen.update(f))
    cause = json.dumps({"errorType": "SourceError", "errorMessage": "That website took too long to answer."})
    pipeline.step_fail({"jobId": "j1", "error": {"Error": "SourceError", "Cause": cause}})
    assert seen["status"] == "FAILED" and seen["error"] == "That website took too long to answer."
    pipeline.step_fail({"jobId": "j1", "error": {"Error": "KeyError", "Cause": "{}"}})
    assert seen["error"] == pipeline.FRIENDLY


def test_link_key_matches_same_recipe():
    k = pipeline.link_key
    assert k("https://youtu.be/dQw4w9WgXcQ?si=x") == k("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5")
    assert k("https://www.site.com/rajma/?utm_source=wa") == k("https://site.com/rajma")
    assert k("https://site.com/rajma?page=2") != k("https://site.com/rajma")


def test_duplicate_link_returns_existing_recipe(monkeypatch):
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    calls = []

    def fake_gql(q, v):
        calls.append(q)
        if "recipesByOwner" in q:
            return {"recipesByOwner": {"items": [{"id": "r9", "title": "Rajma", "createdAt": now,
                                                   "source": {"url": "https://youtu.be/dQw4w9WgXcQ"}}],
                                       "nextToken": None}}
        raise AssertionError("no job should be created")

    monkeypatch.setattr(pipeline, "gql", fake_gql)
    monkeypatch.setattr(pipeline, "_load_secrets", lambda: None)
    ev = {"identity": {"sub": "u1"}, "arguments": {"sourceType": "YOUTUBE",
                                                   "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}}
    out = pipeline.start_import(ev, None)
    assert out["id"] == "duplicate-r9" and out["recipeId"] == "r9" and "Rajma" in out["progressMessage"]


BHINDI = {"id": "r1", "ownerId": "u1", "title": "Masala Bhindi", "servings": 2, "status": "DRAFT",
          "missingFields": ["How many people does this serve?", "How much bhindi do you use?"],
          "ingredients": [{"raw": "bhindi, cut into 1-inch pieces", "name": "bhindi", "grams": 0, "foodItemId": "x"},
                          {"raw": "3 tbsp oil", "quantity": 3, "unit": "TBSP", "grams": 40, "foodItemId": "oil"}],
          "steps": [{"order": 1, "text": "Cook bhindi.", "durationMin": 10}]}


def test_answer_apply_amount_clears_match_and_question():
    from services.importer import answer
    out = {"answered": True, "reply": "Got it, 500 g bhindi.",
           "ingredients": [{"index": 0, "raw": "500 g bhindi, cut into 1-inch pieces", "quantity": 500, "unit": "G"}]}
    changes, ok = answer.apply(BHINDI, out, "How much bhindi do you use?")
    assert ok and changes["missingFields"] == ["How many people does this serve?"]
    line = changes["ingredients"][0]
    assert line["raw"].startswith("500 g") and line["quantity"] == 500 and "foodItemId" not in line
    assert changes["ingredients"][1]["foodItemId"] == "oil"  # untouched lines keep their match
    assert BHINDI["ingredients"][0]["foodItemId"] == "x"  # the original isn't mutated


def test_answer_apply_unanswered_changes_nothing():
    from services.importer import answer
    changes, ok = answer.apply(BHINDI, {"answered": False, "reply": "Sorry?"}, "How many people does this serve?")
    assert not ok and changes == {}


def test_answer_draft_checks_owner(monkeypatch):
    monkeypatch.setattr(pipeline, "_load_secrets", lambda: None)
    monkeypatch.setattr(pipeline, "gql", lambda q, v: {"getRecipe": {**BHINDI, "ownerId": "someone-else"}})
    with pytest.raises(ValueError):
        pipeline.answer_draft({"identity": {"sub": "u1"}, "arguments": {
            "recipeId": "r1", "question": "How many people does this serve?", "answer": "4"}})


WATCH = ('{"captions":{"captionTracks":[{"baseUrl":"https://yt/en","name":{"runs":[{"text":"English"}]},"languageCode":"en"},'
         '{"baseUrl":"https://yt/hi","languageCode":"hi","kind":"asr"}],'
         '"x":{"audioTrack":{"displayName":"English (US)","id":"en-US.10","audioIsDefault":false,"isAutoDubbed":true}},'
         '"y":{"audioTrack":{"displayName":"Hindi original","id":"hi.4","audioIsDefault":true}}},'
         '"shortDescription":"Serves: 4\\n2 cups Rajma\\nKnives - https://amzn.to/x\\n*****\\n#rajma #food"}')


def test_a_video_comes_with_its_description_and_own_language(monkeypatch):
    monkeypatch.setattr(sources, "youtube_meta", lambda url: {"title": "Rajma", "author_name": "Chef"})
    monkeypatch.setattr(sources, "fetch", lambda url, timeout=5: (url, WATCH))
    c = sources.youtube("https://youtu.be/dQw4w9WgXcQ", frozenset({"youtube"}))
    assert c.language == "Hinglish" and c.media
    assert c.text.endswith("Description:\nServes: 4\n2 cups Rajma")


def test_a_video_whose_page_is_refused_is_still_watched(monkeypatch):
    def refuse(url, timeout=5):
        raise sources.SourceError("no")
    monkeypatch.setattr(sources, "fetch", refuse)
    c = sources.youtube("https://youtu.be/dQw4w9WgXcQ", frozenset({"youtube"}))
    assert c.language is None and c.media and "Description" not in c.text


def test_typed_captions_dont_tell_the_language():
    assert sources.youtube_language('"captionTracks":[{"languageCode":"en","name":{"runs":[]}}]') is None
    assert sources.youtube_language('"captionTracks":[{"languageCode":"hi","kind":"asr"}]') == "Hinglish"


def test_the_phone_sends_what_the_server_cant_read(monkeypatch):
    def refuse(url, timeout=5):
        raise AssertionError("no need to fetch the page")
    monkeypatch.setattr(sources, "fetch", refuse)
    monkeypatch.setattr(sources, "youtube_meta", lambda url: {})
    sent = json.dumps({"description": "Onions-half\nhttps://x.y", "language": "hi"})
    inp = pipeline.validate({"sourceType": "YOUTUBE", "url": "https://youtu.be/dQw4w9WgXcQ", "text": sent})
    c = pipeline.load_content(inp, type("C", (), {"accepts": frozenset({"youtube"})}))
    assert c.language == "Hinglish" and c.text.endswith("Onions-half") and "channel's own" in c.hint


@pytest.mark.parametrize("text", [None, "", "Look at this https://youtu.be/dQw4w9WgXcQ", "[1]", '"x"', '{"language": ""}'])
def test_other_words_with_a_video_link_are_dropped(text):
    assert pipeline.validate({"sourceType": "YOUTUBE", "url": "https://youtu.be/dQw4w9WgXcQ", "text": text}) == {
        "sourceType": "YOUTUBE", "url": "https://youtu.be/dQw4w9WgXcQ"}


def test_a_description_is_found_in_a_page_without_its_player():
    page = r"""x = '\x7b\x22attributedDescriptionBodyText\x22:\x7b\x22content\x22:\x22Say \\\x22hi\\\x22\\nOnions-half\x22,\x22a\x22:1'"""
    assert sources.youtube_description(page) == 'Say "hi"\nOnions-half'


def test_a_hindi_title_tells_the_language_when_the_page_cant(monkeypatch):
    monkeypatch.setattr(sources, "youtube_page", lambda vid: "")
    monkeypatch.setattr(sources, "youtube_meta", lambda url: {"title": "Rajma | राजमा"})
    assert sources.youtube("https://youtu.be/dQw4w9WgXcQ", frozenset({"youtube"})).language == "Hinglish"
