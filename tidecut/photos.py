"""Where find photos are kept: object storage in production, a local folder in development.

Render's disk is wiped on every deploy, so a hosted server keeps photos in an
S3-compatible bucket. Cloudflare R2 is the recommended (cheap) option: 10 GB a month
free, then $0.015 per GB-month, and no charge for downloads. Any S3-compatible service
works (AWS S3, Backblaze B2, ...).

Photos are stored under "<account id>/<find id>.<ext>". The phone only ever gets them
through the API (which checks the account), never straight from the bucket.
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
from pathlib import Path

log = logging.getLogger("tidecut.photos")


class PhotoStore:
    def put(self, owner: str, name: str, data: bytes, content_type: str) -> None: ...
    def get(self, owner: str, name: str) -> bytes | None: ...
    def delete(self, owner: str, name: str) -> None: ...
    def delete_owner(self, owner: str) -> None: ...
    def move(self, src_owner: str, dst_owner: str, names: list[str]) -> None: ...


class LocalPhotoStore(PhotoStore):
    """A folder on this machine (development; not for Render)."""

    def __init__(self, root: str | Path):
        self.root = Path(root)

    def _path(self, owner: str, name: str) -> Path:
        return self.root / owner / name

    def put(self, owner, name, data, content_type):
        folder = self.root / owner
        folder.mkdir(parents=True, exist_ok=True)
        # Write to a temp file and rename, so a half-written photo is never served.
        fd, tmp = tempfile.mkstemp(dir=folder, suffix=".part")
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, folder / name)

    def get(self, owner, name):
        p = self._path(owner, name)
        return p.read_bytes() if p.is_file() else None

    def delete(self, owner, name):
        self._path(owner, name).unlink(missing_ok=True)

    def delete_owner(self, owner):
        shutil.rmtree(self.root / owner, ignore_errors=True)

    def move(self, src_owner, dst_owner, names):
        dst = self.root / dst_owner
        for name in names:
            src = self._path(src_owner, name)
            if src.is_file() and not (dst / name).exists():
                dst.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), dst / name)


class S3PhotoStore(PhotoStore):
    """An S3-compatible bucket (Cloudflare R2, AWS S3, ...)."""

    def __init__(self, bucket: str, endpoint_url: str | None = None, access_key_id: str | None = None,
                 secret_access_key: str | None = None, region: str = "auto", prefix: str = "photos/",
                 client=None):
        self.bucket, self.prefix = bucket, prefix
        if client is None:
            import boto3
            client = boto3.client("s3", endpoint_url=endpoint_url or None, region_name=region,
                                  aws_access_key_id=access_key_id, aws_secret_access_key=secret_access_key)
        self.s3 = client

    def _key(self, owner: str, name: str) -> str:
        return f"{self.prefix}{owner}/{name}"

    def put(self, owner, name, data, content_type):
        self.s3.put_object(Bucket=self.bucket, Key=self._key(owner, name), Body=data, ContentType=content_type)

    def get(self, owner, name):
        try:
            return self.s3.get_object(Bucket=self.bucket, Key=self._key(owner, name))["Body"].read()
        except self.s3.exceptions.NoSuchKey:
            return None

    def delete(self, owner, name):
        self.s3.delete_object(Bucket=self.bucket, Key=self._key(owner, name))

    def _keys(self, owner: str) -> list[str]:
        keys, token = [], None
        while True:
            kw = {"Bucket": self.bucket, "Prefix": f"{self.prefix}{owner}/"}
            if token:
                kw["ContinuationToken"] = token
            page = self.s3.list_objects_v2(**kw)
            keys += [o["Key"] for o in page.get("Contents", [])]
            if not page.get("IsTruncated"):
                return keys
            token = page["NextContinuationToken"]

    def delete_owner(self, owner):
        keys = self._keys(owner)
        for i in range(0, len(keys), 1000):  # delete_objects takes at most 1000 keys
            self.s3.delete_objects(Bucket=self.bucket,
                                   Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]], "Quiet": True})

    def move(self, src_owner, dst_owner, names):
        from botocore.exceptions import ClientError
        for name in names:
            src = self._key(src_owner, name)
            try:
                self.s3.copy_object(Bucket=self.bucket, Key=self._key(dst_owner, name),
                                    CopySource={"Bucket": self.bucket, "Key": src})
            except ClientError as e:
                log.warning("couldn't move photo %s: %s", src, e)
                continue
            self.s3.delete_object(Bucket=self.bucket, Key=src)


def make_photo_store(settings) -> PhotoStore:
    if settings.s3_bucket:
        log.info("find photos are stored in bucket %s", settings.s3_bucket)
        return S3PhotoStore(settings.s3_bucket, settings.s3_endpoint, settings.s3_access_key_id,
                            settings.s3_secret_access_key, settings.s3_region)
    return LocalPhotoStore(settings.photos_dir)
