"""Host-local Layout records read by both the automation API and the ETL."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import re
from threading import Lock
from typing import Any, Literal

from scripts.etl.json_utils import load_records_json, write_json
from scripts.etl.schemas import LayoutManualCableEnergization, LayoutManualEnergization


_STORE_FILE = "layout_energizations.json"
_WRITE_LOCK = Lock()
TargetField = Literal["equipment_id", "cable_id"]
EnergizationTarget = tuple[TargetField, str]
EnergizationRecord = LayoutManualEnergization | LayoutManualCableEnergization
_RECORD_TYPES = {"equipment_id": LayoutManualEnergization, "cable_id": LayoutManualCableEnergization}


class LayoutEnergizationConflict(ValueError):
    pass


def layout_energization_equipment_id(placement: dict[str, Any]) -> str | None:
    equipment_id = placement.get("matched_equipment_id")
    if (
        placement.get("match_status") == "matched"
        and isinstance(equipment_id, str) and equipment_id.strip()
        and not re.search(r"cable|termination", placement.get("equipment_type") or "", re.IGNORECASE)
    ):
        return equipment_id
    return None


def eligible_layout_cable_ids(cables: list[dict[str, Any]]) -> set[str]:
    counts = Counter(row.get("cable_id") for row in cables)
    return {
        row["cable_id"] for row in cables
        if isinstance(row.get("cable_id"), str) and row["cable_id"].strip()
        and counts[row["cable_id"]] == 1 and row.get("connection_status") == "resolved"
        and all(isinstance(row.get(field), str) and row[field].strip()
                for field in ("source_equipment_key", "target_equipment_key"))
    }


def read_layout_energizations(runtime_root: Path) -> dict[EnergizationTarget, EnergizationRecord]:
    path = runtime_root / _STORE_FILE
    try:
        rows = load_records_json(path)
    except FileNotFoundError:
        return {}

    records: dict[EnergizationTarget, EnergizationRecord] = {}
    for row in rows:
        fields = [field for field in _RECORD_TYPES if isinstance(row, dict) and field in row]
        if (
            len(fields) != 1
            or not all(isinstance(row.get(field), str) and row[field].strip()
                       for field in (*fields, "updated_at", "updated_by"))
            or type(row.get("energized")) is not bool
            or type(row.get("revision")) is not int or row["revision"] < 1
        ):
            raise ValueError(f"Invalid manual energization record in {path}")
        field = fields[0]
        target = (field, row[field])
        if target in records:
            raise ValueError(f"Duplicate manual energization record in {path}")
        records[target] = _RECORD_TYPES[field](
            **{name: row[name] for name in (field, "energized", "revision", "updated_at", "updated_by")},
        )
    return records


def save_layout_energization(
    runtime_root: Path, target: EnergizationTarget, energized: bool, expected_revision: int, user_id: str,
) -> EnergizationRecord:
    with _WRITE_LOCK:
        records = read_layout_energizations(runtime_root)
        current = records.get(target)
        revision = current.revision if current else 0
        if revision != expected_revision:
            raise LayoutEnergizationConflict("This record has changed. Review its current status and try again.")
        if current and current.energized == energized:
            return current

        field, target_id = target
        record = _RECORD_TYPES[field](
            **{field: target_id}, energized=energized, revision=revision + 1,
            updated_at=datetime.now(timezone.utc).isoformat(), updated_by=user_id,
        )
        # Keep a revoked record's revision so stale requests cannot restore it.
        records[target] = record
        write_json(runtime_root / _STORE_FILE, {"records": [item.to_dict() for item in records.values()]})
        return record
