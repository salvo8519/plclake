"""Checks that the dataset builder can upload to the Garage cold tier of the kit.

Uploads a small Parquet file and a quarantine file with the builder's own upload function, then
lists both buckets. Run after scripts/dev-up.sh (the keys are read from .env):

    PYTHONPATH=src python scripts/check_cold_tier.py

Exit code 0 when both objects are in their buckets, 1 otherwise.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

import pandas as pd

KIT_DIR = Path(__file__).resolve().parent.parent


def _read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            values[key.strip()] = value.strip()
    return values


def main() -> int:
    env = _read_env(KIT_DIR / ".env")
    os.environ["S3_COLD_ENDPOINT"] = os.getenv("CHECK_COLD_ENDPOINT", "http://127.0.0.1:3900")
    os.environ["S3_COLD_ACCESS_KEY"] = env["GARAGE_ACCESS_KEY"]
    os.environ["S3_COLD_SECRET_KEY"] = env["GARAGE_SECRET_KEY"]
    os.environ["S3_COLD_BUCKET"] = env.get("S3_COLD_BUCKET") or "machine-ml-cold"
    os.environ["S3_QUARANTINE_BUCKET"] = env.get("S3_QUARANTINE_BUCKET") or "machine-quarantine"

    from dataset_builder.build_dataset import _build_s3_client, upload_artifacts_to_s3

    with tempfile.TemporaryDirectory() as tmp:
        out_dir = Path(tmp) / "out"
        part = out_dir / "domain=manufacturing" / "dt=2026-01-01" / "check.parquet"
        part.parent.mkdir(parents=True)
        pd.DataFrame({"machine_id": ["CHECK-01"], "sample_count": [1]}).to_parquet(
            part, index=False
        )
        quarantine = Path(tmp) / "quarantine.jsonl"
        quarantine.write_text('{"reason": "cold tier check"}\n', encoding="utf-8")
        target = upload_artifacts_to_s3(out_dir, [part], quarantine, "check")
    if target is None:
        print("FAIL: the upload to the cold tier failed (see the WARN line above).")
        return 1

    client = _build_s3_client(cold=True)
    found = {
        bucket: [o["Key"] for o in client.list_objects_v2(Bucket=bucket).get("Contents", [])]
        for bucket in (os.environ["S3_COLD_BUCKET"], os.environ["S3_QUARANTINE_BUCKET"])
    }
    for bucket, keys in found.items():
        print(f"{bucket}: {keys}")
    dataset_ok = any(k.endswith("check.parquet") for k in found[os.environ["S3_COLD_BUCKET"]])
    quarantine_ok = any(
        k.endswith("quarantine.jsonl") for k in found[os.environ["S3_QUARANTINE_BUCKET"]]
    )
    if dataset_ok and quarantine_ok:
        print(f"OK: dataset and quarantine uploaded ({target}).")
        return 0
    print("FAIL: an uploaded object is missing from its bucket.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
