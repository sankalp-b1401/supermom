import base64
import copy
import io
import json
from decimal import Decimal

import urllib.error

import pytest
from boto3.dynamodb.conditions import Attr
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import ClientError
from PIL import Image, ImageChops, ImageDraw

from services.recipe_images import handler as h
from services.recipe_images import render as r
from services.recipe_images.prompt import HERE, VESSELS, dish_of, form_for, vessel_for, words_for

REFUSED = ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")


GREY = (140, 140, 140)
SLOPE = Image.linear_gradient("L")  # a background that is lighter on one side, as the model makes them


def picture(size=1024, kind="plate", back=GREY, shadow=True) -> bytes:
    """What the model sends: a dish on the plain backdrop, with a soft shadow beside it."""
    im = Image.new("RGB", (size, size), back)
    if kind != "none":
        shade = SLOPE.resize((size, size)).point(lambda v: 160 + v * 95 // 255)
        im = Image.merge("RGB", [ImageChops.multiply(c, shade) for c in im.split()])
    d, m = ImageDraw.Draw(im), size // 16
    if kind == "plate":
        for k in range(30 if shadow else 0):
            d.ellipse((m + 30 - k, m + 40 - k, size - m + 30 - k, size - m + 40 - k), fill=tuple(c * (70 + k) // 100 for c in back))
        d.ellipse((m, m, size - m, size - m), fill=(245, 240, 225))
        d.ellipse((m * 3, m * 3, size - m * 3, size - m * 3), fill=(170, 70, 20))
        d.ellipse((size * .45, size * .45, size * .55, size * .55), fill=back)  # grey inside the dish stays
        d.rectangle((2, 2, 14, 14), fill=(20, 160, 30))  # a stray leaf in the corner doesn't
    elif kind == "glass":
        d.rectangle((size * .35, m, size * .65, size - m), fill=(240, 200, 90))
        d.rectangle((size * .40, m * 4, size * .60, size - m * 2), fill=(250, 170, 40))
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def said_no(status, code):
    return urllib.error.HTTPError("u", status, "", {}, io.BytesIO(json.dumps({"success": False, "errors": [{"code": code}]}).encode()))


def holds(c, item) -> bool:
    """Evaluates a boto3 condition the way DynamoDB does."""
    e = c.get_expression()
    op, v = e["operator"], e["values"]
    if op == "AND":
        return holds(v[0], item) and holds(v[1], item)
    if op == "OR":
        return holds(v[0], item) or holds(v[1], item)
    value, found = item, item is not None
    for part in v[0].name.split("."):
        found = found and isinstance(value, dict) and part in value
        value = value[part] if found else None
    return {"attribute_exists": found, "attribute_not_exists": not found, "=": found and len(v) > 1 and value == v[1]}[op]


class Table:
    def __init__(self, *items):
        self.items = {i["id"]: i for i in items}
        self.before = None  # runs once, just before the next write: somebody else's change

    def get_item(self, Key, ConsistentRead=False):
        assert ConsistentRead
        return {"Item": copy.deepcopy(self.items[Key["id"]])} if Key["id"] in self.items else {}

    def update_item(self, Key, UpdateExpression, ConditionExpression, ExpressionAttributeValues):
        if self.before:
            go, self.before = self.before, None
            go()
        item = self.items.get(Key["id"])
        if not holds(ConditionExpression, item):
            raise REFUSED
        for part in UpdateExpression.removeprefix("SET ").split(", "):
            name, value = part.split(" = ")
            item[name] = copy.deepcopy(ExpressionAttributeValues[value])


class S3:
    def __init__(self):
        self.files, self.after, self.fail = {}, None, None

    def put_object(self, Key, Body, Metadata, ContentType, IfNoneMatch, Bucket, CacheControl):
        assert Bucket == "media" and IfNoneMatch == "*" and Key not in self.files and h.KEY.fullmatch(Key)
        if self.fail != "before":
            self.files[Key] = {"Body": Body, "Metadata": Metadata, "ContentType": ContentType, "ContentLength": len(Body)}
        if self.after:
            self.after()
        if self.fail:
            raise TimeoutError

    def head_object(self, Bucket, Key):
        if Key not in self.files:
            raise ClientError({"Error": {"Code": "403"}}, "HeadObject")
        return self.files[Key]

    def delete_object(self, Bucket, Key):
        self.files.pop(Key, None)


def recipe(**changes) -> dict:
    return {"id": "r1", "ownerId": "asha", "title": "Chapati", "status": "SAVED", "photoChoice": "SKIPPED",
            "ingredients": [{"raw": "2 cups atta", "grams": Decimal("240")}], "steps": [{"order": Decimal(1), "text": "Roll and roast"}],
            **changes}


class World:
    def __init__(self, monkeypatch):
        self.s3, self.calls, self.counts, self.during = S3(), [], [], None
        self.table, self.full = Table(recipe()), False
        self.answer = picture()
        for k, v in {"RECIPE_IMAGES": "on", "RECIPE_IMAGE_MODEL": "@cf/some/model", "CLOUDFLARE_ACCOUNT_ID": "acc",
                     "CLOUDFLARE_API_TOKEN": "tok", "MEDIA_BUCKET": "media"}.items():
            monkeypatch.setenv(k, v)
        monkeypatch.setattr(h, "_table", lambda: self.table)
        monkeypatch.setattr(h.boto3, "client", lambda name: self.s3)
        monkeypatch.setattr(h, "load_secrets", lambda: None)
        monkeypatch.setattr(h, "count_use", lambda who, what, limit: self.counts.append((who, limit)) or not self.full)
        monkeypatch.setattr(r, "_open", self.model)
        monkeypatch.setattr(r.time, "sleep", lambda s: None)

    def model(self, req, timeout):
        self.calls.append(req)
        if self.during:
            self.during()
        answer = self.answer.pop(0) if isinstance(self.answer, list) else self.answer
        if isinstance(answer, Exception):
            raise answer
        return io.BytesIO(json.dumps({"success": True, "result": {"image": base64.b64encode(answer).decode()}}).encode())

    @property
    def item(self):
        return self.table.items.get("r1")

    def saved(self, old={"status": "DRAFT"}, new=None):
        """Delivers the change the way the stream does."""
        write = TypeSerializer().serialize
        new = self.item if new is None else new
        change = {"NewImage": {k: write(v) for k, v in new.items()}} if new else {}
        if old:
            change["OldImage"] = {k: write(v) for k, v in old.items()}
        return h.changed({"dynamodb": change})


@pytest.fixture
def world(monkeypatch):
    return World(monkeypatch)


# ───── when a picture is made ─────

@pytest.mark.parametrize("old", [{"status": "DRAFT"}, {}])
def test_skipped_and_saved_makes_one(world, old):
    assert world.saved(old) == "READY"
    key = world.item["imageKey"]
    assert world.item["imageJob"]["status"] == "READY" and world.item["imageJob"]["key"] == key
    assert key.startswith("recipe-photos/generated/v1/") and world.s3.files[key]["Metadata"]["recipe"] == "r1"
    assert len(world.calls) == 1 and world.counts == [("asha", 10), ("everyone", 80)]


@pytest.mark.parametrize("change", [
    {"status": "DRAFT"}, {"photoChoice": "PROVIDED"}, {"photoChoice": None}, {"imageKey": "recipe-photos/asha/mine.jpg"},
    {"imageKey": "sample:kanda-poha"}, {"photoChoice": "PROVIDED", "imageKey": "recipe-photos/asha/mine.jpg"},
])
def test_drafts_photos_and_no_answer_make_none(world, change):
    world.table = Table(recipe(**change))
    assert world.saved() is None and not world.calls and not world.s3.files and "imageJob" not in world.item


def test_an_older_app_that_does_not_say_makes_none(world):
    del world.item["photoChoice"]
    assert world.saved() is None and not world.calls


def test_edits_resaves_and_deletes_make_none(world):
    assert world.saved(old=recipe(title="Roti")) is None  # it was already in the book
    assert world.saved(old=recipe(imageKey="recipe-photos/asha/mine.jpg")) is None  # they removed their photo
    assert world.saved(old=recipe(), new={}) is None
    assert not world.calls


def test_switched_off_makes_none(world, monkeypatch):
    monkeypatch.setenv("RECIPE_IMAGES", "off")
    assert world.saved() is None and not world.calls and "imageJob" not in world.item
    monkeypatch.setenv("RECIPE_IMAGES", "on")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "<value will be resolved during runtime>")  # the secret was never set
    assert world.saved() == "OFF" and not world.calls and "imageJob" not in world.item


def test_the_same_save_delivered_twice_makes_one(world):
    stale = copy.deepcopy(world.item)
    assert [world.saved(), world.saved(new=stale)] == ["READY", "READY"]
    assert len(world.calls) == 1 and len(world.s3.files) == 1


def test_two_runs_at_once_make_one(world):
    item = world.item
    world.table.before = lambda: item.update(imageJob={"id": "other", "status": "GENERATING"})
    assert world.saved() == "CANCELLED" and not world.calls


def test_daily_limit(world):
    world.full = True
    assert world.saved() == "FAILED" and not world.calls and world.item["imageJob"]["reason"] == "daily limit"


# ───── the cook changes something meanwhile ─────

def test_photo_added_before_the_request(world):
    stale = copy.deepcopy(world.item)
    world.item.update(photoChoice="PROVIDED")  # picked, still uploading
    assert world.saved(new=stale) == "CANCELLED" and not world.calls


def test_photo_added_as_the_request_is_ready(world, monkeypatch):
    real = r.form_for
    monkeypatch.setattr(r, "form_for", lambda *a: (world.item.update(photoChoice="PROVIDED"), real(*a))[1])
    assert world.saved() == "CANCELLED" and not world.calls


@pytest.mark.parametrize("change", [{"photoChoice": "PROVIDED"}, {"title": "Puri"}, {"imageKey": "recipe-photos/asha/mine.jpg"}])
def test_changed_while_generating(world, change):
    world.during = lambda: world.item.update(change)
    assert world.saved() == "CANCELLED" and not world.s3.files
    assert world.item.get("imageKey") == change.get("imageKey")


def test_nutrition_written_meanwhile_is_not_an_edit(world):
    def engine():
        world.item.update(dietFlags=["VEGAN"], ingredients=[{"raw": "2 cups atta", "grams": Decimal("250"), "canonicalName": "atta"}])
    world.during = lambda: setattr(world.table, "before", engine)  # lands between our read and our write
    assert world.saved() == "READY"


def test_photo_wins_while_storing(world):
    world.s3.after = lambda: world.item.update(imageKey="recipe-photos/asha/mine.jpg", photoChoice="PROVIDED")
    assert world.saved() == "CANCELLED"
    assert world.item["imageKey"] == "recipe-photos/asha/mine.jpg" and not world.s3.files


def test_deleted_while_generating_or_storing(world):
    world.during = lambda: world.table.items.clear()
    assert world.saved() == "CANCELLED" and not world.s3.files
    world.during, world.table = None, Table(recipe())
    world.s3.after = lambda: world.table.items.clear()
    assert world.saved() == "CANCELLED" and not world.s3.files and not world.table.items


# ───── failures ─────

@pytest.mark.parametrize("error", [TimeoutError(), b"not a picture", picture(kind="none"), said_no(403, 10000), said_no(429, 3036)])
def test_a_failed_request_is_never_repeated(world, error):
    world.answer = error
    assert world.saved() == "FAILED" and world.saved() == "FAILED"
    assert len(world.calls) == 1 and not world.item.get("imageKey") and world.item["status"] == "SAVED"


def test_a_busy_model_is_asked_again(world):
    world.answer = [said_no(429, 3040), said_no(429, 3040), picture()]
    assert world.saved() == "READY" and len(world.calls) == 3


def test_busy_all_along_or_changed_while_waiting(world):
    world.answer = [said_no(429, 3040) for _ in range(3)]
    assert world.saved() == "FAILED" and len(world.calls) == 3 and world.item["imageJob"]["reason"] == "Refused 3040"
    world.table, world.calls = Table(recipe()), []
    world.answer, world.during = [said_no(429, 3040)], lambda: world.item.update(photoChoice="PROVIDED")
    assert world.saved() == "CANCELLED" and len(world.calls) == 1


def test_stopped_half_way_is_not_repeated(world):
    world.item["imageJob"] = {"id": "x", "key": "k", "of": "o", "status": "GENERATING"}
    assert world.saved() == "FAILED" and not world.calls


def test_stored_but_the_answer_was_lost(world):
    world.s3.fail = "after"
    with pytest.raises(h.Unresolved):
        world.saved()
    assert world.item["imageJob"]["status"] == "UNRESOLVED" and not world.item.get("imageKey")
    assert world.saved() == "READY" and world.item["imageKey"] in world.s3.files and len(world.calls) == 1


def test_edited_before_the_second_look(world):
    world.s3.fail = "after"
    with pytest.raises(h.Unresolved):
        world.saved()
    world.item["title"] = "Puri"
    assert world.saved() == "CANCELLED" and not world.s3.files and not world.item.get("imageKey")


def test_storage_refused(world):
    world.s3.fail = "before"
    for _ in range(2):
        with pytest.raises(h.Unresolved):
            world.saved()
    assert not world.item.get("imageKey") and len(world.calls) == 1


# ───── removing old files ─────

def test_a_replaced_or_deleted_picture_is_removed(world, monkeypatch):
    monkeypatch.setenv("RECIPE_IMAGES", "off")
    for new in ({"imageKey": "recipe-photos/asha/mine.jpg"}, None):
        key = h.PREFIX + "a" * 32 + ".webp"
        old = recipe(imageKey=key, imageJob={"id": "a" * 32, "key": key, "status": "READY"})
        world.s3.files[key] = {}
        world.table = Table({**old, **new}) if new else Table()
        assert world.saved(old=old, new=world.item or {}) == "REMOVED" and not world.s3.files


def test_only_its_own_picture_can_be_removed(world):
    theirs = h.PREFIX + "b" * 32 + ".webp"
    world.s3.files[theirs] = {}
    for old in (recipe(imageKey=theirs), recipe(imageKey=theirs, imageJob={"key": h.PREFIX + "a" * 32 + ".webp"}),
                recipe(imageKey="recipe-photos/asha/x.jpg", imageJob={"key": "recipe-photos/asha/x.jpg"})):
        assert world.saved(old=old, new={}) is None
    assert theirs in world.s3.files
    with pytest.raises(ValueError):
        h._where("recipe-photos/asha/x.jpg")


# ───── the request and the file ─────

def test_only_the_dish_is_sent(world):
    world.table = Table(recipe(title="Chai www.x.in/p", notes="NOTES", creator={"name": "NANI"}, description="FAMILY",
                               source={"url": "https://src.example"}, steps=[{"order": 1, "text": "Call +91 98765 43210"}],
                               ingredients=[{"raw": "2 cups doodh", "name": "doodh", "canonicalName": "milk, whole"}, {"raw": "salt", "name": "salt"}]))
    assert world.saved() == "READY"
    call = world.calls[0]
    body = call.data.decode("latin1")
    for secret in ("NOTES", "NANI", "FAMILY", "example", "98765", "asha", "www", "r1", "tok", "salt", "doodh"):
        assert secret not in body
    assert "Cooked with milk." in body and VESSELS["cup"] in body and "image" not in body.split("Realistic")[0]
    assert call.full_url == "https://api.cloudflare.com/client/v4/accounts/acc/ai/run/@cf/some/model"
    assert call.get_header("Authorization") == "Bearer tok"


def test_it_has_nothing_to_do_with_gemini(world, monkeypatch):
    """Its own key, host and counter: pictures can't use up the limits of the chat, imports, nutrition or translations."""
    monkeypatch.setenv("GEMINI_API_KEY", "GEMINIKEY")
    world.saved()
    assert "google" not in world.calls[0].full_url and "GEMINIKEY" not in str(world.calls[0].headers)
    backend = (HERE.parents[1] / "amplify" / "backend.ts").read_text(encoding="utf-8")
    assert "recipeImages.addEnvironment('GEMINI" not in backend and "recipeImages.addEnvironment('AI_" not in backend


def test_the_form():
    form = form_for(recipe())
    assert (form["width"], form["height"]) == ("1024", "1024") and form["prompt"].startswith("Realistic professional food photograph of Chapati")
    body, kind = r._multipart(form)
    assert body.count(kind.split("boundary=")[1].encode()) == len(form) + 1 and form["prompt"].encode() in body
    assert all(v.startswith(("seen", "in one")) for v in VESSELS.values())
    assert "pourable" in words_for(recipe(title="Dal Tadka")) and "pourable" not in words_for(recipe(title="Dal Makhani")) + words_for(recipe(title="Dalia"))
    assert len(words_for(recipe(title="x" * 400, ingredients=[{"name": f"thing {i}"} for i in range(60)]))) < 1200
    with pytest.raises(ValueError):
        dish_of({"title": "https://only.a.link"})


@pytest.mark.parametrize("name, vessel", [
    ("Chappati", "round_plate"), ("Masala Chai", "cup"), ("Cold coffee", "glass"), ("Rajma chawal", "combination"),
    ("Mango lassi", "glass"), ("Mysore masala dosa", "oval_plate"), ("Aloo paratha", "round_plate"), ("पोहे", "shallow_bowl"),
    ("Biryani", "shallow_bowl"), ("Butter chicken", "auto"), ("Paneer Bhurji", "shallow_bowl"), ("Moong dal chilla", "round_plate"),
    ("Moong dal halwa", "dessert_bowl"), ("Steak", "auto"),
])
def test_vessel(name, vessel):
    assert vessel_for(name) == vessel


@pytest.mark.parametrize("back", [GREY, (120, 135, 150), (170, 165, 160)])
def test_a_plate_is_cut_out_and_fills_the_frame(back):
    plate = Image.open(io.BytesIO(r.tidy(picture(back=back))))
    assert plate.format == "WEBP" and plate.mode == "RGBA" and plate.width == plate.height <= 1024
    alpha, side = plate.getchannel("A"), plate.width
    box = alpha.getbbox()
    assert box[0] < 14 and box[1] < 14 and box[2] > side - 14 and box[3] > side - 14
    assert all(alpha.getpixel(c) == 0 for c in ((4, 4), (side - 5, 4), (4, side - 5), (side - 5, side - 5)))
    assert alpha.getpixel((side // 2, side // 2)) == 255  # something grey in the middle of the food is food


def test_a_glass_fits_inside_the_round_frame():
    glass = Image.open(io.BytesIO(r.tidy(picture(kind="glass"), "glass"))).getchannel("A")
    side = glass.width
    assert all((x - side / 2) ** 2 + (y - side / 2) ** 2 <= (side / 2 + 4) ** 2
               for x in range(0, side, 4) for y in range(0, side, 4) if glass.getpixel((x, y)) > 40)


def test_a_background_it_cannot_tell_apart_is_left():
    assert Image.open(io.BytesIO(r.tidy(picture(back=(252, 252, 250), shadow=False)))).mode == "RGB"


def test_unusable_answers():
    for reply in ({}, {"success": False, "result": {"image": "aaaa"}}, {"result": {"image": ""}}, {"result": None}):
        with pytest.raises(ValueError):
            r.picture_in(reply)
    for raw in (b"", picture(size=256), picture(kind="none")):
        with pytest.raises(ValueError):
            r.tidy(raw)


def test_the_update_dynamodb_receives():
    """The fake table reads conditions as objects. Here boto3 writes the real request; only sending it is replaced."""
    import boto3
    from botocore.awsrequest import AWSResponse

    table = boto3.resource("dynamodb", region_name="ap-south-1", aws_access_key_id="x", aws_secret_access_key="x").Table("t")
    sent = []

    def answer(request, **_):
        sent.append(json.loads(request.body))
        out = AWSResponse(request.url, 200, {}, None)
        out._content = b"{}"
        return out

    table.meta.client.meta.events.register("before-send.dynamodb.UpdateItem", answer)
    job = {"id": "x", "key": "k", "of": "o", "status": "PUTTING", "at": 1}
    assert h._update(table, "r1", h._wanted() & Attr("imageJob.id").eq("x"), job, "k") is True
    body = sent[0]
    assert body["UpdateExpression"] == "SET imageJob = :job, imageKey = :key" and body["ExpressionAttributeValues"][":key"] == {"S": "k"}
    names, values = body["ExpressionAttributeNames"], body["ExpressionAttributeValues"]
    assert {"id", "status", "photoChoice", "imageKey", "imageJob"} <= set(names.values()) and {"NULL": True} in values.values()
    assert all(n in body["ConditionExpression"] for n in names)
