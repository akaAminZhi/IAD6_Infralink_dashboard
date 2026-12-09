from __future__ import annotations

import csv
import hashlib
import json
import sys
from pathlib import Path

import pytest

from scripts.etl import cxalloy_upload_scope
from scripts.etl.build_cxalloy_report_status import build_cxalloy_report_status, get_tracker_root


def write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def uploader_group_hash(paths: list[Path]) -> str:
    digest = hashlib.sha256()
    for path in sorted(paths, key=lambda item: item.name.casefold()):
        file_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        digest.update(path.name.encode("utf-8"))
        digest.update(b"\0")
        digest.update(file_hash.encode("ascii"))
        digest.update(b"\0")
    return digest.hexdigest()


def test_upload_scope_follows_tracker_config_for_reports_and_layout_endpoints(tmp_path, monkeypatch):
    uploader = cxalloy_upload_scope.tracker_uploader(get_tracker_root())
    monkeypatch.setattr(cxalloy_upload_scope, "tracker_uploader", lambda root: uploader)
    config = tmp_path / "config" / "upload_cxalloy_reports.yaml"
    config.parent.mkdir()
    settings = {
        "exclude": [{"family_except_r": "CUPP6"}, {"family_except_r": "TX-CUPP6"}, "CUPP6-02F-*"],
        "allow_cable_only": True,
        "cable_only_for_excluded_families": ["CUPP6-*", "TX-CUPP6-*"],
    }
    config.write_text(json.dumps(settings), encoding="utf-8")
    rename = tmp_path / "rename.csv"
    row = {"device_name": "IAD06-CUPP6-04F-3", "output_path": "report.pdf", "status": "copied"}
    write_csv(rename, list(row), [row])
    layout = tmp_path / "layout.json"
    layout.write_text(json.dumps({"cables": [
        {"source_equipment_key": " iad6-tx-cupp6-01a-1 ", "target_equipment_key": "CUPP6-01R"},
        {"source_equipment_key": "CUPP6-02F-1", "target_equipment_key": None},
    ]}), encoding="utf-8")

    payload = build_cxalloy_report_status(rename, tmp_path / "upload.csv", tmp_path, layout_manifest=layout)
    assert payload["upload_scope"] == {
        "equipment_reports_excluded": ["cupp6-02f-1", "cupp6-04f-3", "tx-cupp6-01a-1"],
        "cable_reports_excluded": ["cupp6-02f-1"],
    }
    assert payload["records"][0]["upload_status"] == "missing_pdf"

    settings["cable_only_for_excluded_families"] = ["TX-CUPP6-*"]
    config.write_text(json.dumps(settings), encoding="utf-8")
    payload = build_cxalloy_report_status(rename, tmp_path / "upload.csv", tmp_path, layout_manifest=layout)
    assert payload["upload_scope"]["cable_reports_excluded"] == ["cupp6-02f-1", "cupp6-04f-3"]

    settings["allow_cable_only"] = False
    config.write_text(json.dumps(settings), encoding="utf-8")
    payload = build_cxalloy_report_status(rename, tmp_path / "upload.csv", tmp_path, layout_manifest=layout)
    assert payload["upload_scope"]["cable_reports_excluded"] == payload["upload_scope"]["equipment_reports_excluded"]


def test_upload_scope_loads_live_tracker_config_with_lazy_tracker_imports(monkeypatch):
    tracker_root = get_tracker_root()
    if not (tracker_root / "config" / "upload_cxalloy_reports.yaml").is_file():
        pytest.skip("Tracker upload configuration is unavailable")
    # The Tracker validates some keys by importing sibling modules during config load.
    monkeypatch.delitem(sys.modules, "neta_cxalloy_cable_answer", raising=False)
    path_before = list(sys.path)

    scope = cxalloy_upload_scope.build_upload_scope(tracker_root, ["IAD06-EQ-1"])

    assert scope == {"equipment_reports_excluded": [], "cable_reports_excluded": []}
    assert sys.path == path_before


@pytest.mark.parametrize("stage,batch", [("temporary", "batch-1"), ("temporary", ""), ("formal", "batch-2")])
@pytest.mark.parametrize("change", ["none", "content", "batch", "failed", "added", "shared_pdf", "renamed_with_shared_pdf"])
def test_lifecycle_uploads_verify_equipment_and_cables_without_neta_completion(tmp_path, stage, batch, change):
    equipment, cable = tmp_path / "TX6-01B.pdf", tmp_path / "FD01-TX6-01B.pdf"
    equipment.write_bytes(b"equipment report")
    cable.write_bytes(b"cable report")
    rows = [{"device_name": "IAD06-TX6-01B", "source_path": f"downloads/{path.name}",
             "output_path": str(path), "parsed_source": kind, "status": "copied"}
            for path, kind in [(equipment, "OCR_ASSET"), (cable, "MV_CABLE")]]
    digest = hashlib.sha256(f"{stage}:{batch}:{uploader_group_hash([equipment, cable])}".encode()).hexdigest()
    upload = {"target_equipment": "TX6-01B", "status": "uploaded", "sha256": digest,
              "source_path": ";".join(row["source_path"] for row in rows),
              "pdf_path": f"{equipment};{cable}", "report_stage": stage, "batch_id": batch}
    if change == "content":
        cable.write_bytes(b"changed cable")
    elif change == "batch":
        upload["batch_id"] = "incorrect-batch"
    elif change == "failed":
        upload["status"] = "upload_failed"
    elif change == "added":
        extra = tmp_path / "new-cable.pdf"
        extra.write_bytes(b"new cable")
        rows.append({**rows[-1], "source_path": "downloads/new-cable.pdf", "output_path": str(extra)})
    elif change in {"shared_pdf", "renamed_with_shared_pdf"}:
        rows.append({**rows[-1], "source_path": "downloads/another-reference.pdf"})
        upload["source_path"] += ";downloads/another-reference.pdf"
        if change == "renamed_with_shared_pdf":
            renamed = equipment.with_name("corrected-equipment.pdf")
            equipment.rename(renamed)
            rows[0]["output_path"] = str(renamed)
            equipment = renamed
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    write_csv(upload_manifest, list(upload), [upload])
    result = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"][0]
    statuses = {report["report_name"]: report["upload_status"] for report in result["reports"]}
    if change in {"none", "added", "shared_pdf", "renamed_with_shared_pdf"}:
        assert statuses[equipment.name] == statuses[cable.name] == "uploaded"
        if change == "added":
            assert statuses["new-cable.pdf"] == "pending"
    else:
        assert all(status != "uploaded" for status in statuses.values())
    assert result["upload_status"] == ("uploaded" if change in {"none", "shared_pdf", "renamed_with_shared_pdf"} else "pending")


def test_supporting_images_do_not_count_as_cxalloy_reports(tmp_path: Path) -> None:
    report = tmp_path / "MDB6-02D.PDF"
    report.write_bytes(b"uploaded equipment report")
    device = {"device_name": "IAD06-MDB6-02D", "status": "skipped_existing"}
    rows = [
        {**device, "source_path": "source/report.pdf", "output_path": report.name, "parsed_source": "ASSET"},
        {**device, "source_path": "source/photo.JPG", "output_path": "photo.JPG", "parsed_source": "ASSET"},
        {**device, "source_path": "source/photo.pdf", "output_path": "supporting.pdf", "parsed_source": "SUPPORTING_IMAGE"},
        {**device, "source_path": r"C:\source\scan.TIFF", "output_path": "legacy.pdf", "parsed_source": "ASSET"},
        {**device, "device_name": "IAD06-IMAGE-ONLY", "source_path": "source/only.jpg",
         "output_path": "only.jpg", "parsed_source": "SUPPORTING_IMAGE"},
    ]
    for row in rows[1:]:
        (tmp_path / row["output_path"]).write_bytes(b"supporting image")
    upload = {"target_equipment": "MDB6-02D", "status": "uploaded", "sha256": uploader_group_hash([report])}
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    write_csv(upload_manifest, list(upload), [upload])

    result = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    assert result["summary"]["pending_equipment"] == 0
    assert result["summary"]["expected_report_files"] == 1
    record, = result["records"]
    assert record["equipment_id"] == device["device_name"]
    assert record["upload_status"] == "uploaded"
    assert [(item["report_name"], item["upload_status"]) for item in record["reports"]] == [(report.name, "uploaded")]


@pytest.mark.parametrize("case", ["current", "snapshot", "deleted", "temporary"])
def test_completed_refresh_retains_only_proven_formal_files(tmp_path: Path, case: str) -> None:
    equipment, revised, cable, added = [tmp_path / f"{name}.pdf" for name in
                                       ("equipment", "revised", "cable", "added")]
    for path in (equipment, revised, cable, added):
        path.write_bytes(path.stem.encode())
    previous = [
        {"source_path": f"downloads/{path.name}", "device_name": "IAD06-EQ-1",
         "parsed_source": kind, "output_path": path.name, "status": "copied",
         "source_sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "report_stage": "formal",
         "batch_id": "old"}
        for path, kind in ((equipment, "ASSET"), (revised, "ASSET"), (cable, "MV_CABLE"))
    ]
    # One physical cable can be referenced by several source rows in the upload receipt.
    previous.append({**previous[-1], "source_path": "downloads/other-cable-reference.pdf"})
    stage = "temporary" if case == "temporary" else "formal"
    package_hash = uploader_group_hash([equipment, revised, cable])
    receipt = {"target_equipment": "EQ-1", "status": "uploaded", "report_stage": stage, "batch_id": "old",
               "source_path": ";".join(row["source_path"] for row in previous),
               "pdf_path": ";".join(path.name for path in (equipment, revised, cable)),
               "sha256": hashlib.sha256(f"{stage}:old:{package_hash}".encode()).hexdigest()}
    current = [{**row, "batch_id": "new"} for row in previous]
    current.append({**current[0], "source_path": "downloads/added.pdf", "output_path": added.name,
                    "source_sha256": hashlib.sha256(added.read_bytes()).hexdigest()})

    if case == "snapshot":
        before = tmp_path / "downloads/neta_reports/_staging/completed_review/transactions/txn/before"
        write_csv(before / "7", list(previous[0]), previous)
        (before / "8").write_text("{}", encoding="utf-8")
        revised.write_bytes(b"changed")
        current[1]["source_sha256"] = hashlib.sha256(revised.read_bytes()).hexdigest()

    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(current[0]), current)
    history = [receipt]
    if case == "deleted":
        history.append({**receipt, "status": "cleanup_deleted"})
        history.append({**receipt, "status": "skipped_manifest_uploaded"})
    write_csv(upload_manifest, list(receipt), history)

    record, = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"]
    uploaded = {report["report_name"] for report in record["reports"] if report["upload_status"] == "uploaded"}
    assert record["upload_status"] == "pending"
    assert uploaded == {
        "current": {equipment.name, revised.name, cable.name},
        "snapshot": {equipment.name, cable.name},
        "deleted": set(),
        "temporary": set(),
    }[case]


@pytest.mark.parametrize("revision", ["failed_original", "adopted_update"])
def test_reset_temporary_files_match_only_the_latest_formal_upload(tmp_path: Path, revision: str) -> None:
    """After a NETA Complete reset, bytes already on CxAlloy are not pending again."""
    sha = lambda data: hashlib.sha256(data).hexdigest()
    same, failed, revised, new = b"unchanged report", b"failed original", b"adopted update", b"new report"
    temporary = tmp_path / "_temporary" / "EQ-1"
    temporary.mkdir(parents=True)
    current_bytes = {"same.pdf": same, "fb5.pdf": failed if revision == "failed_original" else revised,
                     "new.pdf": new}
    for name, data in current_bytes.items():
        (temporary / name).write_bytes(data)
    device = {"device_name": "IAD06-EQ-1", "parsed_source": "ASSET"}
    current = [{**device, "source_path": f"downloads/_temporary/EQ-1/{name}", "output_path": str(temporary / name),
                "status": "copied", "source_sha256": sha(data), "report_stage": "temporary", "batch_id": "temp"}
               for name, data in current_bytes.items()]
    receipts, retired = [], []
    # July formal set (with the failed report), then the 12-03 replacement with the adopted update.
    for batch, uploaded_at, fb5 in (("older", "2026-07-15T10:00:00-04:00", failed),
                                    ("latest", "2026-12-03T13:51:45-05:00", revised)):
        files = {"same.pdf": same, "fb5.pdf": fb5}
        retired += [{**device, "source_path": f"downloads/EQ-1/{name}", "output_path": f"EQ-1/{name}",
                     "status": "superseded", "source_sha256": sha(data), "report_stage": "formal",
                     "batch_id": batch} for name, data in files.items()]
        package = hashlib.sha256()
        for name in sorted(files, key=str.casefold):
            package.update(name.encode() + b"\0" + sha(files[name]).encode() + b"\0")
        receipts.append({"target_equipment": "EQ-1", "status": "uploaded", "report_stage": "formal",
                         "batch_id": batch, "uploaded_at": uploaded_at, "pdf_path": "EQ-1/same.pdf;EQ-1/fb5.pdf",
                         "source_path": "downloads/EQ-1/same.pdf;downloads/EQ-1/fb5.pdf",
                         "sha256": hashlib.sha256(f"formal:{batch}:{package.hexdigest()}".encode()).hexdigest()})
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(current[0]), current + retired)
    write_csv(upload_manifest, list(receipts[0]), receipts)

    record, = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"]
    statuses = {report["report_name"]: report["upload_status"] for report in record["reports"]}
    assert statuses == {"same.pdf": "uploaded", "new.pdf": "pending",
                        "fb5.pdf": "pending" if revision == "failed_original" else "uploaded"}
    assert record["upload_status"] == "pending"


def test_current_hash_controls_uploaded_status(tmp_path: Path) -> None:
    gc_dir = tmp_path / "NETA_eport_To_GC" / "IAD06-PDU6-01A-1"
    first = gc_dir / "first.pdf"
    second = gc_dir / "second.pdf"
    gc_dir.mkdir(parents=True)
    first.write_bytes(b"first")
    second.write_bytes(b"second")
    rename_manifest = tmp_path / "NETA_eport_To_GC" / "rename_manifest.csv"
    upload_manifest = tmp_path / "NETA_eport_To_GC" / "cxalloy_upload_manifest.csv"
    rename_fields = ["device_name", "output_path", "status"]
    write_csv(
        rename_manifest,
        rename_fields,
        [
            {
                "device_name": "IAD06-PDU6-01A-1",
                "output_path": str(first.relative_to(tmp_path)),
                "status": "copied",
            },
            {
                "device_name": "IAD06-PDU6-01A-1",
                "output_path": str(second.relative_to(tmp_path)),
                "status": "skipped_existing",
            },
        ],
    )
    upload_fields = ["target_equipment", "sha256", "status", "error", "uploaded_at"]
    write_csv(
        upload_manifest,
        upload_fields,
        [
            {
                "target_equipment": "PDU6-01A-1",
                "sha256": uploader_group_hash([first, second]),
                "status": "uploaded",
                "error": "",
                "uploaded_at": "2026-07-16T10:00:00-04:00",
            }
        ],
    )

    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)

    assert payload["summary"]["uploaded_equipment"] == 1
    assert payload["records"][0]["upload_status"] == "uploaded"
    assert payload["records"][0]["expected_report_count"] == 2

    second.write_bytes(b"updated report")
    changed = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    assert changed["summary"]["pending_equipment"] == 1
    assert changed["records"][0]["upload_status"] == "pending"


@pytest.mark.parametrize("change, expected", [("unchanged", "uploaded"), ("changed", "pending"), ("missing", "missing_pdf")])
def test_multiple_sources_for_one_pdf_use_unique_package_hash(
    tmp_path: Path, change: str, expected: str,
) -> None:
    equipment = tmp_path / "equipment.pdf"
    cable = tmp_path / "FDR.pdf"
    equipment.write_bytes(b"equipment report")
    cable.write_bytes(b"shared feeder report")
    rows = [
        {"device_name": "IAD06-CDS6-03R-2", "source_path": "source/equipment.pdf",
         "output_path": equipment.name, "status": "copied"},
        *[{"device_name": "IAD06-CDS6-03R-2", "source_path": f"source/feeder-{index}.pdf",
           "output_path": cable.name, "status": "skipped_existing"} for index in range(4)],
    ]
    upload = {"target_equipment": "CDS6-03R-2", "status": "uploaded",
              "sha256": uploader_group_hash([equipment, cable]),
              "source_path": "; ".join(row["source_path"] for row in rows),
              "pdf_path": f"{equipment.name}; {cable.name}"}
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    write_csv(upload_manifest, list(upload), [upload])
    if change == "changed":
        cable.write_bytes(b"changed feeder report")
    elif change == "missing":
        cable.unlink()

    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    record = payload["records"][0]
    assert record["upload_status"] == expected
    assert record["expected_report_count"] == 2
    assert record["available_report_count"] == (1 if change == "missing" else 2)
    assert record["report_names"] == ["equipment.pdf", "FDR.pdf"]
    assert record["missing_report_names"] == (["FDR.pdf"] if change == "missing" else [])
    assert payload["summary"]["expected_report_files"] == 2
    if change == "unchanged":
        assert record["current_sha256"] == upload["sha256"]


def test_missing_pdf_and_latest_failure_are_preserved(tmp_path: Path) -> None:
    rename_manifest = tmp_path / "NETA_eport_To_GC" / "rename_manifest.csv"
    upload_manifest = tmp_path / "NETA_eport_To_GC" / "cxalloy_upload_manifest.csv"
    write_csv(
        rename_manifest,
        ["device_name", "output_path", "status"],
        [
            {
                "device_name": "ATS6-01A-1",
                "output_path": "NETA_eport_To_GC/IAD06-ATS6-01A-1/missing.pdf",
                "status": "copied",
            }
        ],
    )
    write_csv(
        upload_manifest,
        ["target_equipment", "sha256", "status", "error", "uploaded_at"],
        [
            {
                "target_equipment": "ATS6-01A-1",
                "sha256": "old",
                "status": "upload_failed",
                "error": "Could not save file.",
                "uploaded_at": "2026-07-16T11:00:00-04:00",
            }
        ],
    )

    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    record = payload["records"][0]

    assert record["equipment_id"] == "IAD06-ATS6-01A-1"
    assert record["upload_status"] == "missing_pdf"
    assert record["missing_report_names"] == ["missing.pdf"]
    assert record["last_attempt_status"] == "upload_failed"
    assert record["last_attempt_error"] == "Could not save file."


def test_missing_manifests_produce_empty_status(tmp_path: Path) -> None:
    payload = build_cxalloy_report_status(
        tmp_path / "missing_rename.csv",
        tmp_path / "missing_upload.csv",
        tmp_path,
    )

    assert payload["records"] == []
    assert payload["summary"]["pending_equipment"] == 0


def test_duplicate_pdf_content_under_new_source_does_not_become_pending(tmp_path: Path) -> None:
    first = tmp_path / "original.pdf"
    duplicate = tmp_path / "renamed.pdf"
    first.write_bytes(b"same report")
    duplicate.write_bytes(b"same report")
    rename_manifest = tmp_path / "rename.csv"
    upload_manifest = tmp_path / "upload.csv"
    rows = [{"device_name": "IAD06-PDU6-01A-1", "source_path": source,
             "output_path": path.name, "status": "copied"}
            for source, path in [("source/first.pdf", first), ("source/second.pdf", duplicate)]]
    write_csv(rename_manifest, list(rows[0]), rows)
    uploaded = {"target_equipment": "PDU6-01A-1", "source_path": "source/first.pdf",
                "pdf_path": first.name, "sha256": uploader_group_hash([first]), "status": "uploaded"}
    write_csv(upload_manifest, list(uploaded), [uploaded])
    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    assert payload["summary"]["uploaded_equipment"] == 1
    assert payload["summary"]["pending_equipment"] == 0


def test_prior_status_preserves_uploaded_hash_across_machines(tmp_path: Path) -> None:
    gc_dir = tmp_path / "NETA_eport_To_GC" / "IAD06-PDU6-01A-1"
    report = gc_dir / "report.pdf"
    gc_dir.mkdir(parents=True)
    report.write_bytes(b"same report on both machines")
    rename_manifest = tmp_path / "NETA_eport_To_GC" / "rename_manifest.csv"
    upload_manifest = tmp_path / "NETA_eport_To_GC" / "missing_upload_manifest.csv"
    prior_status = tmp_path / "cxalloy_report_status.json"
    write_csv(
        rename_manifest,
        ["device_name", "output_path", "status"],
        [
            {
                "device_name": "IAD06-PDU6-01A-1",
                "output_path": str(report.relative_to(tmp_path)),
                "status": "copied",
            }
        ],
    )
    current_hash = uploader_group_hash([report])
    prior_status.write_text(
        json.dumps(
            {
                "records": [
                    {
                        "equipment_id": "IAD06-PDU6-01A-1",
                        "target_equipment": "PDU6-01A-1",
                        "upload_status": "uploaded",
                        "current_sha256": current_hash,
                        "last_attempt_status": "uploaded",
                        "last_attempt_at": "2026-08-06T09:00:00-04:00",
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    payload = build_cxalloy_report_status(
        rename_manifest,
        upload_manifest,
        tmp_path,
        prior_status_manifest=prior_status,
    )

    assert payload["summary"]["uploaded_equipment"] == 1
    assert payload["records"][0]["upload_status"] == "uploaded"
    assert payload["records"][0]["last_attempt_status"] == "uploaded"

    report.write_bytes(b"updated report must be uploaded again")
    changed = build_cxalloy_report_status(
        rename_manifest,
        upload_manifest,
        tmp_path,
        prior_status_manifest=prior_status,
    )
    assert changed["records"][0]["upload_status"] == "pending"


@pytest.mark.parametrize(
    "change, expected",
    [
        ("renamed", "uploaded"),
        ("skipped_existing_on_site", "uploaded"),
        ("content", "pending"),
        ("added", "pending"),
        ("removed", "pending"),
        ("duplicate_source", "pending"),
        ("missing_source", "pending"),
        ("incomplete_paths", "pending"),
        ("failed", "pending"),
        ("other_target", "pending"),
        ("missing_pdf", "missing_pdf"),
    ],
)
def test_uploaded_reports_survive_renaming_only(
    tmp_path: Path, change: str, expected: str,
) -> None:
    first = tmp_path / "first.pdf"
    second = tmp_path / "second.pdf"
    first.write_bytes(b"first report")
    second.write_bytes(b"second report")
    uploaded_hash = uploader_group_hash([first, second])
    first.rename(tmp_path / "first__2.pdf")
    second.rename(tmp_path / "second__9.pdf")
    # Current manifest order differs from the uploaded package order.
    rows = [
        {"device_name": "IAD06-PDU6-03D-4", "source_path": "downloads/02.pdf",
         "output_path": "second__9.pdf", "status": "copied"},
        {"device_name": "IAD06-PDU6-03D-4", "source_path": "downloads/01.pdf",
         "output_path": "first__2.pdf", "status": "skipped_existing"},
    ]
    upload = {
        "target_equipment": "PDU6-03D-4", "sha256": uploaded_hash,
        "source_path": r"downloads\01.pdf; downloads\02.pdf",
        "pdf_path": r"C:\remote\first.pdf; C:\remote\second.pdf",
        "status": "uploaded",
    }
    if change == "content":
        (tmp_path / "first__2.pdf").write_bytes(b"changed report")
    elif change == "added":
        (tmp_path / "extra.pdf").write_bytes(b"extra")
        rows.append({**rows[0], "source_path": "downloads/03.pdf", "output_path": "extra.pdf"})
    elif change == "removed":
        rows.pop()
    elif change == "duplicate_source":
        rows[1]["source_path"] = rows[0]["source_path"]
    elif change == "missing_source":
        rows[1]["source_path"] = ""
    elif change == "incomplete_paths":
        upload["pdf_path"] = r"C:\remote\first.pdf"
    elif change == "failed":
        upload["status"] = "upload_failed"
    elif change == "other_target":
        upload["target_equipment"] = "PDU6-03D-6"
    elif change == "skipped_existing_on_site":
        upload["status"] = change
    elif change == "missing_pdf":
        (tmp_path / "first__2.pdf").unlink()
    rename_manifest = tmp_path / "rename.csv"
    upload_manifest = tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    write_csv(upload_manifest, list(upload), [upload])
    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)
    assert payload["records"][0]["upload_status"] == expected


@pytest.mark.parametrize("cable_kind", ["LV_CABLE", "MV_CABLE"])
def test_downloaded_cables_have_independent_verified_upload_status(
    tmp_path: Path, cable_kind: str,
) -> None:
    equipment, old_cable, new_cable = [tmp_path / name for name in (
        "equipment.pdf", "old-cable.pdf", "ATR-REMARK.pdf",
    )]
    for path in (equipment, old_cable, new_cable):
        path.write_bytes(path.name.encode())
    rows = [
        {"device_name": "IAD06-MDS6-01D", "source_path": f"downloads/{path.name}",
         "output_path": path.name, "parsed_source": kind, "status": "copied"}
        for path, kind in ((equipment, "OCR_ASSET"), (old_cable, cable_kind), (new_cable, cable_kind))
    ]
    # Two cable references can share a physical PDF, regardless of its filename.
    rows.append({**rows[-1], "source_path": "downloads/another-cable-reference.pdf"})
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    uploaded = {
        "target_equipment": "MDS6-01D", "status": "uploaded",
        "source_path": ";".join(row["source_path"] for row in rows[:2]),
        "pdf_path": f"{equipment.name};{old_cable.name}",
        "sha256": uploader_group_hash([equipment, old_cable]),
    }
    failed = {**uploaded, "status": "upload_failed", "source_path": rows[2]["source_path"],
              "pdf_path": new_cable.name, "sha256": uploader_group_hash([new_cable])}
    write_csv(upload_manifest, list(uploaded), [uploaded, failed])

    record = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"][0]
    reports = {report["report_name"]: report for report in record["reports"]}
    assert record["upload_status"] == "pending"
    assert len(reports) == 3
    assert reports[equipment.name]["report_kind"] == "equipment"
    assert reports[equipment.name]["upload_status"] == "uploaded"
    assert reports[old_cable.name]["report_kind"] == "cable"
    assert reports[old_cable.name]["upload_status"] == "uploaded"
    assert reports[new_cable.name]["report_kind"] == "cable"
    assert reports[new_cable.name]["upload_status"] == "pending"

    # Preserve proven file contents even if history is absent on another machine,
    # new cables arrive, or already-uploaded files are renamed locally.
    prior_status = tmp_path / "prior.json"
    prior_status.write_text(json.dumps({"records": [record]}), encoding="utf-8")
    write_csv(upload_manifest, list(uploaded), [])
    equipment.rename(tmp_path / "equipment-renamed.pdf")
    rows[0]["output_path"] = "equipment-renamed.pdf"
    write_csv(rename_manifest, list(rows[0]), rows)
    rebuilt = build_cxalloy_report_status(
        rename_manifest, upload_manifest, tmp_path, prior_status,
    )["records"][0]
    statuses = {report["report_name"]: report["upload_status"] for report in rebuilt["reports"]}
    assert statuses == {"equipment-renamed.pdf": "uploaded", "old-cable.pdf": "uploaded", "ATR-REMARK.pdf": "pending"}

    (tmp_path / "equipment-renamed.pdf").write_bytes(b"changed contents")
    old_cable.unlink()
    changed = build_cxalloy_report_status(
        rename_manifest, upload_manifest, tmp_path, prior_status,
    )["records"][0]
    statuses = {report["report_name"]: report["upload_status"] for report in changed["reports"]}
    assert statuses["equipment-renamed.pdf"] != "uploaded"
    assert statuses[old_cable.name] == "missing_pdf"


def test_changed_historical_pdf_needs_review_and_other_targets_do_not_prove_upload(tmp_path: Path) -> None:
    report = tmp_path / "cable.pdf"
    report.write_bytes(b"old contents")
    old_hash = uploader_group_hash([report])
    report.write_bytes(b"new contents")
    row = {"device_name": "IAD06-EQ-1", "source_path": "source/cable.pdf",
           "output_path": report.name, "parsed_source": "LV_CABLE", "status": "copied"}
    upload = {"target_equipment": "EQ-1", "source_path": row["source_path"],
              "pdf_path": report.name, "sha256": old_hash, "status": "uploaded"}
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(row), [row])
    write_csv(upload_manifest, list(upload), [upload, {
        **upload, "target_equipment": "EQ-OTHER", "sha256": uploader_group_hash([report]),
    }])
    record = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"][0]
    assert record["reports"][0]["upload_status"] == "review_required"


@pytest.mark.parametrize("case, expected", [
    ("wrong_answer", "pending"),
    ("correct_answer", "uploaded"),
    ("not_found", "pending"),
    ("cache_only_not_found", "pending"),
    ("cleanup_deleted", "pending"),
    ("cache_only_cleanup_deleted", "pending"),
    ("recovered_after_cleanup", "uploaded"),
    ("upload_failed", "uploaded"),
    ("auth_required", "uploaded"),
    ("recovered_upload", "uploaded"),
    ("recovered_site_check", "uploaded"),
])
def test_bad_history_revokes_package_and_per_file_caches(tmp_path: Path, case: str, expected: str) -> None:
    report = tmp_path / "IAD06-TX-HTP6-01E.pdf"
    report.write_bytes(b"equipment NETA report")
    source = "downloads/neta_reports/TX/report.pdf"
    row = {"device_name": "IAD06-TX-HTP6-01E", "source_path": source,
           "output_path": report.name, "parsed_source": "ASSET", "status": "copied"}
    success = {"target_equipment": "TX-HTP6-01E", "source_path": source,
               "pdf_path": str(report), "sha256": uploader_group_hash([report]),
               "status": "uploaded", "error": "", "uploaded_at": "2026-06-30T06:50:23-04:00"}
    skip = {**success, "status": "skipped_manifest_uploaded", "uploaded_at": "2026-10-19T08:00:00-04:00"}
    rows = [success]
    invalidation = "cleanup_deleted" if "cleanup" in case else "equipment_not_found"
    if case in {"wrong_answer", "correct_answer"}:
        rows[0] = {**success, "status": "skipped_existing_on_site",
                   "pdf_path": r"C:\old\IAD06-TX-HTP6-01E.pdf",
                   "error": f"CxAlloy row already has answer file: {'IAD06-ATS-TX-HTP6-01E.pdf' if case == 'wrong_answer' else report.name}."}
    else:
        failure = case if case in {"upload_failed", "auth_required"} else invalidation
        rows.append({**success, "status": failure, "error": failure,
                     "uploaded_at": "2026-10-19T07:21:52-04:00"})
    rows.append(skip)
    if case.startswith("recovered_"):
        recovery = "skipped_existing_on_site" if case == "recovered_site_check" else "uploaded"
        rows.append({**success, "status": recovery, "uploaded_at": "2026-10-19T09:00:00-04:00"})
    rename_manifest, upload_manifest, prior = [tmp_path / name for name in ("rename.csv", "upload.csv", "prior.json")]
    write_csv(rename_manifest, list(row), [row])
    write_csv(upload_manifest, list(success), [] if case.startswith("cache_only_") else rows)
    # Both caches are deliberately stale: neither may override raw invalidation.
    cached = {"equipment_id": row["device_name"], "upload_status": "uploaded",
              "current_sha256": success["sha256"], "report_names": [report.name],
              "last_attempt_status": invalidation if case.startswith("cache_only_") else "uploaded",
              "reports": [{"report_name": report.name, "report_kind": "equipment", "upload_status": "uploaded",
                           "sha256": hashlib.sha256(report.read_bytes()).hexdigest()}]}
    prior.write_text(json.dumps({"records": [cached]}), encoding="utf-8")
    for _ in range(2):
        payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path, prior)
        record = payload["records"][0]
        assert record["upload_status"] == expected
        assert record["reports"][0]["upload_status"] == expected
        prior.write_text(json.dumps(payload), encoding="utf-8")


def _hash_cache_fixture(tmp_path: Path) -> tuple[Path, Path, Path]:
    report = tmp_path / "NETA_eport_To_GC" / "IAD06-PDU6-01A-1" / "report.pdf"
    report.parent.mkdir(parents=True)
    report.write_bytes(b"original")
    rename_manifest = tmp_path / "NETA_eport_To_GC" / "rename_manifest.csv"
    write_csv(rename_manifest, ["device_name", "output_path", "status"], [{
        "device_name": "IAD06-PDU6-01A-1",
        "output_path": str(report.relative_to(tmp_path)),
        "status": "copied",
    }])
    upload_manifest = tmp_path / "NETA_eport_To_GC" / "cxalloy_upload_manifest.csv"
    write_csv(upload_manifest, ["target_equipment", "sha256", "status", "error", "uploaded_at"], [{
        "target_equipment": "PDU6-01A-1",
        "sha256": uploader_group_hash([report]),
        "status": "uploaded",
        "error": "",
        "uploaded_at": "2026-07-16T10:00:00-04:00",
    }])
    return report, rename_manifest, upload_manifest


def _build_with_cache(tmp_path: Path, cache_path: Path, rehash: bool = False):
    from scripts.etl.build_cxalloy_report_status import FileHashCache

    rename_manifest = tmp_path / "NETA_eport_To_GC" / "rename_manifest.csv"
    upload_manifest = tmp_path / "NETA_eport_To_GC" / "cxalloy_upload_manifest.csv"
    cache = FileHashCache(cache_path, rehash=rehash)
    payload = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path, hash_cache=cache)
    cache.save()
    return payload, cache


def test_hash_cache_reuses_unchanged_pdf_hash(tmp_path: Path, monkeypatch) -> None:
    import scripts.etl.build_cxalloy_report_status as module

    _hash_cache_fixture(tmp_path)
    cache_path = tmp_path / "cache.json"
    first, cache = _build_with_cache(tmp_path, cache_path)
    assert (cache.hits, cache.misses) == (0, 1)
    assert first["records"][0]["upload_status"] == "uploaded"

    def fail(_: Path) -> str:
        raise AssertionError("unchanged PDF must not be reopened")

    monkeypatch.setattr(module, "sha256_file", fail)
    second, cache = _build_with_cache(tmp_path, cache_path)
    assert (cache.hits, cache.misses) == (1, 0)
    assert second["records"] == first["records"]


def test_hash_cache_rehashes_changed_pdf(tmp_path: Path) -> None:
    import os

    report, _, _ = _hash_cache_fixture(tmp_path)
    cache_path = tmp_path / "cache.json"
    _build_with_cache(tmp_path, cache_path)
    original = report.stat()
    report.write_bytes(b"replaced")  # same size as "original"
    os.utime(report, ns=(original.st_atime_ns, original.st_mtime_ns + 1_000_000_000))

    payload, cache = _build_with_cache(tmp_path, cache_path)
    assert (cache.hits, cache.misses) == (0, 1)
    assert payload["records"][0]["upload_status"] == "pending"
    assert json.loads(cache_path.read_text())["files"].popitem()[1]["sha256"] == hashlib.sha256(b"replaced").hexdigest()


@pytest.mark.parametrize("content", ["not json", '{"version": 999, "files": {}}', '{"version": 1, "files": []}'])
def test_hash_cache_ignores_corrupt_or_outdated_cache(tmp_path: Path, content: str) -> None:
    _hash_cache_fixture(tmp_path)
    cache_path = tmp_path / "cache.json"
    cache_path.write_text(content)
    payload, cache = _build_with_cache(tmp_path, cache_path)
    assert (cache.hits, cache.misses) == (0, 1)
    assert payload["records"][0]["upload_status"] == "uploaded"
    assert json.loads(cache_path.read_text())["version"] == 1


def test_hash_cache_rehash_ignores_poisoned_entry(tmp_path: Path) -> None:
    _hash_cache_fixture(tmp_path)
    cache_path = tmp_path / "cache.json"
    _build_with_cache(tmp_path, cache_path)
    cache = json.loads(cache_path.read_text())
    for entry in cache["files"].values():
        entry["sha256"] = "0" * 64
    cache_path.write_text(json.dumps(cache))

    poisoned, _ = _build_with_cache(tmp_path, cache_path)
    assert poisoned["records"][0]["upload_status"] == "pending"
    rehashed, cache = _build_with_cache(tmp_path, cache_path, rehash=True)
    assert (cache.hits, cache.misses) == (0, 1)
    assert rehashed["records"][0]["upload_status"] == "uploaded"


def _package_sha(files: dict[str, bytes], stage: str, batch: str) -> str:
    package = hashlib.sha256()
    for name in sorted(files, key=str.casefold):
        package.update(name.encode() + b"\0" + hashlib.sha256(files[name]).hexdigest().encode() + b"\0")
    return hashlib.sha256(f"{stage}:{batch}:{package.hexdigest()}".encode()).hexdigest()


@pytest.mark.parametrize("partial_uploaded", [False, True])
def test_held_formal_set_lists_formal_files_once(tmp_path: Path, partial_uploaded: bool) -> None:
    """Tracker keeps the temporary folder while a report names another device; count each file once."""
    sha = lambda data: hashlib.sha256(data).hexdigest()
    earlier = {"EQ-1-PM.pdf": b"pm", "EQ-3-CT.pdf": b"wrong device", "FDR-EQ-1.pdf": b"cable"}
    current = {**earlier, "EQ-1-SEC.pdf": b"new secondary"}
    device = {"device_name": "IAD06-EQ-1"}
    rows = []
    for stage, batch, files, folder in (("temporary", "temp", earlier, tmp_path / "_temporary" / "EQ-1"),
                                        ("formal", "formal", current, tmp_path / "EQ-1")):
        folder.mkdir(parents=True)
        for name, data in files.items():
            (folder / name).write_bytes(data)
            rows.append({**device, "parsed_source": "LV_CABLE" if name.startswith("FDR") else "ASSET",
                         "source_path": f"downloads/{stage}/EQ-1/{name}", "output_path": str(folder / name),
                         "status": "skipped_existing", "source_sha256": sha(data),
                         "report_stage": stage, "batch_id": batch})
    receipts = [{"target_equipment": "EQ-1", "status": "uploaded", "report_stage": "temporary", "batch_id": "temp",
                 "uploaded_at": "2026-12-01T10:00:00-05:00",
                 "pdf_path": ";".join(f"_temporary/EQ-1/{name}" for name in sorted(earlier)),
                 "source_path": ";".join(f"downloads/temporary/EQ-1/{name}" for name in sorted(earlier)),
                 "sha256": _package_sha(earlier, "temporary", "temp")}]
    if partial_uploaded:
        attached = {name: data for name, data in current.items() if name != "EQ-3-CT.pdf"}
        receipts.append({"target_equipment": "EQ-1", "status": "uploaded_partial", "report_stage": "formal",
                         "batch_id": "formal", "uploaded_at": "2026-12-09T12:00:00-05:00",
                         "pdf_path": ";".join(f"EQ-1/{name}" for name in sorted(attached)),
                         "source_path": ";".join(f"downloads/formal/EQ-1/{name}" for name in sorted(attached)),
                         "sha256": _package_sha(attached, "formal", "formal")})
    rename_manifest, upload_manifest = tmp_path / "rename.csv", tmp_path / "upload.csv"
    write_csv(rename_manifest, list(rows[0]), rows)
    write_csv(upload_manifest, list(receipts[0]), receipts)

    record, = build_cxalloy_report_status(rename_manifest, upload_manifest, tmp_path)["records"]
    statuses = {report["report_name"]: report["upload_status"] for report in record["reports"]}
    assert record["expected_report_count"] == len(statuses) == 4
    assert statuses == {"EQ-1-PM.pdf": "uploaded", "EQ-3-CT.pdf": "uploaded", "FDR-EQ-1.pdf": "uploaded",
                        "EQ-1-SEC.pdf": "uploaded" if partial_uploaded else "pending"}
    # The held set is never complete, even when every file is on CxAlloy.
    assert record["upload_status"] == "pending"
    assert record["last_attempt_status"] == ("uploaded_partial" if partial_uploaded else "uploaded")
