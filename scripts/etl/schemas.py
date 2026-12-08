"""Normalized dashboard schemas.

The dashboard model is PDM-centric: PDM records own the equipment list,
equipment owns related case issues, and validation records capture data
quality checks that should be surfaced before building user-facing views.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from typing import Any, Literal


DateValue = date | datetime
MatchStatus = Literal[
    "pending_match",
    "matched",
    "unmatched",
    "ambiguous",
    "missing_source_value",
]
NetaReportStatus = Literal["present", "missing", "not_required", "unknown"]
ValidationStatus = Literal["valid", "warning", "error"]


@dataclass(slots=True)
class SchemaRecord:
    """Base helper for serializing dataclass schema records."""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class LayoutEnergizationEvidence(SchemaRecord):
    energized: bool
    revision: int
    updated_at: str
    updated_by: str


@dataclass(slots=True)
class LayoutManualEnergization(LayoutEnergizationEvidence):
    equipment_id: str


@dataclass(slots=True)
class LayoutManualCableEnergization(LayoutEnergizationEvidence):
    cable_id: str


@dataclass(slots=True)
class EpsDailyReportEvent(SchemaRecord):
    date: str
    source: Literal["Daily_test_report", "MV_Daily_test_report", "Onsite_Test_Report", "Offsite_Test_Report"]
    report_name: str
    line_number: int
    status: Literal["tested", "tested_and_passed", "failed", "retested_and_passed"]
    date_basis: Literal["filename", "filename_month_day_file_year"]
    site: Literal["legacy", "onsite", "offsite"] = "legacy"


@dataclass(slots=True)
class EpsDailyReportItem(SchemaRecord):
    equipment_key: str
    events: list[EpsDailyReportEvent]
    test_dates: list[str]
    repeated_on_different_dates: bool
    repeated_on_same_day: bool
    cross_source: bool
    test_tracking_required: bool
    repeated: bool = False
    cross_site: bool = False
    pdm_name: str | None = None
    module_equipment: str | None = None
    module_match_status: str = "unmatched"


@dataclass(slots=True)
class InfralinkEquipmentLink(SchemaRecord):
    equipment_id: str
    infralink_id: str


@dataclass(slots=True)
class CxalloyEquipmentLink(SchemaRecord):
    equipment_id: str
    project_id: str
    cxalloy_id: str
    cxalloy_name: str


@dataclass(slots=True)
class Equipment(SchemaRecord):
    equipment_id: str | None = None
    equipment_type: str | None = None
    status: str | None = None
    parent: str | None = None
    system: str | None = None
    open_issues_count_from_system_elements: int | None = None
    test_tracking_required: bool = True
    neta_complete: bool | str | None = None
    neta_completed_at: DateValue | None = None
    energized_completed_at: DateValue | None = None
    neta_test_report: str | None = None
    feeder_cable_atp: str | None = None
    feeder_tested_at: DateValue | None = None
    manufacturer: str | None = None
    model: str | None = None
    serial_number: str | None = None
    updated_at: DateValue | None = None
    updated_by: str | None = None


@dataclass(slots=True)
class ModuleEquipmentLink(SchemaRecord):
    pdm_name: str | None = None
    module_type: str | None = None
    length: float | str | None = None
    width: float | str | None = None
    height: float | str | None = None
    weight: float | str | None = None
    source_equipment_column: str | None = None
    source_equipment_label: str | None = None
    normalized_equipment_id: str | None = None
    matched_equipment_id: str | None = None
    match_status: MatchStatus = "unmatched"


@dataclass(slots=True)
class CaseIssue(SchemaRecord):
    """Issue schema.

    The raw Issue Image field must be preserved in issue_image. During quality
    checks, any issue with a blank issue_image belongs in
    DataQualityReport.cases_missing_issue_image.
    """

    case_id: str | None = None
    category: str | None = None
    status: str | None = None
    priority: str | None = None
    summary: str | None = None
    system_element_raw: str | None = None
    equipment_id: str | None = None
    match_status: MatchStatus = "unmatched"
    issue_image: str | None = None
    corrective_images: str | None = None
    reported_on: DateValue | None = None
    due_date: DateValue | None = None
    assigned_to: str | None = None
    customer: str | None = None
    contract: str | None = None
    created_at: DateValue | None = None
    last_updated_at: DateValue | None = None
    billing_type: str | None = None


@dataclass(slots=True)
class PdmRecord(SchemaRecord):
    pdm_name: str | None = None
    energised_offsite: bool | None = None
    energised_onsite: bool | None = None
    module_type: str | None = None
    length: float | str | None = None
    width: float | str | None = None
    height: float | str | None = None
    weight: float | str | None = None
    equipment_count: int = 0
    matched_equipment_count: int = 0
    unmatched_equipment_count: int = 0
    open_case_count: int = 0
    total_case_count: int = 0
    urgent_case_count: int = 0
    high_priority_case_count: int = 0
    neta_complete_count: int = 0
    neta_incomplete_count: int = 0
    neta_missing_report_count: int = 0
    equipment: list[PdmEquipmentRecord] = field(default_factory=list)


@dataclass(slots=True)
class PdmEquipmentRecord(SchemaRecord):
    equipment_id: str | None = None
    source_equipment_label: str | None = None
    match_status: MatchStatus = "unmatched"
    equipment_type: str | None = None
    status: str | None = None
    parent: str | None = None
    system: str | None = None
    open_issues_count_from_system_elements: int | None = None
    calculated_open_case_count: int = 0
    test_tracking_required: bool = True
    neta_complete: bool | str | None = None
    neta_completed_at: DateValue | None = None
    neta_test_report: str | None = None
    neta_report_status: NetaReportStatus = "unknown"
    manufacturer: str | None = None
    model: str | None = None
    serial_number: str | None = None
    updated_by: str | None = None
    updated_at: DateValue | None = None
    cases: list[CaseIssue] = field(default_factory=list)


@dataclass(slots=True)
class NetaReportFileRecord(SchemaRecord):
    source_key: str
    source_label: str
    equipment_id: str | None
    report_name: str
    source_report_name: str
    relative_path: str
    url: str
    bytes: int
    modified_at: str
    report_stage: Literal["temporary", "formal"] = "formal"
    # GC-only provenance from the Tracker rename manifest; source_sha256 doubles
    # as the optimistic-concurrency token for operator renames.
    source_sha256: str | None = None
    parsed_source: str | None = None
    identifier_version: str | None = None
    pending_cxalloy_rename: dict[str, Any] | None = None


@dataclass(slots=True)
class NetaDuplicateAudit(SchemaRecord):
    """Validated duplicate evidence; unavailable must not imply zero duplicates."""
    available: bool
    matches: list[dict[str, Any]] = field(default_factory=list)
    errors: list[Any] = field(default_factory=list)
    checked_at: str | None = None


@dataclass(slots=True)
class NetaWrongDeviceEquipment(SchemaRecord):
    """A formal report set Tracker holds because a report identifies another device.

    Each report has ``name`` (JC2 attachment), ``identifier`` (as read from the PDF)
    and ``required_slot`` (the test position this device still needs).
    """
    device_name: str
    reports: list[dict[str, str]] = field(default_factory=list)


@dataclass(slots=True)
class NetaPositionReport(SchemaRecord):
    """One GC device report reduced to a canonical test-position key."""
    equipment_id: str
    file: str
    url: str
    report_stage: Literal["temporary", "formal"]
    status: str
    key: str
    confidence: str
    form: str
    source_report_name: str | None = None
    flags: list[str] = field(default_factory=list)
    referenced_equipment: str | None = None
    name_source: str = "gc_name"
    gc_name_key: str | None = None
    test_date: str | None = None
    serial_number: str | None = None
    text_source: str | None = None
    pdf_fields: dict[str, str] = field(default_factory=dict)
    field_votes: dict[str, str] = field(default_factory=dict)
    suggested_gc_name: str | None = None
    sha256: str | None = None
    manual_position: str | None = None
    gc_name_fallback_position: str | None = None


@dataclass(slots=True)
class NetaPositionEquipment(SchemaRecord):
    """Per-equipment comparison against its family's position baseline."""
    equipment_id: str
    family: str
    neta_complete: bool
    baseline_basis: Literal["confirmed", "draft", "none"]
    report_count: int
    nonconforming: bool
    complete_but_nonconforming: bool
    equipment_type: str | None = None
    report_stage: str | None = None
    issue_counts: dict[str, int] = field(default_factory=dict)
    positions: list[dict[str, Any]] = field(default_factory=list)
    extra_reports: list[dict[str, Any]] = field(default_factory=list)
    needs_review_reports: list[dict[str, Any]] = field(default_factory=list)
    reports: list[dict[str, Any]] = field(default_factory=list)
    exception_note: str | None = None
    unresolved_position_links: list[dict[str, str]] = field(default_factory=list)


@dataclass(slots=True)
class NetaValidationRecord(SchemaRecord):
    """NETA validation finding.

    If neta_complete or neta_completed_at indicates completion, neta_test_report
    should exist. Completed equipment without a report belongs in
    DataQualityReport.neta_completed_but_missing_test_report.
    """

    equipment_id: str | None = None
    pdm_name: str | None = None
    neta_complete: bool | str | None = None
    neta_completed_at: DateValue | None = None
    neta_test_report: str | None = None
    validation_status: ValidationStatus = "valid"
    message: str | None = None


@dataclass(slots=True)
class DataQualityReport(SchemaRecord):
    """Data quality buckets for the normalized PDM-centric dataset."""

    unmatched_module_equipment: list[ModuleEquipmentLink] = field(default_factory=list)
    unmatched_cases: list[CaseIssue] = field(default_factory=list)
    cases_missing_issue_image: list[CaseIssue] = field(default_factory=list)
    closed_cases_missing_corrective_images: list[CaseIssue] = field(default_factory=list)
    neta_completed_but_missing_test_report: list[NetaValidationRecord] = field(
        default_factory=list
    )
    neta_test_report_present_but_not_complete: list[NetaValidationRecord] = field(
        default_factory=list
    )
    neta_complete_but_nonconforming: list[dict[str, Any]] = field(default_factory=list)
    open_issue_count_mismatches: list[dict[str, Any]] = field(default_factory=list)
    duplicate_equipment_ids: list[str] = field(default_factory=list)
    blank_required_fields: list[dict[str, Any]] = field(default_factory=list)


__all__ = [
    "InfralinkEquipmentLink",
    "CaseIssue",
    "DataQualityReport",
    "DateValue",
    "Equipment",
    "MatchStatus",
    "ModuleEquipmentLink",
    "NetaReportStatus",
    "NetaValidationRecord",
    "PdmEquipmentRecord",
    "PdmRecord",
    "SchemaRecord",
    "ValidationStatus",
]
