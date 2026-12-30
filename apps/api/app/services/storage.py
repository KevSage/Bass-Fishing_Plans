# apps/api/app/services/storage.py
import os
import boto3
from botocore.config import Config

class StorageService:
    def __init__(self):
        self.account_id = os.getenv("R2_ACCOUNT_ID")
        self.access_key = os.getenv("R2_ACCESS_KEY_ID")
        self.secret_key = os.getenv("R2_SECRET_ACCESS_KEY")
        self.bucket_name = os.getenv("R2_BUCKET_NAME")

        if not all([self.account_id, self.access_key, self.secret_key, self.bucket_name]):
            print("Warning: R2 credentials missing. Uploads will fail.")
            self.s3 = None
            return

        self.s3 = boto3.client(
            "s3",
            endpoint_url=f"https://{self.account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=self.access_key,
            aws_secret_access_key=self.secret_key,
            config=Config(signature_version="s3v4"),
        )

    def generate_presigned_url(self, file_name: str, content_type: str) -> dict:
        if not self.s3:
            raise Exception("Storage service not configured")

        try:
            # Generate unique key to prevent overwrites
            import uuid
            ext = file_name.split(".")[-1] if "." in file_name else "jpg"
            object_key = f"catches/{uuid.uuid4().hex}.{ext}"

            # Generate the URL
            url = self.s3.generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": self.bucket_name,
                    "Key": object_key,
                    "ContentType": content_type,
                },
                ExpiresIn=3600,
            )

            # Return the URL to upload TO, and the final URL to read FROM
            # Note: You might need a custom domain or public R2 dev URL for 'public_url'
            # For now, we assume you enabled "R2.dev subdomain" or custom domain
            # If standard R2.dev: https://pub-<hash>.r2.dev/<key>
            
            # TODO: Set PUBLIC_ASSET_URL in env once you enable public access on bucket
            public_domain = "https://pub-38aebb6da3bb4165b25bbe7fe18cec25.r2.dev" 
            
            # If you want to keep using env vars later, use this instead:
            # public_domain = os.getenv("R2_PUBLIC_DOMAIN", "https://photos.bassclarity.com")
            
            final_url = f"{public_domain}/{object_key}"

            # public_url is what the app saves with the catch (the photo's stable name);
            # view_url is a private, expiring link to show it (the bucket isn't public).
            return {"upload_url": url, "public_url": final_url, "key": object_key,
                    "view_url": signed_media_url(final_url)}

        except Exception as e:
            print(f"Error generating presigned URL: {e}")
            return None

# ---------------------------------------------------------------------------
# Inline photos -> object storage
#
# Every catch photo ended up inline in catches.photo_url as a base64 data URL
# (~1 MB each): the app's direct upload to R2 was rejected by the bucket's CORS
# rules (only http://localhost:5173 was allowed), and the form then saved the
# base64 preview instead. The catch list grew to ~80 MB for one user.
# The server now stores such photos in R2 itself and keeps only the URL, for
# every app version. POST /admin/migrate-inline-photos converts existing rows.
# ---------------------------------------------------------------------------
PUBLIC_DOMAIN = "https://pub-38aebb6da3bb4165b25bbe7fe18cec25.r2.dev"
MAX_INLINE_BYTES = 15 * 1024 * 1024


def externalize_photo(photo_url):
    """data:image/... URL -> uploaded R2 public URL. Anything else (or any failure) unchanged."""
    if not isinstance(photo_url, str) or not photo_url.startswith("data:image/"):
        return photo_url
    try:
        import base64
        import uuid
        header, _, b64 = photo_url.partition(",")
        content_type = header[5:].split(";")[0] or "image/jpeg"
        data = base64.b64decode(b64)
        if not data or len(data) > MAX_INLINE_BYTES:
            return photo_url
        svc = StorageService()
        if not svc.s3:
            return photo_url
        ext = {"image/png": "png", "image/heic": "heic", "image/webp": "webp"}.get(content_type, "jpg")
        key = f"catches/{uuid.uuid4().hex}.{ext}"
        svc.s3.put_object(Bucket=svc.bucket_name, Key=key, Body=data, ContentType=content_type,
                          CacheControl="public, max-age=31536000, immutable")
        return f"{PUBLIC_DOMAIN}/{key}"
    except Exception as e:
        print(f"[storage] inline photo upload failed, keeping inline: {e}")
        return photo_url


# ---------------------------------------------------------------------------
# Private media (Dec 28 2026): the bucket is private. A catch photo is stored by its
# stable name (PUBLIC_DOMAIN/<key>, unchanged so old rows and old app builds keep
# working); every API response hands out a signed, expiring link instead. The link is
# signed at the start of the UTC day and valid for 7 days, so it stays the same all day
# (the phone's image cache keeps working) and always has at least 6 days left.
# ---------------------------------------------------------------------------
import hashlib
import hmac
import re
from datetime import datetime, timezone
from typing import Any, Dict, Optional
from urllib.parse import quote, urlsplit

SIGNED_TTL_S = 7 * 24 * 3600          # SigV4 maximum
_KEY_RE = re.compile(r"^catches/[A-Za-z0-9._-]+$")


def photo_key(url: Any) -> Optional[str]:
    """Our object key ("catches/<id>.<ext>") from a stored, public or signed photo URL; else None."""
    if not isinstance(url, str) or not url.startswith("https://"):
        return None
    if url.startswith(PUBLIC_DOMAIN + "/"):
        key = url[len(PUBLIC_DOMAIN) + 1:].split("?")[0]
        return key if _KEY_RE.match(key) else None
    parts = urlsplit(url)
    if not parts.hostname or not parts.hostname.endswith(".r2.cloudflarestorage.com"):
        return None
    path = parts.path.lstrip("/")
    bucket = os.getenv("R2_BUCKET_NAME") or ""
    if bucket and path.startswith(bucket + "/"):
        path = path[len(bucket) + 1:]          # path style: /<bucket>/<key>
    return path if _KEY_RE.match(path) else None


def canonical_photo_url(url: Any) -> Any:
    """What a catch stores: our photo's stable name. A signed link the app sends back on an
    edit becomes the stable name again; anything that isn't our photo is unchanged."""
    key = photo_key(url)
    return f"{PUBLIC_DOMAIN}/{key}" if key else url


def presign_get(account: str, bucket: str, key: str, access_key: str, secret: str,
                at: datetime, expires: int = SIGNED_TTL_S) -> str:
    """SigV4 query-string signed GET for R2 (path style, region "auto") at a given time."""
    host = f"{account}.r2.cloudflarestorage.com"
    amz_date = at.strftime("%Y%m%dT%H%M%SZ")
    day = at.strftime("%Y%m%d")
    scope = f"{day}/auto/s3/aws4_request"
    uri = "/" + quote(bucket, safe="") + "/" + quote(key, safe="/~")
    q = {
        "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
        "X-Amz-Credential": f"{access_key}/{scope}",
        "X-Amz-Date": amz_date,
        "X-Amz-Expires": str(expires),
        "X-Amz-SignedHeaders": "host",
    }
    qs = "&".join(f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}" for k, v in sorted(q.items()))
    canonical = "\n".join(["GET", uri, qs, f"host:{host}\n", "host", "UNSIGNED-PAYLOAD"])
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])

    def h(k: bytes, msg: str) -> bytes:
        return hmac.new(k, msg.encode(), hashlib.sha256).digest()

    signing = h(h(h(h(("AWS4" + secret).encode(), day), "auto"), "s3"), "aws4_request")
    sig = hmac.new(signing, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"https://{host}{uri}?{qs}&X-Amz-Signature={sig}"


def signed_key_url(key: str, now: Optional[datetime] = None) -> Optional[str]:
    """Private, expiring link for an object key (same link all UTC day); None without
    storage credentials (local development)."""
    account, access, secret = os.getenv("R2_ACCOUNT_ID"), os.getenv("R2_ACCESS_KEY_ID"), os.getenv("R2_SECRET_ACCESS_KEY")
    bucket = os.getenv("R2_BUCKET_NAME")
    if not key or not all([account, access, secret, bucket]):
        return None
    t = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    day_start = t.replace(hour=0, minute=0, second=0, microsecond=0)
    return presign_get(account, bucket, key, access, secret, day_start)


def signed_media_url(url: Any, now: Optional[datetime] = None) -> Any:
    """A private, expiring link for our photo (same link all UTC day). Anything else, or no
    storage credentials (local development), comes back unchanged."""
    key = photo_key(url)
    if not key:
        return url
    return signed_key_url(key, now) or url


def presign_put(key: str, content_type: str, expires: int = 3600) -> Optional[str]:
    """Presigned PUT for an object key (uploads go straight from the phone to storage)."""
    svc = StorageService()
    if not svc.s3:
        return None
    return svc.s3.generate_presigned_url("put_object", Params={
        "Bucket": svc.bucket_name, "Key": key, "ContentType": content_type,
    }, ExpiresIn=expires)


def with_signed_photo(d: Dict[str, Any], *fields: str) -> Dict[str, Any]:
    """Copy of a dict with its photo field(s) signed (default: photo_url)."""
    out = dict(d)
    for f in fields or ("photo_url",):
        if out.get(f):
            out[f] = signed_media_url(out[f])
    return out


MEDIA_FIELDS = ("photo_url", "cover_photo_url")


def sign_media(obj: Any) -> Any:
    """Copy of a response (dicts/lists, any depth) with every photo link signed."""
    if isinstance(obj, list):
        return [sign_media(x) for x in obj]
    if isinstance(obj, dict):
        return {k: (signed_media_url(v) if k in MEDIA_FIELDS else sign_media(v)) for k, v in obj.items()}
    return obj
