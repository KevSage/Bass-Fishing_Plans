"""Private media (services/storage.py): photos are stored by their stable name and handed
out as signed, expiring links that stay the same all day."""

import io
import os
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from unittest import mock
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import storage  # noqa: E402

ENV = {"R2_ACCOUNT_ID": "acct123", "R2_ACCESS_KEY_ID": "AKIDEXAMPLE", "R2_SECRET_ACCESS_KEY": "secretKEY/abc",
       "R2_BUCKET_NAME": "bass-photos"}
PUB = storage.PUBLIC_DOMAIN + "/catches/0123abcd.jpg"
ME = "me@example.com"


class SignerTests(unittest.TestCase):
    def test_matches_botocore(self):
        import boto3
        import botocore.auth
        from botocore.config import Config
        at = datetime(2026, 12, 28, 0, 0, 0, tzinfo=timezone.utc)
        s3 = boto3.client("s3", endpoint_url="https://acct123.r2.cloudflarestorage.com", region_name="auto",
                          aws_access_key_id="AKIDEXAMPLE", aws_secret_access_key="secretKEY/abc",
                          config=Config(signature_version="s3v4", s3={"addressing_style": "path"}))
        with mock.patch.object(botocore.auth, "get_current_datetime", return_value=at.replace(tzinfo=None)):
            theirs = s3.generate_presigned_url("get_object", Params={"Bucket": "bass-photos", "Key": "catches/0123abcd.jpg"},
                                               ExpiresIn=storage.SIGNED_TTL_S)
        mine = storage.presign_get("acct123", "bass-photos", "catches/0123abcd.jpg", "AKIDEXAMPLE", "secretKEY/abc", at)
        a, b = urlsplit(theirs), urlsplit(mine)
        self.assertEqual((a.netloc, a.path), (b.netloc, b.path))
        self.assertEqual(parse_qs(a.query), parse_qs(b.query))

    def test_same_link_all_day_and_expiring(self):
        with mock.patch.dict(os.environ, ENV):
            morning = storage.signed_media_url(PUB, datetime(2026, 12, 28, 6, 0, tzinfo=timezone.utc))
            night = storage.signed_media_url(PUB, datetime(2026, 12, 28, 23, 59, tzinfo=timezone.utc))
            tomorrow = storage.signed_media_url(PUB, datetime(2026, 12, 29, 0, 1, tzinfo=timezone.utc))
        self.assertEqual(morning, night)
        self.assertNotEqual(morning, tomorrow)
        q = parse_qs(urlsplit(morning).query)
        self.assertEqual(q["X-Amz-Date"], ["20261228T000000Z"])
        self.assertEqual(q["X-Amz-Expires"], [str(7 * 24 * 3600)])
        self.assertTrue(morning.startswith("https://acct123.r2.cloudflarestorage.com/bass-photos/catches/0123abcd.jpg?"))

    def test_only_our_photos_and_no_credentials(self):
        with mock.patch.dict(os.environ, ENV):
            for other in (None, "", "data:image/jpeg;base64,xx", "https://example.com/a.jpg",
                          storage.PUBLIC_DOMAIN + "/other/a.jpg", storage.PUBLIC_DOMAIN + "/catches/../x.jpg"):
                self.assertEqual(storage.signed_media_url(other), other)
        with mock.patch.dict(os.environ, {k: "" for k in ENV}):
            self.assertEqual(storage.signed_media_url(PUB), PUB)   # local development


class CanonicalTests(unittest.TestCase):
    def test_round_trip(self):
        with mock.patch.dict(os.environ, ENV):
            signed = storage.signed_media_url(PUB)
            self.assertEqual(storage.photo_key(signed), "catches/0123abcd.jpg")
            self.assertEqual(storage.canonical_photo_url(signed), PUB)
            self.assertEqual(storage.canonical_photo_url(PUB), PUB)
            vhost = "https://bass-photos.acct123.r2.cloudflarestorage.com/catches/0123abcd.jpg?X-Amz-Signature=x"
            self.assertEqual(storage.canonical_photo_url(vhost), PUB)
            self.assertEqual(storage.canonical_photo_url("https://example.com/p.jpg"), "https://example.com/p.jpg")

    def test_sign_media_nested(self):
        with mock.patch.dict(os.environ, ENV):
            out = storage.sign_media({"trips": [{"cover_photo_url": PUB, "biggest": {"photo_url": PUB}, "lure": "jig"}],
                                      "photo_url": None})
        self.assertIn("X-Amz-Signature", out["trips"][0]["cover_photo_url"])
        self.assertIn("X-Amz-Signature", out["trips"][0]["biggest"]["photo_url"])
        self.assertEqual(out["trips"][0]["lure"], "jig")
        self.assertIsNone(out["photo_url"])


class StoreTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches
        self.mod = catches
        self._orig = catches.CatchStore._sqlite_path
        catches.CatchStore._sqlite_path = lambda _s: os.path.join(self.tmp.name, "c.sqlite3")

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_signed_links_sent_back_are_stored_by_name(self):
        with mock.patch.dict(os.environ, ENV):
            store = self.mod.CatchStore()
            signed = storage.signed_media_url(PUB)
            cid, _ = store.create_or_get(ME, "2026-12-20", "largemouth", 33.6, -83.6, photo_url=signed, client_id="cid_media_00001")
            self.assertEqual(store.get(cid, ME).photo_url, PUB)
            store.update(cid, ME, photo_url=storage.signed_media_url(PUB, datetime(2027, 1, 2, tzinfo=timezone.utc)))
            self.assertEqual(store.get(cid, ME).photo_url, PUB)


class ExportTests(unittest.TestCase):
    def test_photos_copied_into_the_zip(self):
        from app.services import data_export as dx
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        with sqlite3.connect(os.path.join(tmp.name, "catches.sqlite3")) as c:
            c.execute("CREATE TABLE catches (id TEXT, email TEXT, date TEXT, time TEXT, species TEXT, lure TEXT, "
                      "lake_name TEXT, lat REAL, lng REAL, photo_url TEXT)")
            c.execute("INSERT INTO catches VALUES ('c1', ?, '2026-12-20', '07:10', 'largemouth', 'jig', 'Fox', 33.6, -83.6, ?)", (ME, PUB))
            c.execute("INSERT INTO catches VALUES ('c2', ?, '2026-12-21', '07:10', 'largemouth', 'jig', 'Fox', 33.6, -83.6, ?)",
                      (ME, storage.PUBLIC_DOMAIN + "/catches/missing.jpg"))

        class FakeS3:
            def get_object(self, Bucket, Key):
                if Key == "catches/missing.jpg":
                    raise KeyError(Key)
                return {"Body": io.BytesIO(b"\xff\xd8JPEGDATA")}

        class FakeSvc:
            def __init__(self):
                self.s3, self.bucket_name = FakeS3(), "bass-photos"

        prev = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        try:
            with mock.patch.dict(os.environ, ENV), mock.patch.object(storage, "StorageService", FakeSvc):
                z = zipfile.ZipFile(io.BytesIO(dx.build_zip(ME, data_dir=tmp.name)))
        finally:
            if prev is None:
                os.environ.pop("DATABASE_URL", None)
            else:
                os.environ["DATABASE_URL"] = prev
        self.assertEqual(z.read("photos/0123abcd.jpg"), b"\xff\xd8JPEGDATA")
        csv_text = z.read("catches.csv").decode()
        self.assertIn("photos/0123abcd.jpg", csv_text)
        self.assertIn("X-Amz-Signature", csv_text)          # links left in files are private ones
        self.assertNotIn(PUB + ",", csv_text)               # never the public address


if __name__ == "__main__":
    unittest.main()
