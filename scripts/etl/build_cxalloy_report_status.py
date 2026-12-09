"""Build current CxAlloy upload status for GC-organized NETA reports."""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import stat
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path, PureWindowsPath
from typing import Any, Iterable

try:
    from .cxalloy_upload_scope import build_upload_scope
    from .json_utils import file_metadata, write_json as write_json_payload
except ImportError:
    from cxalloy_upload_scope import build_upload_scope
    from json_utils import file_metadata, write_json as write_json_payload


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TRACKER_ROOT = PROJECT_ROOT.parent / "IAD6_EPS_Testing_Tracker"
DATA_DIR = PROJECT_ROOT / "frontend" / "public" / "data"
OUTPUT_PATH = DATA_DIR / "cxalloy_report_status.json"
HASH_CACHE_PATH = PROJECT_ROOT / "runtime" / "etl-cache" / "cxalloy_report_hashes.json"
HASH_CACHE_VERSION = 1
REHASH_ENV = "IAD6_CXALLOY_REHASH"
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
VALID_RENAME_STATUSES = {"copied", "skipped_existing"}
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".bmp"}
COMPLETED_UPLOAD_STATUSES = {"uploaded", "skipped_existing_on_site"}
# Tracker attached the listed files of a set held for a report naming another
# device. It proves those files, never the whole set.
PARTIAL_UPLOAD_STATUS = "uploaded_partial"
FILE_EVIDENCE_STATUSES = COMPLETED_UPLOAD_STATUSES | {PARTIAL_UPLOAD_STATUS}
UPLOAD_INVALIDATION_STATUSES = {"equipment_not_found", "cleanup_deleted"}


def clean(value: object) -> str:
    if value is None:
        return ""
    return " ".join(str(value).strip().split())


def get_tracker_root() -> Path:
    configured = os.environ.get("IAD6_EPS_TRACKER_ROOT")
    return Path(configured).expanduser().resolve() if configured else DEFAULT_TRACKER_ROOT


def resolve_manifest_path(value: str, tracker_root: Path) -> Path:
    path = Path(clean(value))
    return path if path.is_absolute() else tracker_root / path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


class FileHashCache:
    """Reuse PDF hashes while size and mtime_ns are unchanged.

    Opening thousands of OneDrive PDFs is slow on a cold machine, so unchanged
    files are verified by stat only. Pass rehash=True to recompute everything.
    """

    def __init__(self, path: Path | None, rehash: bool = False) -> None:
        self.path = path
        self.entries = {} if path is None or rehash else self._load(path)
        self.used: dict[str, dict[str, Any]] = {}
        self.hits = 0
        self.misses = 0

    @staticmethod
    def _load(path: Path) -> dict[str, dict[str, Any]]:
        payload = read_status_payload(path)
        if payload.get("version") != HASH_CACHE_VERSION:
            return {}
        files = payload.get("files")
        if not isinstance(files, dict):
            return {}
        return {
            key: entry for key, entry in files.items()
            if isinstance(entry, dict)
            and isinstance(entry.get("size"), int)
            and isinstance(entry.get("mtime_ns"), int)
            and isinstance(entry.get("sha256"), str)
            and SHA256_PATTERN.match(entry["sha256"])
        }

    def sha256(self, path: Path, key: str, file_stat: os.stat_result) -> str:
        entry = self.entries.get(key)
        if (entry is not None and entry["size"] == file_stat.st_size
                and entry["mtime_ns"] == file_stat.st_mtime_ns):
            self.hits += 1
        else:
            self.misses += 1
            entry = {"size": file_stat.st_size, "mtime_ns": file_stat.st_mtime_ns,
                     "sha256": sha256_file(path)}
        self.used[key] = entry
        return entry["sha256"]

    def save(self) -> None:
        """Persist only files seen this run; never fail the ETL on cache I/O."""
        if self.path is None or (not self.misses and self.used.keys() == self.entries.keys()):
            return
        try:
            write_json_payload(self.path, {"version": HASH_CACHE_VERSION, "files": self.used})
        except OSError as error:
            print(f"Warning: could not write CxAlloy hash cache {self.path}: {error}")


def combined_sha256(files: Iterable[tuple[Path, str]]) -> str:
    digest = hashlib.sha256()
    for path, file_hash in sorted(files, key=lambda item: item[0].name.casefold()):
        digest.update(path.name.encode("utf-8"))
        digest.update(b"\0")
        digest.update(file_hash.encode("ascii"))
        digest.update(b"\0")
    return digest.hexdigest()


def matches_upload_digest(
    digest: str, upload: dict[str, str], *, field: str = "sha256",
) -> bool:
    """Match Tracker's legacy or lifecycle-qualified package digest."""
    stage = clean(upload.get("report_stage")) or "formal"
    batch = clean(upload.get("batch_id"))
    if batch or stage == "temporary":
        digest = hashlib.sha256(f"{stage}:{batch}:{digest}".encode()).hexdigest()
    return digest == clean(upload.get(field))


def canonical_equipment_id(value: object) -> str:
    equipment_id = clean(value)
    if equipment_id and not equipment_id.upper().startswith("IAD06-"):
        return f"IAD06-{equipment_id}"
    return equipment_id


def target_equipment(value: object) -> str:
    equipment_id = canonical_equipment_id(value)
    return equipment_id[6:] if equipment_id.upper().startswith("IAD06-") else equipment_id


def read_csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def read_status_payload(path: Path | None) -> dict[str, Any]:
    if path is None or not path.exists():
        return {}
    try:
        with path.open("r", encoding="utf-8-sig") as file:
            payload = json.load(file)
    except (json.JSONDecodeError, OSError):
        return {}
    return payload if isinstance(payload, dict) else {}


def latest_attempts_by_target(rows: Iterable[dict[str, str]]) -> dict[str, dict[str, str]]:
    latest: dict[str, dict[str, str]] = {}
    for row in rows:
        target = target_equipment(row.get("target_equipment") or row.get("device_name"))
        if not target:
            continue
        key = target.casefold()
        current = latest.get(key)
        timestamp = clean(row.get("uploaded_at"))
        if current is None or timestamp >= clean(current.get("uploaded_at")):
            latest[key] = row
    return latest


def is_cable_row(row: dict[str, str]) -> bool:
    return clean(row.get("parsed_source")).upper() in {"LV_CABLE", "MV_CABLE"}


def mismatched_site_check(row: dict[str, str]) -> bool:
    if clean(row.get("status")).casefold() != "skipped_existing_on_site":
        return False
    prefix = "CxAlloy row already has answer file:"
    error = clean(row.get("error"))
    if not error.startswith(prefix):
        return False
    answered_name = error[len(prefix):].strip().removesuffix(".")
    expected_name = clean(row.get("pdf_path")).split(";", 1)[0].strip().replace("\\", "/").rsplit("/", 1)[-1]
    return not expected_name or answered_name.casefold() != expected_name.casefold()


def valid_upload_history(rows: Iterable[dict[str, str]]) -> list[dict[str, str]]:
    """Use confirmed successes after the last deletion or failed device lookup.

    Process events in append order. Cached manifest skips and legacy site checks
    naming another PDF cannot establish confirmed coverage. Partial receipts are
    per-file evidence only; callers needing a completed set check
    ``COMPLETED_UPLOAD_STATUSES``.
    """
    successes: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        target = target_equipment(row.get("target_equipment") or row.get("device_name")).casefold()
        status = clean(row.get("status")).casefold()
        if not target:
            continue
        if status in UPLOAD_INVALIDATION_STATUSES:
            successes.pop(target, None)
        elif status in FILE_EVIDENCE_STATUSES and not mismatched_site_check(row):
            successes[target].append(row)
    return [row for records in successes.values() for row in records]


def is_formal(row: dict[str, str], path_field: str) -> bool:
    stage = clean(row.get("report_stage")).casefold()
    if stage:
        return stage == "formal"
    return all("_temporary" not in PureWindowsPath(path.strip()).parts
               for path in clean(row.get(path_field)).casefold().split(";"))


def formal_upload_hashes(
    rows: Iterable[dict[str, str]], uploads: dict[str, list[dict[str, str]]],
) -> dict[str, set[str]]:
    """Recover per-file bytes only after reconstructing a confirmed upload digest."""
    verified: dict[str, set[str]] = defaultdict(set)
    for target, _upload, digests in verified_formal_uploads(rows, uploads):
        verified[target].update(digests)
    return verified


def latest_formal_upload_hashes(
    snapshots: Iterable[Iterable[dict[str, str]]], uploads: dict[str, list[dict[str, str]]],
) -> dict[str, set[str]]:
    """Per-file bytes of each target's most recent verified formal upload.

    A formal replacement deletes the previous set on CxAlloy, so only the latest
    verified formal package describes what the site holds now. Older formal
    contents are not evidence that a file is still there.
    """
    latest: dict[str, tuple[str, set[str]]] = {}
    for rows in snapshots:
        for target, upload, digests in verified_formal_uploads(rows, uploads):
            uploaded_at = clean(upload.get("uploaded_at"))
            current = latest.get(target)
            if current is None or uploaded_at > current[0]:
                latest[target] = (uploaded_at, set(digests))
            elif uploaded_at == current[0]:
                current[1].update(digests)
    return {target: digests for target, (_time, digests) in latest.items()}


def retired_formal_snapshots(rows: Iterable[dict[str, str]]) -> list[list[dict[str, str]]]:
    """Formal rows a Complete reset marked superseded, one snapshot per batch.

    Their files may still be the ones on CxAlloy. Each batch is checked on its
    own so one filename from two generations stays unambiguous; a row counts only
    when its package digest matches a confirmed upload.
    """
    batches: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        if clean(row.get("status")).casefold() == "superseded" and is_formal(row, "output_path"):
            batches[clean(row.get("batch_id"))].append({**row, "status": "copied"})
    return list(batches.values())


def verified_formal_uploads(
    rows: Iterable[dict[str, str]], uploads: dict[str, list[dict[str, str]]],
) -> Iterable[tuple[str, dict[str, str], list[str]]]:
    catalogs: dict[str, dict[str, set[tuple[str, bool]]]] = defaultdict(lambda: defaultdict(set))
    for row in rows:
        target = target_equipment(row.get("device_name")).casefold()
        digest = clean(row.get("source_sha256"))
        if (target not in uploads or clean(row.get("status")).casefold() not in VALID_RENAME_STATUSES
                or not is_formal(row, "output_path") or not SHA256_PATTERN.fullmatch(digest)):
            continue
        name = PureWindowsPath(clean(row.get("output_path"))).name
        cable = clean(row.get("parsed_source")).upper() in {"LV_CABLE", "MV_CABLE"}
        if name.casefold().endswith(".pdf"):
            catalogs[target][name.casefold()].add((digest, cable))

    for target, catalog in catalogs.items():
        for upload in uploads[target]:
            names = [PureWindowsPath(path.strip()).name for path in (upload.get("pdf_path") or "").split(";")]
            keys = [name.casefold() for name in names]
            if not all(names) or len(set(keys)) != len(names) or any(len(catalog.get(key, ())) != 1 for key in keys):
                continue
            files, equipment = [], []
            for name, key in zip(names, keys):
                digest, cable = next(iter(catalog[key]))
                files.append((Path(name), digest))
                if not cable:
                    equipment.append((Path(name), digest))
            if matches_upload_digest(combined_sha256(files), upload):
                yield target, upload, [digest for _, digest in files]
            elif equipment and matches_upload_digest(combined_sha256(equipment), upload, field="equipment_sha256"):
                yield target, upload, [digest for _, digest in equipment]


def completed_refresh_snapshots(tracker_root: Path) -> Iterable[list[dict[str, str]]]:
    transactions = tracker_root / "downloads" / "neta_reports" / "_staging" / "completed_review" / "transactions"
    # Tracker stores numbered copies of the files present before publication.
    # The last entries are the download manifest, rename manifest and state.
    for backup_dir in transactions.glob("*/before"):
        backups = sorted((path for path in backup_dir.glob("*") if path.name.isdecimal()),
                         key=lambda path: int(path.name), reverse=True)
        for path in backups[:3]:
            try:
                with path.open("rb") as file:
                    header = file.read(64)
                if header.removeprefix(b"\xef\xbb\xbf").startswith(b"source_path,device_name,parsed_source,"):
                    yield read_csv_rows(path)
                    break
            except (OSError, UnicodeError, csv.Error):
                continue


def trusted_prior_status(payload: dict[str, Any], rows: list[dict[str, str]]) -> dict[str, Any]:
    """Do not let cached package/file hashes resurrect disproven history.

    For affected targets, rebuild coverage from valid raw successes even after a
    later recovery. Other machines can still reuse unaffected cached evidence.
    """
    invalidated = {
        target_equipment(row.get("target_equipment") or row.get("device_name")).casefold()
        for row in rows
        if clean(row.get("status")).casefold() in UPLOAD_INVALIDATION_STATUSES or mismatched_site_check(row)
    }
    records = []
    for record in payload.get("records") or []:
        if not isinstance(record, dict):
            continue
        target = target_equipment(record.get("target_equipment") or record.get("equipment_id")).casefold()
        attempt = {"status": clean(record.get("last_attempt_status")),
                   "error": clean(record.get("last_attempt_error")),
                   "pdf_path": ";".join(record.get("report_names") or [])}
        # report_names is sorted, not the original upload order. A cached site
        # check may name any one of its recorded files.
        prefix = "CxAlloy row already has answer file:"
        answered_name = attempt["error"][len(prefix):].strip().removesuffix(".")
        if any(clean(name).casefold() == answered_name.casefold() for name in record.get("report_names") or []):
            attempt["pdf_path"] = answered_name
        if (target not in invalidated
                and attempt["status"].casefold() not in UPLOAD_INVALIDATION_STATUSES
                and not mismatched_site_check(attempt)):
            records.append(record)
    return {**payload, "records": records}


def completed_upload_keys(rows: Iterable[dict[str, str]]) -> set[tuple[str, str]]:
    keys: set[tuple[str, str]] = set()
    for row in valid_upload_history(rows):
        status = clean(row.get("status")).casefold()
        target = target_equipment(row.get("target_equipment") or row.get("device_name"))
        digest = clean(row.get("sha256"))
        if status in COMPLETED_UPLOAD_STATUSES and target and digest:
            keys.add((target.casefold(), digest))
    return keys


def completed_status_keys(payload: dict[str, Any]) -> set[tuple[str, str]]:
    keys: set[tuple[str, str]] = set()
    for record in payload.get("records") or []:
        if not isinstance(record, dict):
            continue
        status = clean(record.get("upload_status")).casefold()
        target = target_equipment(
            record.get("target_equipment") or record.get("equipment_id")
        )
        digest = clean(record.get("current_sha256"))
        if status == "uploaded" and target and digest:
            keys.add((target.casefold(), digest))
    return keys


def prior_attempts_by_target(payload: dict[str, Any]) -> dict[str, dict[str, str]]:
    attempts: dict[str, dict[str, str]] = {}
    for record in payload.get("records") or []:
        if not isinstance(record, dict):
            continue
        target = target_equipment(
            record.get("target_equipment") or record.get("equipment_id")
        )
        if not target:
            continue
        attempts[target.casefold()] = {
            "status": clean(record.get("last_attempt_status")),
            "error": clean(record.get("last_attempt_error")),
            "uploaded_at": clean(record.get("last_attempt_at")),
        }
    return attempts


def prior_report_hashes_by_target(payload: dict[str, Any]) -> dict[str, set[str]]:
    """Retain verified per-file contents when later downloads expand a package."""
    hashes: dict[str, set[str]] = defaultdict(set)
    for record in payload.get("records") or []:
        if not isinstance(record, dict):
            continue
        target = target_equipment(record.get("target_equipment") or record.get("equipment_id"))
        for report in record.get("reports") or []:
            if not isinstance(report, dict):
                continue
            digest = clean(report.get("sha256"))
            if target and digest and report.get("upload_status") == "uploaded":
                hashes[target.casefold()].add(digest)
    return hashes


def build_cxalloy_report_status(
    rename_manifest: Path,
    upload_manifest: Path,
    tracker_root: Path,
    prior_status_manifest: Path | None = None,
    hash_cache: FileHashCache | None = None,
    layout_manifest: Path | None = None,
) -> dict[str, Any]:
    try:
        from .cxalloy_upload_plan import ReportEvidence, plan_upload
    except ImportError:
        from cxalloy_upload_plan import ReportEvidence, plan_upload
    rename_rows = read_csv_rows(rename_manifest)
    grouped_rows: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rename_rows:
        if clean(row.get("status")).casefold() not in VALID_RENAME_STATUSES:
            continue
        device_name = canonical_equipment_id(row.get("device_name"))
        output_path = clean(row.get("output_path"))
        # Match Tracker's PDF inventory, including legacy PDFs derived from images.
        source_suffix = Path(clean(row.get("source_path")).replace("\\", "/")).suffix.casefold()
        if (not device_name or Path(output_path).suffix.casefold() != ".pdf"
                or clean(row.get("parsed_source")).upper() == "SUPPORTING_IMAGE"
                or source_suffix in IMAGE_SUFFIXES):
            continue
        grouped_rows[device_name].append(row)

    layout = read_status_payload(layout_manifest)
    endpoints = {
        clean(cable.get(field))
        for cable in layout.get("cables") or []
        for field in ("source_equipment_key", "target_equipment_key")
    }
    scope = build_upload_scope(tracker_root, endpoints.union(grouped_rows))

    upload_rows = read_csv_rows(upload_manifest)
    uploads_by_target: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in upload_rows:
        target = target_equipment(row.get("target_equipment") or row.get("device_name"))
        uploads_by_target[target.casefold()].append(row)
    formal_receipts: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in valid_upload_history(upload_rows):
        if is_formal(row, "pdf_path"):
            target = target_equipment(row.get("target_equipment") or row.get("device_name"))
            formal_receipts[target.casefold()].append(row)
    snapshots = [rename_rows, *completed_refresh_snapshots(tracker_root)]
    verified_formal = formal_upload_hashes(rename_rows, formal_receipts)
    for snapshot in snapshots[1:]:
        for target, hashes in formal_upload_hashes(snapshot, formal_receipts).items():
            verified_formal[target].update(hashes)
    # After a NETA Complete reset the same bytes return as a temporary set; they
    # are already on CxAlloy when they match the latest verified formal package.
    # A partial attachment deletes nothing, so it never stands for the whole site set.
    complete_formal_receipts = {
        target: [row for row in rows if clean(row.get("status")).casefold() in COMPLETED_UPLOAD_STATUSES]
        for target, rows in formal_receipts.items()}
    current_formal = latest_formal_upload_hashes(
        [*snapshots, *retired_formal_snapshots(rename_rows)], complete_formal_receipts)
    prior_payload = read_status_payload(prior_status_manifest)
    trusted_prior = trusted_prior_status(prior_payload, upload_rows)
    completed_keys = completed_upload_keys(upload_rows) | completed_status_keys(
        trusted_prior
    )
    latest_attempts = latest_attempts_by_target(upload_rows)
    prior_attempts = prior_attempts_by_target(prior_payload)
    prior_report_hashes = prior_report_hashes_by_target(trusted_prior)
    records: list[dict[str, Any]] = []
    hash_cache = hash_cache or FileHashCache(None)

    for device_name in sorted(grouped_rows, key=str.casefold):
        target = target_equipment(device_name)
        existing_files: list[tuple[Path, str]] = []
        evidence: list[ReportEvidence] = []
        report_names: list[str] = []
        missing_report_names: list[str] = []
        report_hashes: dict[str, str | None] = {}
        superseded_hashes: dict[str, str | None] = {}
        report_files: dict[str, dict[str, Any]] = {}
        # A formal (Complete) download supersedes the temporary copies of the same
        # kind. Tracker keeps the temporary folder until the formal set is verified,
        # so list only the formal files; temporary uploads stay as content evidence.
        formal_kinds = {is_cable_row(row) for row in grouped_rows[device_name] if is_formal(row, "output_path")}

        for row in grouped_rows[device_name]:
            report_path = resolve_manifest_path(clean(row.get("output_path")), tracker_root)
            path_key = str(report_path.resolve()).casefold()
            if not is_formal(row, "output_path") and is_cable_row(row) in formal_kinds:
                if path_key not in superseded_hashes:
                    try:
                        file_stat = report_path.stat()
                    except OSError:
                        file_stat = None
                    superseded_hashes[path_key] = (
                        hash_cache.sha256(report_path, path_key, file_stat)
                        if file_stat is not None and stat.S_ISREG(file_stat.st_mode) and file_stat.st_size > 0
                        else None)
                if superseded_hashes[path_key] is not None:
                    evidence.append(ReportEvidence(clean(row.get("source_path")), report_path,
                                                   superseded_hashes[path_key], "temporary"))
                continue
            # Match the uploader's package: multiple source rows can point to
            # one physical PDF. Count/hash that output once, retaining sources
            # separately for the conservative per-PDF evidence planner.
            if path_key not in report_hashes:
                report_files[path_key] = {
                    "path": report_path,
                    "report_kind": "equipment",
                    "formal": True,
                }
                report_names.append(report_path.name)
                try:
                    file_stat: os.stat_result | None = report_path.stat()
                except OSError:
                    file_stat = None
                if file_stat is not None and stat.S_ISREG(file_stat.st_mode) and file_stat.st_size > 0:
                    digest = hash_cache.sha256(report_path, path_key, file_stat)
                    existing_files.append((report_path, digest))
                    report_hashes[path_key] = digest
                else:
                    missing_report_names.append(report_path.name)
                    report_hashes[path_key] = None
            if is_cable_row(row):
                report_files[path_key]["report_kind"] = "cable"
            report_files[path_key]["formal"] &= is_formal(row, "output_path")
            digest = report_hashes[path_key]
            if digest is not None:
                evidence.append(ReportEvidence(
                    clean(row.get("source_path")), report_path, digest,
                    clean(row.get("report_stage")).casefold(),
                ))

        report_names.sort(key=str.casefold)
        missing_report_names.sort(key=str.casefold)
        current_hash = combined_sha256(existing_files) if existing_files else None
        content_plan = plan_upload(evidence, uploads_by_target[target.casefold()])
        listed_paths = {report_file["path"] for report_file in report_files.values()}
        uploaded = bool(
            current_hash
            and not missing_report_names
            and (
                (target.casefold(), current_hash) in completed_keys
                or any(matches_upload_digest(current_hash, upload)
                       for upload in valid_upload_history(uploads_by_target[target.casefold()])
                       if clean(upload.get("status")).casefold() in COMPLETED_UPLOAD_STATUSES)
                or not any(path in listed_paths for path in (*content_plan.new_paths, *content_plan.review_paths))
            )
        )
        review_paths = set(content_plan.review_paths)
        reports: list[dict[str, Any]] = []
        for path_key, report_file in report_files.items():
            path = report_file["path"]
            digest = report_hashes[path_key]
            reports.append({
                "report_name": path.name,
                "report_kind": report_file["report_kind"],
                "sha256": digest,
                "upload_status": (
                    "missing_pdf" if digest is None
                    else "uploaded" if (
                        uploaded or content_plan.aliases.get(path)
                        or (report_file["formal"] and digest in verified_formal.get(target.casefold(), ()))
                        or (not report_file["formal"] and digest in current_formal.get(target.casefold(), ()))
                        or digest in prior_report_hashes.get(target.casefold(), set())
                    )
                    else "review_required" if path in review_paths
                    else "pending"
                ),
            })
        reports.sort(key=lambda report: report["report_name"].casefold())
        uploaded = uploaded or all(report["upload_status"] == "uploaded" for report in reports)
        local_attempt = latest_attempts.get(target.casefold(), {})
        prior_attempt = prior_attempts.get(target.casefold(), {})
        latest_attempt = (
            local_attempt
            if clean(local_attempt.get("uploaded_at"))
            >= clean(prior_attempt.get("uploaded_at"))
            else prior_attempt
        )
        if clean(latest_attempt.get("status")).casefold() == PARTIAL_UPLOAD_STATUS:
            # Tracker holds a report naming another device: the set is not complete on CxAlloy
            # even when every listed file is (the held file may be an earlier temporary copy).
            uploaded = False

        records.append(
            {
                "equipment_id": device_name,
                "target_equipment": target,
                "upload_status": (
                    "uploaded"
                    if uploaded
                    else "missing_pdf"
                    if missing_report_names
                    else "pending"
                ),
                "expected_report_count": len(report_names),
                "available_report_count": len(existing_files),
                "report_names": report_names,
                "missing_report_names": missing_report_names,
                "reports": reports,
                "current_sha256": current_hash,
                "last_attempt_status": clean(latest_attempt.get("status")) or None,
                "last_attempt_error": clean(latest_attempt.get("error")) or None,
                "last_attempt_at": clean(latest_attempt.get("uploaded_at")) or None,
            }
        )

    uploaded_count = sum(record["upload_status"] == "uploaded" for record in records)
    pending_count = sum(record["upload_status"] != "uploaded" for record in records)
    missing_pdf_count = sum(record["upload_status"] == "missing_pdf" for record in records)

    return {
        "generated_at": datetime.now().astimezone().isoformat(),
        **({"upload_scope": scope} if scope is not None else {}),
        "source_files": {
            "rename_manifest": file_metadata(rename_manifest) if rename_manifest.exists() else None,
            "upload_manifest": file_metadata(upload_manifest) if upload_manifest.exists() else None,
            "prior_status_manifest": (
                file_metadata(prior_status_manifest)
                if prior_status_manifest is not None and prior_status_manifest.exists()
                else None
            ),
        },
        "summary": {
            "equipment_with_gc_reports": len(records),
            "uploaded_equipment": uploaded_count,
            "pending_equipment": pending_count,
            "missing_pdf_equipment": missing_pdf_count,
            "expected_report_files": sum(record["expected_report_count"] for record in records),
        },
        "records": records,
    }


def main(rehash: bool | None = None) -> None:
    if rehash is None:
        rehash = os.environ.get(REHASH_ENV, "").strip().casefold() in {"1", "true", "yes"}
    tracker_root = get_tracker_root()
    gc_directory = tracker_root / "NETA_eport_To_GC"
    rename_manifest = gc_directory / "rename_manifest.csv"
    upload_manifest = gc_directory / "cxalloy_upload_manifest.csv"
    hash_cache = FileHashCache(HASH_CACHE_PATH, rehash=rehash)

    payload = build_cxalloy_report_status(
        rename_manifest,
        upload_manifest,
        tracker_root,
        prior_status_manifest=OUTPUT_PATH,
        hash_cache=hash_cache,
        layout_manifest=DATA_DIR / "layout_plan.json",
    )
    if "upload_scope" not in payload:
        print(f"Warning: CxAlloy upload scope unavailable. Check {tracker_root / 'config' / 'upload_cxalloy_reports.yaml'}")
    write_json_payload(OUTPUT_PATH, payload)
    hash_cache.save()
    summary = payload["summary"]
    print(f"Wrote CxAlloy report status to {OUTPUT_PATH}")
    print(f"CxAlloy PDF hashes reused / recomputed: {hash_cache.hits} / {hash_cache.misses}")
    print(
        "CxAlloy report equipment uploaded / pending: "
        f"{summary['uploaded_equipment']} / {summary['pending_equipment']}"
    )


if __name__ == "__main__":
    main(rehash=True if "--rehash" in sys.argv[1:] else None)
