"""
Optional Firebase Admin Firestore synchronization helper for user-owned GCP/Firebase projects.
Falls back cleanly to local JSON feature store when service account credentials are not configured.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

CACHE_DIR = Path(os.getenv("ML_CACHE_DIR", "./ml_cache"))
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def save_local_json(filename: str, payload: Dict[str, Any]) -> str:
    target = CACHE_DIR / filename
    target.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return str(target)


def load_local_json(filename: str) -> Dict[str, Any] | None:
    target = CACHE_DIR / filename
    if not target.exists():
        return None
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except Exception:
        return None


def sync_calibration_to_firestore(
    project_id: str,
    database_id: str,
    calibration_payload: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Requires GOOGLE_APPLICATION_CREDENTIALS or attached GCP IAM service account with roles/datastore.user
    on a user-owned Firebase project. Never skips local JSON fallback.
    """
    save_local_json("latest_calibration.json", calibration_payload)

    if not os.getenv("GOOGLE_APPLICATION_CREDENTIALS") and not os.getenv("ENABLE_PYTHON_FIRESTORE_SYNC"):
        return {
            "firestoreSynced": False,
            "reason": "Service-account credentials not configured; saved to local JSON cache.",
        }

    try:
        import firebase_admin
        from firebase_admin import firestore

        if not firebase_admin._apps:
            firebase_admin.initialize_app(options={"projectId": project_id})

        client = firestore.client(database_id=database_id)
        doc_id = f"run_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
        client.collection("calibrationRuns").document(doc_id).set(calibration_payload)
        return {"firestoreSynced": True, "documentId": doc_id}
    except Exception as exc:
        return {
            "firestoreSynced": False,
            "reason": f"Firestore sync skipped ({type(exc).__name__}); local JSON cache active.",
        }
