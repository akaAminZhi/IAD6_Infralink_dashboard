export interface SourceFileMetadata {
  path?: string;
  file_name?: string;
  modified_at?: string;
}

export type SourceFileMap = Record<string, SourceFileMetadata | null | undefined>;

export interface RecordsEnvelope<T> {
  source_file?: SourceFileMetadata | null;
  source_files?: SourceFileMap;
  selected_input_files?: SourceFileMap;
  generated_at?: string;
  records?: T[];
  [key: string]: unknown;
}

export interface CaseIssue {
  case_id?: string | null;
  category?: string | null;
  status?: string | null;
  priority?: string | null;
  summary?: string | null;
  system_element_raw?: string | null;
  equipment_id?: string | null;
  match_status?: string | null;
  issue_image?: string | null;
  corrective_images?: string | null;
  reported_on?: string | null;
  due_date?: string | null;
  assigned_to?: string | null;
  customer?: string | null;
  contract?: string | null;
  created_at?: string | null;
  last_updated_at?: string | null;
  billing_type?: string | null;
}

export interface Equipment {
  equipment_id?: string | null;
  equipment_type?: string | null;
  status?: string | null;
  parent?: string | null;
  system?: string | null;
  open_issues_count_from_system_elements?: number | null;
  test_tracking_required?: boolean;
  neta_complete?: boolean | string | null;
  neta_completed_at?: string | null;
  energized_completed_at?: string | null;
  neta_test_report?: string | null;
  feeder_cable_atp?: string | null;
  feeder_tested_at?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  serial_number?: string | null;
  updated_at?: string | null;
  updated_by?: string | null;
  [key: string]: unknown;
}

export interface InfralinkEquipmentLink {
  equipment_id: string;
  infralink_id: string;
}

export interface CxalloyEquipmentLink {
  equipment_id: string;
  project_id: string;
  cxalloy_id: string;
  cxalloy_name: string;
}

export interface ModuleEquipmentLink {
  pdm_name?: string | null;
  module_type?: string | null;
  length?: string | number | null;
  width?: string | number | null;
  height?: string | number | null;
  weight?: string | number | null;
  source_equipment_column?: string | null;
  source_equipment_label?: string | null;
  normalized_equipment_id?: string | null;
  matched_equipment_id?: string | null;
  match_status?: string | null;
  [key: string]: unknown;
}

export interface PdmEquipmentRecord {
  updated_by?: string | null;
  updated_at?: string | null;
  equipment_id?: string | null;
  source_equipment_label?: string | null;
  match_status?: string | null;
  equipment_type?: string | null;
  status?: string | null;
  parent?: string | null;
  system?: string | null;
  open_issues_count_from_system_elements?: number | null;
  calculated_open_case_count?: number | null;
  test_tracking_required?: boolean;
  neta_complete?: boolean | string | null;
  neta_completed_at?: string | null;
  neta_test_report?: string | null;
  neta_report_status?: string | null;
  neta_validation_status?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  serial_number?: string | null;
  cases?: CaseIssue[];
  [key: string]: unknown;
}

export interface PdmRecord {
  pdm_name?: string | null;
  energised_offsite?: boolean | null;
  energised_onsite?: boolean | null;
  module_type?: string | null;
  length?: string | number | null;
  width?: string | number | null;
  height?: string | number | null;
  weight?: string | number | null;
  equipment_count?: number;
  matched_equipment_count?: number;
  unmatched_equipment_count?: number;
  open_case_count?: number;
  total_case_count?: number;
  urgent_case_count?: number;
  high_priority_case_count?: number;
  neta_complete_count?: number;
  neta_incomplete_count?: number;
  neta_missing_report_count?: number;
  equipment?: PdmEquipmentRecord[];
  [key: string]: unknown;
}

export interface DashboardSummary {
  generated_at?: string;
  selected_input_files?: SourceFileMap;
  total_pdms?: number;
  total_pdm_equipment_links?: number;
  total_unique_matched_equipment?: number;
  total_unmatched_module_equipment?: number;
  total_cases?: number;
  total_cases_with_issue_image?: number;
  total_cases_missing_issue_image?: number;
  open_cases?: number;
  urgent_cases?: number;
  high_priority_cases?: number;
  neta_complete_count?: number;
  neta_incomplete_count?: number;
  neta_missing_report_count?: number;
  neta_completion_rate?: number;
  pdms_with_open_cases?: number;
  pdms_with_missing_neta_reports?: number;
  cases_by_status?: Record<string, number>;
  cases_by_priority?: Record<string, number>;
  pdms_by_module_type?: Record<string, number>;
  top_pdms_by_open_cases?: Array<Record<string, unknown>>;
  top_pdms_by_missing_neta_reports?: Array<Record<string, unknown>>;
  top_pdms_by_unmatched_equipment?: Array<Record<string, unknown>>;
  equipment_by_type?: Record<string, number>;
  equipment_by_parent?: Record<string, number>;
  neta_report_status_by_pdm?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface DataQualityReport {
  generated_at?: string;
  selected_input_files?: SourceFileMap;
  unmatched_module_equipment?: ModuleEquipmentLink[];
  unmatched_cases?: CaseIssue[];
  cases_missing_issue_image?: Array<Record<string, unknown>>;
  closed_cases_missing_corrective_images?: Array<Record<string, unknown>>;
  neta_completed_but_missing_test_report?: Array<Record<string, unknown>>;
  neta_test_report_present_but_not_complete?: Array<Record<string, unknown>>;
  /** NETA complete equipment whose reports miss a confirmed test-position baseline. */
  neta_complete_but_nonconforming?: Array<{
    equipment_id: string;
    family: string;
    missing_positions: string[];
    failed_positions: string[];
    message: string;
  }>;
  open_issue_count_mismatches?: Array<Record<string, unknown>>;
  duplicate_equipment_ids?: Array<Record<string, unknown>>;
  blank_required_fields?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface EtlRunMetadata {
  generated_at?: string;
  selected_input_files?: SourceFileMap;
  output_files?: SourceFileMap;
  record_counts?: Record<string, number>;
  data_quality_counts?: Record<string, number>;
  [key: string]: unknown;
}

export interface NetaReportFileRecord {
  report_stage?: "temporary" | "formal";
  source_key?: string | null;
  source_label?: string | null;
  equipment_id?: string | null;
  report_name?: string | null;
  source_report_name?: string | null;
  relative_path?: string | null;
  url?: string | null;
  bytes?: number | null;
  modified_at?: string | null;
  /** GC only: SHA-256 bound in the Tracker rename manifest; required to rename. */
  source_sha256?: string | null;
  parsed_source?: string | null;
  identifier_version?: string | null;
  pending_cxalloy_rename?: NetaPendingCxalloyRename | null;
}

/** An operator GC rename the next CxAlloy upload still has to apply. */
export interface NetaPendingCxalloyRename {
  old_name?: string | null;
  new_name?: string | null;
  status?: string | null;
  last_error?: string | null;
  requested_at?: string | null;
  attempts?: number | null;
}

export interface NetaReportManifest {
  duplicate_audit?: NetaDuplicateAudit;
  generated_at?: string;
  source_directories?: Record<string, Record<string, unknown>>;
  public_links?: Record<string, Record<string, unknown>>;
  records?: NetaReportFileRecord[];
  /** Absent in manifests published before this check existed; empty means none held. */
  wrong_device_reports?: NetaWrongDeviceEquipment[];
  [key: string]: unknown;
}

/** A JC2 report whose own identifier names another device. */
export interface NetaWrongDeviceReport {
  name: string;
  identifier: string;
  required_slot: string;
}

/** Tracker holds this equipment's formal report set until a corrected report is posted. */
export interface NetaWrongDeviceEquipment {
  device_name: string;
  reports: NetaWrongDeviceReport[];
}

export interface NetaDuplicateFile {
  name: string;
  gc: NetaReportFileRecord | null;
  original: NetaReportFileRecord | null;
}

export interface NetaDuplicateMatch {
  match_id: string;
  revision: string;
  device_name: string;
  report_stage: "temporary" | "formal";
  batch_id: string;
  category: "equipment" | "cable";
  recognized_name: string;
  classification: string;
  status: "possible" | "confirmed" | "invalid";
  confirmation_source: "automatic" | "manual" | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  can_confirm: boolean;
  can_revoke: boolean;
  problems: string[];
  upload_action: string;
  first: NetaDuplicateFile;
  second: NetaDuplicateFile;
}

export interface NetaDuplicateAudit {
  available: boolean;
  checked_at?: string | null;
  errors: unknown[];
  matches: NetaDuplicateMatch[];
}

export type CxalloyReportUploadStatus = "uploaded" | "pending" | "missing_pdf";

export interface CxalloyReportFileStatus {
  report_name: string;
  report_kind: "equipment" | "cable";
  upload_status: CxalloyReportUploadStatus | "review_required";
  sha256?: string | null;
}

export interface CxalloyReportStatusRecord {
  equipment_id?: string | null;
  target_equipment?: string | null;
  upload_status?: CxalloyReportUploadStatus | null;
  expected_report_count?: number;
  available_report_count?: number;
  report_names?: string[];
  missing_report_names?: string[];
  reports?: CxalloyReportFileStatus[];
  current_sha256?: string | null;
  last_attempt_status?: string | null;
  last_attempt_error?: string | null;
  last_attempt_at?: string | null;
}

export interface CxalloyUploadScope {
  equipment_reports_excluded: string[];
  cable_reports_excluded: string[];
}

export interface CxalloyReportStatusManifest {
  generated_at?: string;
  source_files?: SourceFileMap;
  upload_scope?: CxalloyUploadScope;
  summary?: {
    equipment_with_gc_reports?: number;
    uploaded_equipment?: number;
    pending_equipment?: number;
    missing_pdf_equipment?: number;
    expected_report_files?: number;
  };
  records?: CxalloyReportStatusRecord[];
}

export interface IssueAttachmentFileRecord {
  case_id?: string | null;
  field?: string | null;
  file_name?: string | null;
  relative_path?: string | null;
  url?: string | null;
  attachment_kind?: "image" | "pdf" | "file" | string | null;
  bytes?: number | null;
  modified_at?: string | null;
}

export interface IssueAttachmentManifest {
  generated_at?: string;
  source_directory?: Record<string, unknown>;
  public_link?: Record<string, unknown>;
  records?: IssueAttachmentFileRecord[];
  [key: string]: unknown;
}

export interface PowerPlanRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEquipmentRecord {
  updated_by?: string | null;
  updated_at?: string | null;
  daily_report_history?: EpsDailyReportEvent[];
  annotation_id: string;
  equipment_key: string;
  label: string;
  rect: PowerPlanRect;
  fixed: boolean;
  source_floor_id: string;
  match_status: "matched" | "unmatched" | "ambiguous";
  matched_equipment_id: string | null;
  candidate_equipment_ids: string[];
  energized_completed_at: string | null;
  system_element_status: string | null;
  equipment_type?: string | null;
  neta_test_report?: string | null;
}

export interface LayoutCableRecord {
  updated_by?: string | null;
  updated_at?: string | null;
  daily_report_history?: EpsDailyReportEvent[];
  daily_report_conflict?: boolean;
  cable_id: string;
  equipment_type: string;
  source_equipment_key: string | null;
  target_equipment_key: string | null;
  connection_status: string;
  connection_source?: "cable_id" | "mv_diagram";
  mv_annotation_ids?: string[];
  system_element_status: string | null;
  neta_complete: boolean;
  neta_test_report: string | null;
  feeder_cable_atp_names?: string[];
  feeder_cable_atp_files?: FeederCableAtpFile[];
  feeder_cable_atp_required?: boolean;
  feeder_cable_atp_status?: string;
  mv_daily_test_status: string | null;
  mv_daily_test_date: string | null;
  eps_daily_test_status?: "tested" | "failed" | "retested_and_passed" | null;
  eps_daily_test_date?: string | null;
  eps_daily_report_name?: string | null;
}

export interface LayoutRegionRecord {
  annotation_id: string;
  label: string;
  kind: "pod" | "room";
  rect: PowerPlanRect;
  fixed: boolean;
  source_floor_id: string;
}

export interface LayoutFloorRecord {
  floor_id: string;
  label: string;
  file_name: string;
  page_number: number;
  width: number;
  height: number;
  equipment: LayoutEquipmentRecord[];
  regions?: LayoutRegionRecord[];
}

interface LayoutEnergizationEvidence {
  energized: boolean;
  revision: number;
  updated_at: string;
  updated_by: string;
}

export interface LayoutManualEnergization extends LayoutEnergizationEvidence {
  equipment_id: string;
}

export interface LayoutManualCableEnergization extends LayoutEnergizationEvidence {
  cable_id: string;
}

export type LayoutEnergizationRecord = LayoutManualEnergization | LayoutManualCableEnergization;

export interface LayoutPlanManifest {
  generated_at: string;
  selected_input_files: SourceFileMap;
  floors: LayoutFloorRecord[];
  fixed_equipment: LayoutEquipmentRecord[];
  fixed_regions?: LayoutRegionRecord[];
  manual_energizations?: LayoutManualEnergization[];
  manual_cable_energizations?: LayoutManualCableEnergization[];
  cables?: LayoutCableRecord[];
  cable_diagnostics?: { cable_id: string; reason: string; source_equipment_key: string | null; target_equipment_key: string | null }[];
  mv_daily_report_files?: SourceFileMetadata[];
  eps_daily_report_files?: SourceFileMetadata[];
  diagnostics: { floor_id: string; label?: string; reason: string; candidate_equipment_ids?: string[] }[];
}

export interface PowerPlanPoint {
  x: number;
  y: number;
}

export interface FeederCableAtpFile {
  file_name: string;
  relative_path: string;
  url: string;
  bytes?: number;
  modified_at?: string;
}

export interface PowerPlanAnnotation {
  updated_by?: string | null;
  updated_at?: string | null;
  daily_report_history?: EpsDailyReportEvent[];
  daily_report_conflict?: boolean;
  annotation_id: string;
  kind: "equipment" | "region" | string;
  annotation_type?: string | null;
  label: string;
  subject?: string | null;
  author?: string | null;
  rect: PowerPlanRect;
  center: PowerPlanPoint;
  vertices?: PowerPlanPoint[];
  normalized_equipment_key?: string | null;
  matched_equipment_id?: string | null;
  match_status?: string | null;
  system_element_status?: string | null;
  system_element_type?: string | null;
  status_match_source?: string | null;
  mv_daily_test_status?:
    | "tested_and_passed"
    | "partially_tested"
    | "failed"
    | "retested_and_passed"
    | string
    | null;
  mv_daily_test_date?: string | null;
  mv_daily_tested_dates?: string[];
  mv_daily_test_history?: Array<{
    date: string;
    status: string;
    report_name?: string;
  }>;
  feeder_cable_atp_names?: string[];
  feeder_cable_atp_files?: FeederCableAtpFile[];
  feeder_cable_atp_required?: boolean;
  feeder_cable_atp_status?:
    | "available"
    | "missing_required"
    | "referenced_file_missing"
    | "not_required"
    | string;
}

export interface PowerPlanPageRecord {
  page_id: string;
  document_name: string;
  page_number: number;
  page_label: string;
  width: number;
  height: number;
  rotation?: number;
  annotations: PowerPlanAnnotation[];
}

export interface PowerPlanManifest {
  generated_at?: string;
  source_directory?: string;
  source_files?: SourceFileMetadata[];
  page_count?: number;
  equipment_annotation_count?: number;
  matched_equipment_annotation_count?: number;
  matched_system_element_annotation_count?: number;
  mv_daily_report_directory?: string;
  mv_daily_report_files?: SourceFileMetadata[];
  mv_daily_tested_annotation_count?: number;
  feeder_cable_atp_download_directory?: string;
  feeder_cable_atp_public_link?: Record<string, unknown>;
  feeder_cable_atp_linked_annotation_count?: number;
  feeder_cable_atp_missing_required_count?: number;
  feeder_cable_atp_missing_required?: Array<{
    equipment_id?: string | null;
    label?: string | null;
    system_element_status?: string | null;
    expected_files?: string[];
  }>;
  pages?: PowerPlanPageRecord[];
}

export interface HistoryComparisonNetaComplete {
  available?: boolean;
  current_date?: string | null;
  baseline_date?: string | null;
  target_days?: number;
  current_count?: number;
  baseline_count?: number;
  new_count?: number;
  new_equipment_ids?: string[];
  new_equipment_records?: Array<Record<string, unknown>>;
  previous_period?: {
    available?: boolean;
    current_date?: string | null;
    baseline_date?: string | null;
    new_count?: number;
  };
}

export interface HistoryComparisonCases {
  available?: boolean;
  current_date?: string | null;
  baseline_date?: string | null;
  target_days?: number;
  current_count?: number;
  baseline_count?: number;
  new_count?: number;
  new_case_ids?: string[];
  new_cases?: CaseIssue[];
  resolved_count?: number;
  resolved_case_ids?: string[];
  resolved_cases?: CaseIssue[];
  previous_period?: {
    available?: boolean;
    current_date?: string | null;
    baseline_date?: string | null;
    new_count?: number;
    resolved_count?: number;
  };
}

export interface HistoryComparison {
  generated_at?: string;
  lookback_days?: number;
  selected_input_files?: SourceFileMap;
  baseline_input_files?: SourceFileMap;
  previous_baseline_input_files?: SourceFileMap;
  neta_complete?: HistoryComparisonNetaComplete;
  cases?: HistoryComparisonCases;
  [key: string]: unknown;
}

export interface EpsTestTrendWindow {
  available?: boolean;
  source?: string;
  snapshot_diff_available?: boolean;
  current_date?: string | null;
  baseline_date?: string | null;
  source_date_label?: string | null;
  target_days?: number;
  new_tested_count?: number;
  new_failed_count?: number;
  repaired_count?: number;
  new_complete_module_count?: number;
  new_waiting_infralink_neta_count?: number;
  new_failed_module_count?: number;
  new_tested_equipment?: string[];
  new_failed_equipment?: string[];
  repaired_equipment?: string[];
  [key: string]: unknown;
}

export interface EpsDailyHistoryEntry {
  date: string;
  daily_passed_count?: number;
  daily_failed_count?: number;
  daily_passed_equipment?: string[];
  daily_failed_equipment?: string[];
  daily_fixed_count?: number;
  daily_fixed_equipment?: string[];
  cumulative_passed_count?: number;
  cumulative_failed_count?: number;
  cumulative_passed_equipment?: string[];
  cumulative_failed_equipment?: string[];
  cumulative_fixed_count?: number;
  cumulative_fixed_equipment?: string[];
  [key: string]: unknown;
}

export interface EpsDailyHistorySummary {
  available?: boolean;
  source?: string;
  latest_date?: string | null;
  default_current_date?: string | null;
  default_baseline_date?: string | null;
  dates?: string[];
  entries?: EpsDailyHistoryEntry[];
  [key: string]: unknown;
}

export interface EpsDailyReportEvent {
  date: string;
  source: "Daily_test_report" | "MV_Daily_test_report" | "Onsite_Test_Report" | "Offsite_Test_Report";
  site?: "legacy" | "onsite" | "offsite";
  report_name: string;
  line_number: number;
  status: "tested" | "tested_and_passed" | "failed" | "retested_and_passed";
  date_basis: "filename" | "filename_month_day_file_year";
}

export interface EpsDailyReportItem {
  equipment_key: string;
  events: EpsDailyReportEvent[];
  test_dates: string[];
  repeated_on_different_dates: boolean;
  repeated_on_same_day: boolean;
  cross_source: boolean;
  repeated?: boolean;
  cross_site?: boolean;
  test_tracking_required: boolean;
  pdm_name: string | null;
  module_equipment: string | null;
  module_match_status: string;
}

export interface EpsDailyReportAudit {
  sources: Partial<Record<EpsDailyReportEvent["source"], {
    available: boolean;
    report_count: number;
    event_count: number;
    files: SourceFileMetadata[];
    skipped_files: string[];
  }>>;
  item_count: number;
  cross_site_item_count?: number;
  event_count: number;
  repeated_item_count: number;
  same_day_item_count: number;
  items: EpsDailyReportItem[];
}

export interface EpsTestSummary {
  generated_at?: string;
  selected_input_files?: SourceFileMap;
  snapshot_date?: string;
  source_date_label?: string;
  total_pdm_count?: number;
  total_module_equipment_count?: number;
  total_tracker_test_item_count?: number;
  completed_tracker_test_item_count?: number;
  field_test_completion_rate?: number | null;
  total_tested_equipment_count?: number;
  total_failed_equipment_count?: number;
  failed_test_item_count?: number;
  incomplete_test_item_count?: number;
  test_item_count?: number;
  passed_test_item_count?: number;
  fixed_test_item_count?: number;
  tested_test_item_count?: number;
  not_tested_test_item_count?: number;
  not_found_test_item_count?: number;
  pdu_feeder_breaker_alias_match_count?: number;
  status_counts?: Record<string, number>;
  complete_count?: number;
  waiting_infralink_neta_count?: number;
  partial_count?: number;
  failed_count?: number;
  not_started_count?: number;
  no_tracker_record_count?: number;
  yesterday?: EpsTestTrendWindow;
  seven_day?: EpsTestTrendWindow;
  previous_seven_day?: EpsTestTrendWindow;
  daily_history?: EpsDailyHistorySummary;
  top_pdms_by_failed?: EpsPdmExecutionRecord[];
  top_pdms_by_partial?: EpsPdmExecutionRecord[];
  top_pdms_waiting_infralink_neta?: EpsPdmExecutionRecord[];
  [key: string]: unknown;
}

export interface EpsPdmExecutionRecord {
  pdm_name?: string | null;
  eps_execution_status?: string | null;
  module_equipment_count?: number;
  started_module_equipment_count?: number;
  complete_count?: number;
  waiting_infralink_neta_count?: number;
  partial_count?: number;
  failed_count?: number;
  not_started_count?: number;
  no_tracker_record_count?: number;
  not_tracked_count?: number;
  tracker_item_count?: number;
  completed_test_item_count?: number;
  failed_test_item_count?: number;
  field_test_completion_rate?: number | null;
  [key: string]: unknown;
}

export interface EpsModuleExecutionRecord {
  row_id?: string | null;
  pdm_name?: string | null;
  module_equipment?: string | null;
  module_equipment_key?: string | null;
  matched_equipment_id?: string | null;
  match_status?: string | null;
  source_equipment_column?: string | null;
  test_tracking_required?: boolean;
  eps_test_status?: string | null;
  tracker_item_count?: number;
  completed_test_item_count?: number;
  incomplete_test_item_count?: number;
  failed_test_item_count?: number;
  field_test_completion_rate?: number | null;
  neta_complete?: boolean | string | null;
  neta_test_report?: string | null;
  equipment_serial_number?: string | null;
  equipment_manufacturer?: string | null;
  equipment_model?: string | null;
  tracker_types?: string[];
  [key: string]: unknown;
}

export interface EpsTestItemRecord {
  daily_report_history?: EpsDailyReportEvent[];
  daily_report_conflict?: boolean;
  item_status?: string | null;
  source_status?: string | null;
  pdm_name?: string | null;
  module_equipment?: string | null;
  module_equipment_key?: string | null;
  matched_equipment_id?: string | null;
  equipment_name?: string | null;
  equipment_key?: string | null;
  tracker_row?: number | string | null;
  tracker_type?: string | null;
  tracker_equipment_type?: string | null;
  follow_up_req?: string | null;
  comments?: string | null;
  date_tested?: string | null;
  report_reviewed?: string | null;
  retested_and_passed?: boolean;
  retested_at?: string | null;
  equipment_serial_number?: string | null;
  equipment_manufacturer?: string | null;
  equipment_model?: string | null;
  neta_complete?: boolean | string | null;
  neta_test_report?: string | null;
  status?: string | null;
  alias_checked?: string | null;
  module_match_status?: string | null;
  reason?: string | null;
  [key: string]: unknown;
}

export interface KprTrendPoint {
  date: string;
  neta_complete?: number | null;
  eps_passed?: number | null;
  issue_backlog?: number | null;
}

export interface KprPipelineStage {
  key: string;
  label: string;
  color: string;
  count: number;
}

export interface KprLifecycleStage {
  key: string;
  label: string;
  color: string;
  order: number;
  current_count: number;
  baseline_count: number;
  month_change: number;
  retained_count?: number;
  entered_count?: number;
  exited_count?: number;
  equipment_ids?: string[];
}

export interface KprLifecycleTransition {
  from_key: string;
  from_label: string;
  to_key: string;
  to_label: string;
  count: number;
  equipment_ids?: string[];
  direction: "advanced" | "regressed" | "unmapped";
}

export interface KprEpsFailureType {
  tracker_type: string;
  current_failed: number;
  fixed_after_failure: number;
  failure_history_total: number;
}

export interface KprSummary {
  schema_version: number;
  generated_at: string;
  period: {
    month: string;
    label: string;
    start_date: string;
    end_date: string;
    target_end_date?: string | null;
    latest_data_date?: string | null;
    selection_mode?: "current_month_to_date" | "previous_complete_month";
    system_baseline_date?: string | null;
    case_baseline_date?: string | null;
    eps_baseline_date?: string | null;
    is_month_to_date: boolean;
  };
  current_snapshot: {
    as_of_date: string;
    case_as_of_date?: string | null;
    eps_as_of_date?: string | null;
    is_later_than_report: boolean;
    neta_complete_count: number;
    neta_complete_equipment_ids?: string[];
    eps_passed_count: number;
    eps_passed_equipment_ids?: string[];
    eps_current_failed: number;
    open_issue_count: number;
    open_issue_case_ids?: string[];
  };
  executive_summary: {
    total_pdms: number;
    testing_started_pdms: number;
    fully_ready_pdms: number;
    neta_completed_month: number;
    neta_no_longer_complete_month?: number;
    neta_net_change_month?: number;
    neta_complete_current: number;
    neta_complete_baseline: number;
    eps_passed_month: number;
    eps_passed_current: number;
    eps_passed_baseline: number;
    eps_failed_month: number;
    eps_fixed_month: number;
    new_issues_month: number;
    resolved_issues_month: number;
    current_open_issues: number;
  };
  monthly_trends: KprTrendPoint[];
  monthly_progress: {
    neta: {
      current_complete: number;
      baseline_complete: number;
      completed_month: number;
      completed_month_equipment_ids?: string[];
      no_longer_complete_month?: number;
      net_change_month?: number;
      no_longer_complete_equipment_ids?: string[];
      total_equipment: number;
      completion_rate: number;
      period_end_complete_equipment_ids?: string[];
    };
    eps: {
      daily_passed_current: number;
      daily_passed_baseline: number;
      daily_passed_month: number;
      daily_passed_month_equipment_ids?: string[];
      daily_passed_period_end_equipment_ids?: string[];
      tracker_total_test_items: number;
      tracker_passed_or_fixed: number;
      tracker_current_failed: number;
      tracker_fixed_after_failure: number;
      tracker_not_tested: number;
      tracker_as_of_date?: string | null;
    };
    issues: {
      month_start_open: number;
      new_issues: number;
      resolved_issues: number;
      current_open: number;
    };
  };
  eps_failure_types: KprEpsFailureType[];
  pdm_pipeline: {
    total_pdms: number;
    stages: KprPipelineStage[];
  };
  equipment_lifecycle: {
    config_version: number;
    total_equipment: number;
    baseline_equipment: number;
    stages: KprLifecycleStage[];
    advanced_count: number;
    regressed_count: number;
    unchanged_count: number;
    new_equipment_count: number;
    transitions: KprLifecycleTransition[];
    unmapped_statuses: Array<{ status: string; count: number }>;
  };
  issue_performance: {
    month_start_open: number;
    month_start_open_case_ids?: string[];
    new_issues: number;
    new_issue_case_ids?: string[];
    resolved_issues: number;
    resolved_issue_case_ids?: string[];
    current_open: number;
    current_open_case_ids?: string[];
    overdue_open: number;
    overdue_open_case_ids?: string[];
    urgent_high_open: number;
    urgent_high_open_case_ids?: string[];
    open_over_30_days: number;
    open_over_30_days_case_ids?: string[];
    average_open_age_days?: number | null;
    balance_adjustment: number;
  };
}

export interface DashboardData {
  layoutPlanManifest?: LayoutPlanManifest | null;
  pdms: PdmRecord[];
  equipment: Equipment[];
  cases: CaseIssue[];
  moduleEquipmentLinks: ModuleEquipmentLink[];
  summary: DashboardSummary | null;
  dataQualityReport: DataQualityReport | null;
  etlRunMetadata: EtlRunMetadata | null;
  historyComparison: HistoryComparison | null;
  epsTestSummary: EpsTestSummary | null;
  epsDailyReportAudit: EpsDailyReportAudit | null;
  epsPdmExecution: EpsPdmExecutionRecord[];
  epsModuleExecution: EpsModuleExecutionRecord[];
  epsTestItems: EpsTestItemRecord[];
  epsFailedItems: EpsTestItemRecord[];
  epsIncompleteItems: EpsTestItemRecord[];
  epsNotFoundItems: EpsTestItemRecord[];
  issueAttachmentManifest: IssueAttachmentManifest | null;
  netaReportManifest: NetaReportManifest | null;
  cxalloyReportStatus: CxalloyReportStatusManifest | null;
  powerPlanManifest: PowerPlanManifest | null;
  kprSummary: KprSummary | null;
}
