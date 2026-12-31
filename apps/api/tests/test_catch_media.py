"""Catch Highlights (services/catch_media.py, routes/media.py)."""

import io
import os
import struct
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import catch_media as cm  # noqa: E402

ME, OTHER = "me@example.com", "other@example.com"


def box(kind: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), kind) + payload


def mp4(seconds: float, moov_first: bool = True, version: int = 0, mdat_bytes: int = 5000) -> bytes:
    ts = 600
    if version == 1:
        mvhd = bytes([1, 0, 0, 0]) + struct.pack(">QQIQ", 0, 0, ts, int(seconds * ts)) + b"\0" * 80
    else:
        mvhd = bytes([0, 0, 0, 0]) + struct.pack(">IIII", 0, 0, ts, int(seconds * ts)) + b"\0" * 80
    moov = box(b"moov", box(b"mvhd", mvhd) + box(b"trak", b"\0" * 40))
    ftyp = box(b"ftyp", b"isom\0\0\0\0isomiso2avc1mp41")
    mdat = box(b"mdat", b"\x11" * mdat_bytes)
    return ftyp + (moov + mdat if moov_first else mdat + moov)


class DurationTests(unittest.TestCase):
    def ranged(self, data: bytes):
        return lambda a, b: data[a:b + 1]

    def test_moov_front_and_back_and_v1(self):
        for blob, want in ((mp4(29.5), 29.5), (mp4(12.0, moov_first=False), 12.0), (mp4(31.2, version=1), 31.2)):
            self.assertAlmostEqual(cm.read_duration(self.ranged(blob), len(blob)), want, places=2)

    def test_garbage(self):
        self.assertIsNone(cm.read_duration(self.ranged(b"not a video at all"), 18))
        self.assertIsNone(cm.read_duration(self.ranged(b""), 0))


class FakeBody(io.BytesIO):
    pass


class FakeS3:
    def __init__(self):
        self.objects = {}
        self.deleted = []

    def head_object(self, Bucket, Key):
        if Key not in self.objects:
            raise KeyError(Key)
        return {"ContentLength": len(self.objects[Key])}

    def get_object(self, Bucket, Key, Range=None):
        data = self.objects[Key]
        if Range:
            a, b = Range.split("=")[1].split("-")
            data = data[int(a):int(b) + 1]
        return {"Body": FakeBody(data)}

    def delete_objects(self, Bucket, Delete):
        for o in Delete["Objects"]:
            self.deleted.append(o["Key"])
            self.objects.pop(o["Key"], None)
        return {}


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"DATABASE_URL": "", "FREE_MODE": "false"})
        self.env.start()
        from app.services import catches
        self.cmod = catches
        self._cpath = catches.CatchStore._sqlite_path
        catches.CatchStore._sqlite_path = lambda _s: os.path.join(self.tmp.name, "c.sqlite3")
        path = os.path.join(self.tmp.name, "m.sqlite3")
        orig_init = cm.MediaStore.__init__
        self.p_store = mock.patch.object(cm.MediaStore, "__init__", lambda s, sqlite_path=None: orig_init(s, path))
        self.p_store.start()
        self.s3 = FakeS3()
        svc = type("Svc", (), {"s3": self.s3, "bucket_name": "b"})
        from app.services import storage
        self.p_svc = mock.patch.object(storage, "StorageService", lambda: svc)
        self.p_svc.start()
        self.p_put = mock.patch.object(storage, "presign_put", lambda key, ct, expires=3600: f"https://put/{key}")
        self.p_put.start()
        self.pro = {ME: True, OTHER: False}
        self.p_pro = mock.patch("app.services.entitlements.is_pro", lambda e: self.pro.get(e.lower(), False))
        self.p_pro.start()
        from fastapi.testclient import TestClient
        from app.main import app
        self.c = TestClient(app)
        store = catches.CatchStore()
        self.catch_id, _ = store.create_or_get(ME, "2026-12-20", "largemouth", 33.6, -83.6,
                                               lake_name="Fox Lake", client_id="cid_media_catch01", lure="jig")
        store.update(self.catch_id, ME, lake_key="cat:fox")

    def tearDown(self):
        for p in (self.p_pro, self.p_put, self.p_svc, self.p_store, self.env):
            p.stop()
        self.cmod.CatchStore._sqlite_path = self._cpath
        self.tmp.cleanup()

    def post(self, path, body, who=ME):
        return self.c.post(path, json={"email": who, "user_id": "u", **body})

    def upload(self, media_id="med_abcdefghijkl01", **kw):
        return self.post("/mobile-auth/media/upload", {"media_id": media_id, "catch_id": self.catch_id,
                                                        "bytes": 1000, "trim_start_s": 3, "trim_end_s": 18, **kw})

    def test_full_flow_and_retry(self):
        r = self.upload()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["upload_url"], "https://put/media/med_abcdefghijkl01.mp4")
        self.assertEqual(self.upload().json()["status"], "pending")        # retry: same clip
        self.s3.objects["media/med_abcdefghijkl01.mp4"] = mp4(15.0)
        self.s3.objects["media/med_abcdefghijkl01.jpg"] = b"\xff\xd8jpg"
        r = self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {})
        self.assertEqual(r.status_code, 200, r.text)
        item = r.json()["item"]
        self.assertEqual((item["status"], item["duration_s"], item["catch_id"]), ("ready", 15.0, self.catch_id))
        self.assertEqual(self.upload().json()["status"], "ready")          # retry after ready: no new upload
        lst = self.post("/mobile-auth/media/list", {"lake_key": "cat:fox"}).json()
        self.assertEqual([i["id"] for i in lst["items"]], ["med_abcdefghijkl01"])
        self.assertEqual(lst["items"][0]["catch"]["lure"], "jig")
        self.assertNotIn("email", lst["items"][0])

    def test_over_30_seconds_is_refused_and_removed(self):
        self.upload()
        self.s3.objects["media/med_abcdefghijkl01.mp4"] = mp4(41.0, moov_first=False)
        r = self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {})
        self.assertEqual(r.status_code, 422)
        self.assertIn("media/med_abcdefghijkl01.mp4", self.s3.deleted)
        self.assertEqual(self.post("/mobile-auth/media/list", {}).json()["items"], [])

    def test_not_uploaded_yet(self):
        self.upload()
        self.assertEqual(self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {}).status_code, 409)

    def test_pro_required_to_add(self):
        self.pro[ME] = False
        r = self.upload()
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["detail"]["code"], "pro_required")

    def test_lapsed_pro_keeps_watching(self):
        self.upload()
        self.s3.objects["media/med_abcdefghijkl01.mp4"] = mp4(10.0)
        self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {})
        self.pro[ME] = False
        self.assertEqual(len(self.post("/mobile-auth/media/list", {}).json()["items"]), 1)

    def test_catch_saved_offline_waits(self):
        r = self.post("/mobile-auth/media/upload", {"media_id": "med_abcdefghijkl02", "catch_client_id": "cid_not_there_yet"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()["detail"]["code"], "catch_not_saved")
        r = self.post("/mobile-auth/media/upload", {"media_id": "med_abcdefghijkl02", "catch_client_id": "cid_media_catch01"})
        self.assertEqual(r.json()["catch_id"], self.catch_id)

    def test_owner_only(self):
        self.upload()
        self.pro[OTHER] = True
        self.assertEqual(self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {}, who=OTHER).status_code, 404)
        self.assertEqual(self.upload().status_code, 200)
        r = self.post("/mobile-auth/media/upload", {"media_id": "med_abcdefghijkl01", "catch_id": self.catch_id}, who=OTHER)
        self.assertEqual(r.status_code, 409)        # someone else's media id
        self.assertEqual(self.post("/mobile-auth/media/med_abcdefghijkl01/delete", {}, who=OTHER).json()["deleted"], False)

    def test_feature_one_per_lake_and_delete_with_catch(self):
        for mid in ("med_abcdefghijkl01", "med_abcdefghijkl03"):
            self.upload(media_id=mid)
            self.s3.objects[f"media/{mid}.mp4"] = mp4(8.0)
            self.post(f"/mobile-auth/media/{mid}/confirm", {})
        self.post("/mobile-auth/media/med_abcdefghijkl01/feature", {"on": True})
        self.post("/mobile-auth/media/med_abcdefghijkl03/feature", {"on": True})
        lst = self.post("/mobile-auth/media/list", {"lake_key": "cat:fox"}).json()
        self.assertEqual(lst["featured_id"], "med_abcdefghijkl03")
        self.assertEqual(sum(i["featured"] for i in lst["items"]), 1)
        r = self.post("/mobile-auth/delete-catch", {"catch_id": self.catch_id})
        self.assertTrue(r.json().get("success"), r.text)
        self.assertEqual(self.post("/mobile-auth/media/list", {}).json()["items"], [])
        self.assertIn("media/med_abcdefghijkl03.mp4", self.s3.deleted)


    # ------------------------------------------------------------ extra photos + cover (Dec 31 2026)
    def photo(self, n: int, who=ME, **kw):
        mid = f"med_photo{n:07d}xx"
        r = self.post("/mobile-auth/media/upload", {"media_id": mid, "catch_id": self.catch_id, "kind": "photo",
                                                     "bytes": 2000, "width": 2048, "height": 1536, **kw}, who=who)
        return mid, r

    def test_extra_photos_are_free_and_capped_at_six(self):
        self.pro[ME] = False
        for n in range(6):
            mid, r = self.photo(n)
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.json()["upload_url"], f"https://put/media/{mid}.photo.jpg")
            self.assertIsNone(r.json()["poster_upload_url"])
        mid, r = self.photo(6)
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()["detail"]["code"], "photo_limit")
        self.assertEqual(self.photo(0)[1].status_code, 200)        # a retry of one already counted is fine

    def test_primary_photo_counts_toward_six(self):
        self.cmod.CatchStore().update(self.catch_id, ME, photo_url="https://example.com/p.jpg")
        for n in range(5):
            self.assertEqual(self.photo(n)[1].status_code, 200)
        self.assertEqual(self.photo(5)[1].status_code, 409)

    def test_photo_confirm_checks_jpeg(self):
        good, _ = self.photo(1)
        self.s3.objects[f"media/{good}.photo.jpg"] = b"\xff\xd8\xff\xe0" + b"\0" * 500
        r = self.post(f"/mobile-auth/media/{good}/confirm", {})
        self.assertEqual(r.status_code, 200, r.text)
        item = r.json()["item"]
        self.assertEqual((item["kind"], item["status"], item["poster_url"]), ("photo", "ready", None))
        bad, _ = self.photo(2)
        self.s3.objects[f"media/{bad}.photo.jpg"] = b"<html>not a photo</html>"
        self.assertEqual(self.post(f"/mobile-auth/media/{bad}/confirm", {}).status_code, 422)
        self.assertIn(f"media/{bad}.photo.jpg", self.s3.deleted)
        self.assertEqual(self.post(f"/mobile-auth/media/{good}/feature", {"on": True}).status_code, 404)   # photos aren't featured

    def test_cover_is_one_item_and_owner_only(self):
        self.upload()
        self.s3.objects["media/med_abcdefghijkl01.mp4"] = mp4(9.0)
        self.post("/mobile-auth/media/med_abcdefghijkl01/confirm", {})
        mid, _ = self.photo(1)
        self.s3.objects[f"media/{mid}.photo.jpg"] = b"\xff\xd8\xff" + b"\0" * 100
        self.post(f"/mobile-auth/media/{mid}/confirm", {})
        cover = lambda: {i["id"]: i["cover"] for i in self.post("/mobile-auth/media/list", {"catch_ids": [self.catch_id]}).json()["items"]}
        self.assertEqual(self.post("/mobile-auth/media/cover", {"catch_id": self.catch_id, "media_id": "med_abcdefghijkl01"}).status_code, 200)
        self.assertEqual(cover(), {"med_abcdefghijkl01": True, mid: False})
        self.post("/mobile-auth/media/cover", {"catch_id": self.catch_id, "media_id": mid})
        self.assertEqual(cover(), {"med_abcdefghijkl01": False, mid: True})
        self.post("/mobile-auth/media/cover", {"catch_id": self.catch_id, "media_id": None})
        self.assertEqual(cover(), {"med_abcdefghijkl01": False, mid: False})
        self.assertEqual(self.post("/mobile-auth/media/cover", {"catch_id": self.catch_id, "media_id": mid}, who=OTHER).status_code, 404)
        self.assertEqual(self.post("/mobile-auth/media/cover", {"catch_id": self.catch_id, "media_id": "med_nothere0000001"}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
