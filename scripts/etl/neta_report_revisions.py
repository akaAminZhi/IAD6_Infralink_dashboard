"""Effective NETA report names after Tracker publishes a completed-report revision.

``--completed-reports refresh`` can replace JC2 main attachments with Infralink
Updates versions. Infralink keeps the replaced attachments, so the JC2 export
still lists them. The equipment ETL applies the published revision here once,
and every page and statistic reads the resulting ``neta_test_report``.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TRACKER_ROOT = PROJECT_ROOT.parent / "IAD6_EPS_Testing_Tracker"
LIFECYCLE_NAME = "neta_lifecycle.json"


@dataclass(frozen=True)
class ReportRevision:
    published: tuple[str, ...]
    """Chosen reports whose original copy Tracker has published locally."""
    superseded: tuple[str, ...]
    """Main attachments present at discovery that the revision replaced."""


def tracker_root(configured: Path | str | None = None) -> Path:
    value = configured or os.environ.get("IAD6_EPS_TRACKER_ROOT")
    return Path(value).resolve() if value else DEFAULT_TRACKER_ROOT


def downloaded_reports_dir(tracker: Path) -> Path:
    return tracker / "downloads" / "neta_reports"


def read_lifecycle(source_directory: Path) -> dict[str, Any]:
    """Tracker lifecycle entries keyed by casefolded device ID."""
    state_path = source_directory / LIFECYCLE_NAME
    if not state_path.exists():
        return {}
    state = json.loads(state_path.read_text(encoding="utf-8"))
    if (not isinstance(state, dict) or state.get("version") != 1
            or not isinstance(state.get("devices"), dict)
            or not all(isinstance(entry, dict) for entry in state["devices"].values())):
        raise ValueError(f"Invalid NETA lifecycle state: {state_path}")
    return {key.casefold(): entry for key, entry in state["devices"].items()}


def is_published_revision(entry: dict[str, Any]) -> bool:
    return ('primary_expected' in entry and entry.get('report_stage') == 'formal'
            and entry.get('formal_ready') is True and entry.get('temporary_cleaned') is True)


def report_key(name: str) -> str:
    return re.sub(r"\s+", " ", name.strip()).casefold()


def load_report_revisions(source_directory: Path) -> dict[str, ReportRevision]:
    """Published revisions keyed by casefolded device ID, from Tracker's original-report folder."""
    lifecycle = read_lifecycle(source_directory)
    folders = ({path.name.casefold(): path for path in source_directory.iterdir() if path.is_dir()}
               if source_directory.is_dir() else {})
    revisions: dict[str, ReportRevision] = {}
    for key, entry in lifecycle.items():
        if not is_published_revision(entry):
            continue
        folder = folders.get(key)
        expected = [name for name in entry.get('expected', []) if isinstance(name, str)]
        published = tuple(name for name in expected if folder is not None
                          and (folder / name).is_file() and (folder / name).stat().st_size > 0)
        chosen = {report_key(name) for name in expected}
        superseded = tuple(name for name in entry['primary_expected']
                           if isinstance(name, str) and report_key(name) not in chosen)
        revisions[key] = ReportRevision(published, superseded)
    return revisions


def split_report_names(value: str | None) -> list[str]:
    return [name.strip() for name in re.split(r"[;\r\n]+", value or "") if name.strip()]


def apply_report_revision(value: str | None, revision: ReportRevision | None) -> str | None:
    """JC2 report names without superseded attachments, plus the published revision.

    JC2 attachments posted after the revision stay, because they signal that
    another refresh is due. Without published files the JC2 value is unchanged.
    """
    if revision is None or not revision.published:
        return value
    superseded = {report_key(name) for name in revision.superseded}
    kept = [name for name in split_report_names(value) if report_key(name) not in superseded]
    names: dict[str, str] = {}
    for name in [*kept, *revision.published]:
        names.setdefault(report_key(name), name)
    return "; ".join(names.values()) or None


def apply_report_revisions(
    records: list[dict[str, Any]], revisions: dict[str, ReportRevision],
) -> list[dict[str, Any]]:
    """New records with effective report names; inputs (possibly cached) stay unchanged."""
    return [
        {**record, "neta_test_report": apply_report_revision(
            record.get("neta_test_report"), revisions.get(str(record.get("equipment_id") or "").casefold()))}
        for record in records
    ]
