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

            return {"upload_url": url, "public_url": final_url, "key": object_key}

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
