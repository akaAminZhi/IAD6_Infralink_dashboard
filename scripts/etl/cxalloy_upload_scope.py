"""Project the Tracker's default upload scope for dashboard equipment IDs."""

from __future__ import annotations

import importlib.util
import sys
from contextlib import contextmanager
from pathlib import Path
from types import ModuleType
from typing import Iterable, Iterator, TypedDict


class CxalloyUploadScope(TypedDict):
    equipment_reports_excluded: list[str]
    cable_reports_excluded: list[str]


@contextmanager
def tracker_import_path(tracker_root: Path) -> Iterator[None]:
    """Expose Tracker siblings to imports made while loading the module or its configuration."""
    sys.path.insert(0, str(tracker_root))
    try:
        yield
    finally:
        sys.path.remove(str(tracker_root))


def tracker_uploader(tracker_root: Path) -> ModuleType:
    path = tracker_root / "upload_cxalloy_reports.py"
    name = "_iad6_tracker_cxalloy_upload"
    spec = importlib.util.spec_from_file_location(name, path)
    if not path.is_file() or spec is None or spec.loader is None:
        raise ValueError(f"Cannot load Tracker upload scope from {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    try:
        with tracker_import_path(tracker_root):
            spec.loader.exec_module(module)
    finally:
        sys.modules.pop(name, None)
    return module


def build_upload_scope(tracker_root: Path, equipment_ids: Iterable[str]) -> CxalloyUploadScope | None:
    config = tracker_root / "config" / "upload_cxalloy_reports.yaml"
    if not config.is_file():
        return None
    uploader = tracker_uploader(tracker_root)
    with tracker_import_path(tracker_root):
        settings = uploader.load_upload_config(config)
    # Exclude-filter helpers live in the module the uploader imports as upload_inventory.
    filters = getattr(uploader, "upload_inventory", uploader)
    required = {"exclude", "allow_cable_only", "cable_only_for_excluded_families"}
    if missing := required - settings.keys():
        raise ValueError(f"{config}: missing upload scope settings: {', '.join(sorted(missing))}")

    excludes = settings["exclude"]
    explicit = filters.exclude_filter_values([entry for entry in excludes if isinstance(entry, str)])
    families = tuple(filters.normalize_exclude_value(entry["family_except_r"])
                     for entry in excludes if isinstance(entry, dict))
    cable_exceptions = filters.exclude_filter_values(settings["cable_only_for_excluded_families"])
    equipment_excluded: list[str] = []
    cable_excluded: list[str] = []
    for key in sorted({filters.normalize_exclude_value(value) for value in equipment_ids} - {""}):
        if filters.equipment_is_excluded(key, explicit):
            equipment_excluded.append(key)
            cable_excluded.append(key)
        elif filters.equipment_is_default_skipped(key, families):
            equipment_excluded.append(key)
            if not (settings["allow_cable_only"] and filters.equipment_matches_patterns(key, cable_exceptions)):
                cable_excluded.append(key)
    return {"equipment_reports_excluded": equipment_excluded, "cable_reports_excluded": cable_excluded}
