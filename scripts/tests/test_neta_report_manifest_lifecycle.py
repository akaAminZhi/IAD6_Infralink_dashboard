from __future__ import annotations

import csv
import json
from pathlib import Path

import pytest

from scripts.etl import build_neta_report_manifest as builder


def pdf(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"%PDF-1.4\nfixture\n%%EOF")


@pytest.fixture
def tracker(tmp_path, monkeypatch):
    root = tmp_path / "tracker"
    monkeypatch.delenv("IAD6_EPS_TRACKER_ROOT", raising=False)
    monkeypatch.setattr(builder, "SOURCE_DEFINITIONS", [
        {"source_key": key, "source_label": label, "directory": root / directory,
         "public_directory": tmp_path / "public" / public, "url_base": f"/{public}"}
        for key, label, directory, public in [
            ("downloaded", "Original", "downloads/neta_reports", "neta-reports"),
            ("gc", "GC", "NETA_eport_To_GC", "neta-reports-gc"),
        ]
    ])
    monkeypatch.setattr(builder, "create_public_directory_link", lambda *_: {"status": "created"})
    return root


def state(root: Path, **entry) -> None:
    path = root / "downloads/neta_reports/neta_lifecycle.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"version": 1, "devices": {"eq-1": entry}}), encoding="utf-8")


def rename(root: Path, rows: list[dict[str, str]]) -> None:
    path = root / "NETA_eport_To_GC/rename_manifest.csv"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["source_path", "output_path", "device_name"])
        writer.writeheader()
        writer.writerows(rows)


def test_temporary_reports_map_equipment_and_gc_names_and_exclude_internal_files(tracker):
    original = tracker / "downloads/neta_reports"
    gc = tracker / "NETA_eport_To_GC"
    name = "报告 #1.PDF"
    pdf(original / "_temporary/EQ-1" / name)
    pdf(gc / "_temporary/EQ-1/GC report.pdf")
    pdf(gc / "_temporary/EQ-2/unmapped.pdf")
    for path in ["_staging/EQ-1/a.pdf", "_backups/EQ-1/a.pdf", "_archive/EQ-1/a.pdf",
                 "_replacement/EQ-1/a.pdf", "_temporary/EQ-1/_backup/a.pdf",
                 "_temporary/orphan.pdf", "_quarantine_bad_downloads_1/a.pdf"]:
        pdf(original / path)
    rename(tracker, [{"source_path": f"downloads/neta_reports/_temporary/EQ-1/{name}",
                      "output_path": "NETA_eport_To_GC/_temporary/EQ-1/GC report.pdf"}])
    records = builder.build_neta_report_manifest()["records"]
    assert len(records) == 3
    assert all(r["report_stage"] == "temporary" for r in records)
    assert {r["equipment_id"] for r in records} == {"EQ-1", "EQ-2"}
    assert next(r for r in records if r["report_name"] == "GC report.pdf")["source_report_name"] == name
    assert "%20%231.PDF" in records[0]["url"]
    assert next(r for r in records if r["equipment_id"] == "EQ-2")["source_report_name"] == "unmapped.pdf"


@pytest.mark.parametrize("stage,download_ready,formal_ready,expected", [
    ("temporary", True, True, ["temporary", "temporary"]),
    ("formal", False, False, ["temporary", "temporary"]),
    ("formal", True, False, ["formal", "temporary"]),
    ("formal", True, True, ["formal", "formal"]),
])
def test_ready_formal_reports_replace_only_their_temporary_counterparts(
    tracker, stage, download_ready, formal_ready, expected,
):
    for folder in ["downloads/neta_reports", "NETA_eport_To_GC"]:
        for prefix in ["", "_temporary/"]:
            pdf(tracker / folder / prefix / "EQ-1/report.pdf")
    state(tracker, report_stage=stage, download_ready=download_ready, formal_ready=formal_ready)
    records = builder.build_neta_report_manifest()["records"]
    assert [r["report_stage"] for r in records] == expected
    # Cleanup performed by Tracker is reflected by the next index build.
    if formal_ready and stage == "formal":
        for folder in ["downloads/neta_reports", "NETA_eport_To_GC"]:
            (tracker / folder / "_temporary/EQ-1/report.pdf").unlink()
        assert builder.build_neta_report_manifest()["records"] == records


def test_legacy_formal_and_same_name_other_device_survive(tracker):
    original = tracker / "downloads/neta_reports"
    pdf(original / "EQ-1/report.pdf")
    pdf(original / "_temporary/EQ-1/report.pdf")
    pdf(original / "_temporary/EQ-2/report.pdf")
    records = builder.build_neta_report_manifest()["records"]
    assert {(r["equipment_id"], r["report_stage"]) for r in records} == {
        ("EQ-1", "formal"), ("EQ-2", "temporary"),
    }
    (original / "EQ-1/report.pdf").unlink()
    assert all(r["report_stage"] == "temporary" for r in builder.build_neta_report_manifest()["records"])


def test_published_revision_includes_updates_and_versions_same_name_links(tracker):
    original = tracker / 'downloads/neta_reports/EQ-1'
    gc = tracker / 'NETA_eport_To_GC/EQ-1/GC current.pdf'
    pdf(original / 'Report.pdf')
    pdf(original / 'Updates only.pdf')
    pdf(gc)
    rename(tracker, [{'source_path': str(original / 'Report.pdf'), 'output_path': str(gc), 'device_name': 'EQ-1'}])
    fields = {'report_stage': 'formal', 'download_ready': True, 'formal_ready': True,
              'primary_expected': ['Report.pdf', 'Removed.pdf'], 'expected': ['Report.pdf', 'Updates only.pdf'],
              'download_hashes': {'Report.pdf': 'a' * 64, 'Updates only.pdf': 'b' * 64},
              'organized_hashes': {str(gc.resolve()): 'a' * 64}}
    # Report names for the revision are applied to equipment.json (test_neta_report_revisions).
    state(tracker, temporary_cleaned=True, **fields)
    manifest = builder.build_neta_report_manifest()
    assert 'completed_report_revisions' not in manifest
    assert sorted(row['url'].split('?v=')[-1] for row in manifest['records']) == ['a' * 64, 'a' * 64, 'b' * 64]


def test_environment_root_and_absolute_gc_mapping(tracker, tmp_path, monkeypatch):
    other = tmp_path / "configured-tracker"
    output = other / "NETA_eport_To_GC/_temporary/EQ-1/GC.pdf"
    pdf(output)
    rename(other, [{"source_path": str(other / "downloads/neta_reports/_temporary/EQ-1/original.pdf"),
                    "output_path": str(output), "device_name": "EQ-1"}])
    monkeypatch.setenv("IAD6_EPS_TRACKER_ROOT", str(other))
    manifest = builder.build_neta_report_manifest()
    assert len(manifest["records"]) == 1
    assert manifest["records"][0]["source_report_name"] == "original.pdf"
    assert manifest["source_directories"]["downloaded"]["path"].startswith(str(other))


def test_invalid_lifecycle_fails_instead_of_publishing_unready_formal(tracker):
    path = tracker / "downloads/neta_reports/neta_lifecycle.json"
    path.parent.mkdir(parents=True)
    path.write_text('{"version": 2, "devices": {}}', encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid NETA lifecycle"):
        builder.build_neta_report_manifest()


def test_gc_renames_share_identity_and_flat_legacy_files_keep_device_ownership(tracker):
    gc = tracker / "NETA_eport_To_GC"
    paths = ["_temporary/EQ-1/old-name.pdf", "EQ-1/new-name.pdf", "flat-legacy.pdf"]
    for path in paths:
        pdf(gc / path)
    rename(tracker, [{"source_path": "downloads/neta_reports/EQ-1/original.pdf",
                      "output_path": f"NETA_eport_To_GC/{path}", "device_name": "EQ-1"} for path in paths])
    state(tracker, report_stage="formal", download_ready=True, formal_ready=True)
    rows = builder.build_neta_report_manifest()["records"]
    assert {r["report_name"] for r in rows} == {"new-name.pdf", "flat-legacy.pdf"}
    assert all(r["equipment_id"] == "EQ-1" and r["source_report_name"] == "original.pdf" for r in rows)


def test_conflicting_public_directory_requires_correct_target(tmp_path):
    public = tmp_path / "public"
    source = tmp_path / "source"
    public.mkdir()
    source.mkdir()
    with pytest.raises(ValueError, match="different location"):
        builder.create_public_directory_link(public, source)


@pytest.mark.parametrize("formal_error,source_matches,visible", [
    ("Report identifies another device: IAD06-EQ-2-FB2 PRI. Refresh completed NETA reports.", True, True),
    # A changed download makes the organized copy (and its review) stale.
    ("Report identifies another device: IAD06-EQ-2-FB2 PRI. Refresh completed NETA reports.", False, False),
    ("Unverified formal attachments: Report-02.pdf", True, False),
])
def test_held_formal_set_keeps_only_current_gc_copies(tracker, formal_error, source_matches, visible):
    original = tracker / "downloads/neta_reports/EQ-1/Report-02.pdf"
    gc = tracker / "NETA_eport_To_GC/EQ-1/IAD06-EQ-2-FB2 PRI.pdf"
    pdf(original)
    pdf(gc)
    if not source_matches:
        original.write_bytes(b"%PDF-1.4\nchanged\n%%EOF")
    # Tracker writes repository-relative Windows paths.
    rename(tracker, [{"source_path": r"downloads\neta_reports\EQ-1\Report-02.pdf",
                      "output_path": r"NETA_eport_To_GC\EQ-1\IAD06-EQ-2-FB2 PRI.pdf", "device_name": "EQ-1"}])
    state(tracker, unique_id="EQ-1", report_stage="formal", download_ready=True, formal_ready=False,
          formal_error=formal_error)
    records = builder.build_neta_report_manifest()["records"]
    gc_records = [r for r in records if r["source_key"] == "gc"]
    assert [(r["report_name"], r["source_report_name"], r["report_stage"]) for r in gc_records] == (
        [("IAD06-EQ-2-FB2 PRI.pdf", "Report-02.pdf", "formal")] if visible else [])
    assert all("source_file" not in r for r in records)


def test_wrong_device_reports_merge_held_lifecycle_and_refresh_inventory(tracker):
    blocked = {"name": "Report-02.pdf", "identifier": "IAD06-MDB6-01A-FB2 PRI", "required_slot": "MDB6-01B-FB2 PRI"}
    error = "Report identifies another device: IAD06-MDB6-01A-FB2 PRI. Refresh completed NETA reports."
    path = tracker / "downloads/neta_reports/neta_lifecycle.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"version": 1, "devices": {
        "iad06-mdb6-01b": {"unique_id": "IAD06-MDB6-01B", "report_stage": "formal", "formal_ready": False,
                           "formal_error": error, "ownership_review": [blocked]},
        # Stale records behind another error or a ready set are not shown.
        "iad06-mdb6-03d": {"unique_id": "IAD06-MDB6-03D", "report_stage": "formal", "formal_ready": False,
                           "formal_error": "Unverified formal attachments: a.pdf", "ownership_review": [blocked]},
        "iad06-mdb6-03f": {"unique_id": "IAD06-MDB6-03F", "report_stage": "formal", "formal_ready": True,
                           "formal_error": error, "ownership_review": [blocked]},
    }}), encoding="utf-8")
    inventory = tracker / "downloads/neta_reports/_staging/completed_review/inventory.json"
    inventory.parent.mkdir(parents=True)
    inventory.write_text(json.dumps({"version": 1, "devices": {
        "iad06-mdb6-01b": {"device": "IAD06-MDB6-01B", "ownership_errors": [
            {**blocked, "name": "REPORT-02.pdf"},
            {"name": "Report-05.pdf", "identifier": "IAD06-MDB6-01A-FB5 PRI", "required_slot": "MDB6-01B-FB5 PRI"}]},
        "iad06-pdu6-01b-6": {"device": "IAD06-PDU6-01B-6", "ownership_errors": []},
    }}), encoding="utf-8")
    assert builder.build_neta_report_manifest()["wrong_device_reports"] == [{
        "device_name": "IAD06-MDB6-01B",
        "reports": [blocked, {"name": "Report-05.pdf", "identifier": "IAD06-MDB6-01A-FB5 PRI",
                              "required_slot": "MDB6-01B-FB5 PRI"}],
    }]
