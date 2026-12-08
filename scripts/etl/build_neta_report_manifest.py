"""Build a browser-linkable manifest for downloaded NETA report PDFs."""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import stat
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote
import sys

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.automation.neta_duplicates import read_snapshot

try:
    from .json_utils import write_json as write_json_payload
    from .neta_report_revisions import read_lifecycle
    from .schemas import NetaDuplicateAudit, NetaReportFileRecord, NetaWrongDeviceEquipment
except ImportError:
    from json_utils import write_json as write_json_payload
    from neta_report_revisions import read_lifecycle
    from schemas import NetaDuplicateAudit, NetaReportFileRecord, NetaWrongDeviceEquipment


PROJECT_ROOT = Path(__file__).resolve().parents[2]
TRACKER_ROOT = PROJECT_ROOT.parent / "IAD6_EPS_Testing_Tracker"
DATA_DIR = PROJECT_ROOT / "frontend" / "public" / "data"
PUBLIC_DIR = PROJECT_ROOT / "frontend" / "public"
OUTPUT_PATH = DATA_DIR / "neta_report_manifest.json"

SOURCE_DEFINITIONS = [
    {
        "source_key": "downloaded",
        "source_label": "Original",
        "directory": TRACKER_ROOT / "downloads" / "neta_reports",
        "public_directory": PUBLIC_DIR / "neta-reports",
        "url_base": "/neta-reports",
    },
    {
        "source_key": "gc",
        "source_label": "GC",
        "directory": TRACKER_ROOT / "NETA_eport_To_GC",
        "public_directory": PUBLIC_DIR / "neta-reports-gc",
        "url_base": "/neta-reports-gc",
    },
]


def normalize_relative_path(value: str | None) -> str | None:
    if value is None or value.strip() == "":
        return None
    return str(Path(value.strip().replace("\\", "/")).as_posix())


def strip_known_prefix(value: str | None, prefix: str) -> str | None:
    normalized = normalize_relative_path(value)
    if normalized is None:
        return None
    prefix = prefix.strip("/").casefold()
    parts = normalized.split("/")
    if parts and parts[0].casefold() == prefix:
        return "/".join(parts[1:])
    return normalized


def make_url(url_base: str, relative_path: Path) -> str:
    encoded_parts = [quote(part) for part in relative_path.parts]
    return f"{url_base}/{'/'.join(encoded_parts)}"


def get_equipment_id(relative_path: Path, file_path: Path) -> str | None:
    if relative_path.parts[0] == "_temporary" and len(relative_path.parts) > 2:
        return relative_path.parts[1]
    if len(relative_path.parts) > 1:
        return relative_path.parts[0]
    name = file_path.stem.strip()
    return name or None


def read_gc_source_report_lookup(gc_directory: Path) -> dict[str, dict[str, str]]:
    manifest_path = gc_directory / "rename_manifest.csv"
    if not manifest_path.exists():
        return {}

    lookup: dict[str, dict[str, str]] = {}
    resolved_gc_directory = gc_directory.resolve()
    with manifest_path.open("r", encoding="utf-8-sig", newline="") as manifest_file:
        reader = csv.DictReader(manifest_file)
        for row in reader:
            output_path = normalize_relative_path(row.get("output_path"))
            if output_path and Path(output_path).is_absolute():
                try:
                    output_relative = Path(output_path).relative_to(resolved_gc_directory).as_posix()
                except ValueError:
                    continue
            else:
                output_relative = strip_known_prefix(output_path, "NETA_eport_To_GC")
            source_relative = strip_known_prefix(row.get("source_path"), "downloads")
            if output_relative is None or source_relative is None:
                continue
            source_path = Path(normalize_relative_path(row.get("source_path")) or "")
            lookup[output_relative.casefold()] = {
                "source_report_name": Path(source_relative).name,
                # Internal only: lets a held formal set prove its organized copy is current.
                "source_file": str(source_path if source_path.is_absolute()
                                   else gc_directory.parent / source_path),
                "equipment_id": (row.get("device_name") or Path(source_relative).parent.name).strip(),
                "source_sha256": (row.get("source_sha256") or "").strip() or None,
                "parsed_source": (row.get("parsed_source") or "").strip() or None,
                "identifier_version": (row.get("identifier_version") or "").strip() or None,
            }

    return lookup


def read_pending_cxalloy_renames(gc_directory: Path) -> dict[tuple[str, str], dict[str, Any]]:
    """Index queued operator renames by (equipment, current GC file name)."""
    path = gc_directory / "pending_cxalloy_renames.json"
    if not path.exists():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    pending = payload.get("pending") if isinstance(payload, dict) else None
    result: dict[tuple[str, str], dict[str, Any]] = {}
    for entry in pending if isinstance(pending, list) else []:
        if not isinstance(entry, dict) or not entry.get("device") or not entry.get("new_name"):
            continue
        result[(str(entry["device"]).casefold(), str(entry["new_name"]).casefold())] = {
            key: entry.get(key) for key in (
                "old_name", "new_name", "status", "last_error", "requested_at", "attempts")
        }
    return result


def create_public_directory_link(public_directory: Path, source_directory: Path) -> dict[str, Any]:
    if public_directory.exists():
        if public_directory.resolve() != source_directory.resolve():
            raise ValueError(
                f"Report public directory targets a different location: {public_directory}. "
                f"Expected {source_directory}; correct the local link before rebuilding."
            )
        return {
            "path": str(public_directory),
            "target": str(source_directory),
            "status": "exists",
        }

    public_directory.parent.mkdir(parents=True, exist_ok=True)
    try:
        if os.name == "nt":
            result = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(public_directory), str(source_directory)],
                check=True,
                capture_output=True,
                text=True,
            )
            message = result.stdout.strip()
        else:
            public_directory.symlink_to(source_directory, target_is_directory=True)
            message = "created symlink"
    except Exception as exc:  # noqa: BLE001 - manifest should explain link setup failures.
        return {
            "path": str(public_directory),
            "target": str(source_directory),
            "status": "failed",
            "error": f"{type(exc).__name__}: {exc}",
        }

    return {
        "path": str(public_directory),
        "target": str(source_directory),
        "status": "created",
        "message": message,
    }


def build_records_for_source(
    source: dict[str, Any], lifecycle: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    source_directory = source["directory"]
    if not source_directory.exists():
        return []

    gc_source_lookup = (
        read_gc_source_report_lookup(source_directory)
        if source["source_key"] == "gc"
        else {}
    )
    pending_renames = (
        read_pending_cxalloy_renames(source_directory)
        if source["source_key"] == "gc"
        else {}
    )
    records: list[dict[str, Any]] = []

    for file_path in sorted(source_directory.rglob("*")):
        if file_path.suffix.lower() != ".pdf":
            continue
        relative_path = file_path.relative_to(source_directory)
        relative_path_text = relative_path.as_posix()
        gc_metadata = gc_source_lookup.get(relative_path_text.casefold(), {})
        temporary = relative_path.parts[0] == "_temporary"
        active_parts = relative_path.parts[1:] if temporary else relative_path.parts
        if (any(part.startswith("_") for part in active_parts)
                or (temporary and len(relative_path.parts) < 3)):
            continue
        equipment_id = get_equipment_id(relative_path, file_path)
        if len(relative_path.parts) == 1:
            equipment_id = gc_metadata.get("equipment_id") or equipment_id
        entry = (lifecycle or {}).get((equipment_id or "").casefold())
        ready_field = "download_ready" if source["source_key"] == "downloaded" else "formal_ready"
        if not temporary and entry is not None and (
            entry.get("report_stage") != "formal" or entry.get(ready_field) is not True
        ) and not (source["source_key"] == "gc" and held_copy_is_current(file_path, gc_metadata, entry)):
            continue
        try:
            file_stat = file_path.stat()
        except (FileNotFoundError, NotADirectoryError):
            continue
        if not stat.S_ISREG(file_stat.st_mode):
            continue
        source_report_name = gc_metadata.get("source_report_name") or file_path.name
        digest = gc_metadata.get('source_sha256')
        url = make_url(source["url_base"], relative_path)
        if not temporary and entry and 'primary_expected' in entry:
            if source['source_key'] == 'downloaded':
                digest = entry.get('download_hashes', {}).get(file_path.name)
            else:
                digest = entry.get('organized_hashes', {}).get(str(file_path.resolve())) or digest
            if isinstance(digest, str) and re.fullmatch(r'[a-f0-9]{64}', digest):
                url += f'?v={digest}'
        records.append(
            NetaReportFileRecord(
                source_key=source["source_key"],
                source_label=source["source_label"],
                equipment_id=equipment_id,
                report_name=file_path.name,
                source_report_name=source_report_name,
                relative_path=relative_path_text,
                url=url,
                bytes=file_stat.st_size,
                modified_at=datetime.fromtimestamp(file_stat.st_mtime).astimezone().isoformat(),
                report_stage="temporary" if temporary else "formal",
                source_sha256=digest,
                parsed_source=gc_metadata.get("parsed_source"),
                identifier_version=gc_metadata.get("identifier_version"),
                pending_cxalloy_rename=pending_renames.get(
                    ((equipment_id or "").casefold(), file_path.name.casefold())),
            ).to_dict()
        )

    formal_keys = {
        ((record["equipment_id"] or "").casefold(), record["source_report_name"].casefold())
        for record in records if record["report_stage"] == "formal"
    }
    return [record for record in records if record["report_stage"] == "formal" or (
        (record["equipment_id"] or "").casefold(), record["source_report_name"].casefold()
    ) not in formal_keys]


# Tracker's neta_report_lifecycle.OWNERSHIP_ERROR prefix of a held formal set's formal_error.
OWNERSHIP_ERROR = "Report identifies another device"


def ownership_held(entry: dict[str, Any]) -> bool:
    """A downloaded formal set waiting only for a corrected report (Tracker ``ownership_blocked``)."""
    return (entry.get("report_stage") == "formal" and entry.get("formal_ready") is not True
            and str(entry.get("formal_error") or "").startswith(OWNERSHIP_ERROR))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def held_copy_is_current(file_path: Path, gc_metadata: dict[str, Any], entry: dict[str, Any]) -> bool:
    """Keep an organized copy of a held set visible while it is byte-identical to its download.

    The set stays held for upload; only its GC names and review results remain on the dashboard.
    """
    if not ownership_held(entry) or entry.get("download_ready") is not True:
        return False
    source = Path(gc_metadata.get("source_file") or "")
    if not gc_metadata.get("source_file") or not source.is_file():
        return False
    try:
        copy_digest = sha256_file(file_path)
        if gc_metadata.get("source_sha256") not in {None, copy_digest}:
            return False
        return copy_digest == sha256_file(source)
    except OSError:
        return False


REPORT_FIELDS = ("name", "identifier", "required_slot")


def read_wrong_device_reports(source_directory: Path, lifecycle: dict[str, Any]) -> list[dict[str, Any]]:
    """Formal sets held because a report's own identifier names another device.

    Organization records them in the lifecycle ``ownership_review`` (all formal
    devices); the manual completed-report refresh records them in its inventory
    ``ownership_errors`` (devices it scanned). A corrected report posted to
    Infralink Updates clears both.
    """
    devices: dict[str, dict[str, Any]] = {}

    def add(device: Any, items: Any) -> None:
        if not isinstance(device, str) or not device.strip() or not isinstance(items, list):
            return
        reports = devices.setdefault(device.casefold(), {"device_name": device, "reports": {}})["reports"]
        for item in items:
            if isinstance(item, dict) and isinstance(item.get("name"), str) and item["name"].strip():
                reports.setdefault(item["name"].casefold(),
                                   {field: str(item.get(field) or "") for field in REPORT_FIELDS})

    for entry in lifecycle.values():
        if ownership_held(entry):
            add(entry.get("unique_id"), entry.get("ownership_review"))
    inventory_path = source_directory / "_staging" / "completed_review" / "inventory.json"
    if inventory_path.is_file():
        inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
        if not isinstance(inventory, dict) or not isinstance(inventory.get("devices"), dict):
            raise ValueError(f"Invalid completed NETA inventory: {inventory_path}")
        for entry in inventory["devices"].values():
            if isinstance(entry, dict):
                add(entry.get("device"), entry.get("ownership_errors"))
    return [NetaWrongDeviceEquipment(device["device_name"], list(device["reports"].values())).to_dict()
            for device in sorted(devices.values(), key=lambda device: device["device_name"].casefold())
            if device["reports"]]


def build_neta_report_manifest(tracker_root: Path | None = None) -> dict[str, Any]:
    public_links: dict[str, dict[str, Any]] = {}
    source_directories: dict[str, dict[str, Any]] = {}
    records: list[dict[str, Any]] = []

    sources = SOURCE_DEFINITIONS
    configured_root = tracker_root or os.environ.get("IAD6_EPS_TRACKER_ROOT")
    if configured_root:
        tracker = Path(configured_root).resolve()
        sources = [{**source, "directory": tracker / (
            "downloads/neta_reports" if source["source_key"] == "downloaded" else "NETA_eport_To_GC"
        )} for source in sources]
    downloaded = next(source for source in sources if source["source_key"] == "downloaded")
    lifecycle = read_lifecycle(downloaded["directory"])

    for source in sources:
        source_key = source["source_key"]
        source_directory = source["directory"]
        source_directories[source_key] = {
            "source_label": source["source_label"],
            "path": str(source_directory),
            "exists": source_directory.exists(),
            "public_url_base": source["url_base"],
        }
        if source_directory.exists():
            public_links[source_key] = create_public_directory_link(
                source["public_directory"],
                source_directory,
            )
            records.extend(build_records_for_source(source, lifecycle))
        else:
            public_links[source_key] = {
                "path": str(source["public_directory"]),
                "target": str(source_directory),
                "status": "missing_source",
            }

    tracker = downloaded["directory"].parent.parent
    duplicate_audit = read_snapshot(tracker)
    lookup = {(record['source_key'], record['relative_path'].casefold()): record for record in records}
    projected = []
    for match in duplicate_audit['matches']:
        item = {key: match.get(key) for key in (
            'match_id', 'revision', 'device_name', 'report_stage', 'batch_id', 'category',
            'recognized_name', 'classification', 'status', 'confirmation_source',
            'can_confirm', 'can_revoke', 'problems', 'upload_action')}
        confirmation = match.get('confirmation') or {}
        item['confirmed_by'] = confirmation.get('confirmed_by')
        item['confirmed_at'] = confirmation.get('confirmed_at')
        for side in ('first', 'second'):
            gc_path = strip_known_prefix(match[side], 'NETA_eport_To_GC') or ''
            original_path = strip_known_prefix(match.get(f'{side}_source'), 'downloads') or ''
            original_path = strip_known_prefix(original_path, 'neta_reports') or ''
            item[side] = {
                'gc': lookup.get(('gc', gc_path.casefold())),
                'original': lookup.get(('downloaded', original_path.casefold())),
                'name': Path(match[side].replace('\\', '/')).name,
            }
        if not item['first']['gc'] or not item['second']['gc']:
            item.update(status='invalid', can_confirm=False, can_revoke=False,
                        problems=[*item['problems'], 'PDF is not in the current public report index.'])
        if item['status'] == 'invalid':
            item['upload_action'] = 'retain_for_review'
        projected.append(item)
    duplicate_audit['matches'] = projected
    return {
        "generated_at": datetime.now().astimezone().isoformat(),
        "source_directories": source_directories,
        "public_links": public_links,
        "records": records,
        "duplicate_audit": NetaDuplicateAudit(**duplicate_audit).to_dict(),
        "wrong_device_reports": read_wrong_device_reports(downloaded["directory"], lifecycle),
    }


def main(tracker_root: Path | None = None) -> None:
    manifest = build_neta_report_manifest(tracker_root)
    write_json_payload(OUTPUT_PATH, manifest)
    print(f"Wrote NETA report manifest to {OUTPUT_PATH}")
    print(f"Linked NETA report files: {len(manifest['records'])}")
    for source_key, link in manifest["public_links"].items():
        print(f"{source_key}: {link['status']} -> {link['path']}")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tracker-root', type=Path)
    main(parser.parse_args().tracker_root)
