import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Database, ShieldCheck } from "lucide-react";

import { EmptyState } from "../components/common/EmptyState";
import { EquipmentDetailDrawer } from "../components/equipment/EquipmentDetailDrawer";
import {
  baselineFilterLabels,
  EquipmentFilters,
  type EquipmentBaselineFilter,
  type EquipmentFiltersState,
} from "../components/equipment/EquipmentFilters";
import {
  EquipmentSummaryCards,
  type EquipmentQuickFilter,
} from "../components/equipment/EquipmentSummaryCards";
import { EquipmentTable } from "../components/equipment/EquipmentTable";
import type { DashboardData, NetaReportManifest } from "../types/data";
import { getEquipmentDuplicates } from "../utils/netaDuplicates";
import { getWrongDeviceReports } from "../utils/netaWrongDevice";
import type { NetaReportReview, NetaReportReviewsResponse } from "../types/automation";
import { clearPublishedNetaReviewCache, loadNetaReportReviews } from "../utils/loadNetaReportReviews";
import { clearNetaReportReviewCache } from "../utils/automationApi";
import {
  flattenEquipmentFromPdms,
  getCasesMissingIssueImageCount,
  getEquipmentSummaryMetrics,
  getFilterOptions,
  getNetaDisplayStatus,
  getOpenCaseCount,
  hasMissingNetaReport,
  hasPendingCxalloyReport,
  isBlank,
  isCableEquipment,
  isFeederTested,
  type FlattenedEquipmentRow,
} from "../utils/equipmentUtils";
import { matchesSearchQuery } from "../utils/searchUtils";
import {
  findNextNetaReviewWithPdf,
  getEquipmentNetaReviewSummary,
  type EquipmentNetaReviewSummary,
  type NetaReviewTarget,
} from "../utils/netaReportReviews";
import { formatNumber } from "../utils/formatters";
import { buildConnectedCableIndex, equipmentEnergizationReadiness, type ConnectedCableIndex } from "../utils/connectedCables";
import type { NetaPositionCheck } from "../types/netaPositions";
import { loadNetaPositionCheck } from "../utils/loadNetaPositionCheck";
import {
  buildNetaPositionIndex,
  findNetaPositionEntry,
  matchesBaselineFilter,
  type NetaPositionIndex,
} from "../utils/netaPositions";
import "./EquipmentPage.css";

interface EquipmentPageProps {
  data: DashboardData;
}

const defaultFilters: EquipmentFiltersState = {
  equipmentSearch: "",
  pdmSearch: "",
  equipmentType: "",
  status: "",
  parent: "",
  neta: "",
  feederTested: "",
  cable: "",
  openCasesOnly: false,
  missingIssueImagesOnly: false,
  missingNetaReportOnly: false,
  netaCompleteWithReportOnly: false,
  newNetaCompleteOnly: false,
  cxalloyPendingOnly: false,
  netaReportFailedOnly: false,
  netaReportReviewRequiredOnly: false,
  wrongDeviceReportOnly: false,
  duplicateReports: "",
  energizationReady: "",
  baselineIssue: "",
};

const quickFilterFields = {
  openCases: "openCasesOnly",
  missingNetaReport: "missingNetaReportOnly",
  missingIssueImages: "missingIssueImagesOnly",
  netaComplete: "netaCompleteWithReportOnly",
  recentNetaComplete: "newNetaCompleteOnly",
  cxalloyPending: "cxalloyPendingOnly",
  netaReportFailed: "netaReportFailedOnly",
  netaReportReviewRequired: "netaReportReviewRequiredOnly",
  wrongDeviceReport: "wrongDeviceReportOnly",
} as const satisfies Record<EquipmentQuickFilter, keyof EquipmentFiltersState>;

const quickFilters = Object.keys(quickFilterFields) as EquipmentQuickFilter[];
const scopeParams = ["quickFilter", "status", "equipment", "baselineIssue", "kprFilter", "lifecycleStage", "lifecycleTransition"];

function normalizeFilterValue(value: unknown): string {
  return isBlank(value) ? "Unknown" : String(value).trim();
}

function filterEquipmentRows(
  rows: FlattenedEquipmentRow[],
  filters: EquipmentFiltersState,
  newNetaCompleteIds: Set<string>,
  reviewSummaries: ReadonlyMap<string, EquipmentNetaReviewSummary>,
  manifest: NetaReportManifest | null,
  cableIndex: ConnectedCableIndex | null,
  positionIndex: NetaPositionIndex = new Map(),
): FlattenedEquipmentRow[] {
  const equipmentSearch = filters.equipmentSearch.trim();
  const pdmSearch = filters.pdmSearch.trim();

  return rows.filter((row) => {
    if (filters.baselineIssue && !matchesBaselineFilter(
      findNetaPositionEntry(positionIndex, row.equipment_id, row.display_equipment_id), filters.baselineIssue,
    )) return false;
    if (filters.energizationReady && equipmentEnergizationReadiness(row, cableIndex).status !== filters.energizationReady) return false;
    if (filters.duplicateReports) {
      const duplicates = getEquipmentDuplicates(manifest, row.equipment_id);
      if (!duplicates.some((match) => filters.duplicateReports === "all" || match.status === filters.duplicateReports)) return false;
    }
    if (/^\d/.test(row.display_equipment_id.trim())) {
      return false;
    }
    if (
      equipmentSearch &&
      !matchesSearchQuery(
        [row.display_equipment_id, row.equipment_id, row.source_equipment_label],
        equipmentSearch,
      )
    ) {
      return false;
    }
    if (pdmSearch && !matchesSearchQuery([row.pdm_name], pdmSearch)) {
      return false;
    }
    if (filters.equipmentType && normalizeFilterValue(row.equipment_type) !== filters.equipmentType) {
      return false;
    }
    if (filters.status && normalizeFilterValue(row.status) !== filters.status) {
      return false;
    }
    if (filters.parent && normalizeFilterValue(row.parent) !== filters.parent) {
      return false;
    }
    const netaStatus = getNetaDisplayStatus(row);
    if ((filters.neta === "complete" || filters.netaCompleteWithReportOnly) &&
        netaStatus !== "Complete + Report Available") {
      return false;
    }
    if (filters.neta === "incomplete" && netaStatus !== "Incomplete" && netaStatus !== "Unknown") {
      return false;
    }
    if (filters.neta === "complete_missing_report" && netaStatus !== "Complete - Missing Report") {
      return false;
    }
    if (filters.feederTested === "complete" && !isFeederTested(row)) {
      return false;
    }
    if (filters.feederTested === "not_complete" && isFeederTested(row)) {
      return false;
    }
    if (filters.cable === "cable" && !isCableEquipment(row)) {
      return false;
    }
    if (filters.cable === "non_cable" && isCableEquipment(row)) {
      return false;
    }
    if (filters.openCasesOnly && getOpenCaseCount(row) === 0) {
      return false;
    }
    if (filters.missingIssueImagesOnly && getCasesMissingIssueImageCount(row) === 0) {
      return false;
    }
    if (filters.missingNetaReportOnly && !hasMissingNetaReport(row)) {
      return false;
    }
    if (filters.cxalloyPendingOnly && !hasPendingCxalloyReport(row)) {
      return false;
    }
    const reviewSummary = reviewSummaries.get(row.row_id);
    if (filters.netaReportFailedOnly && !reviewSummary?.failedCount) {
      return false;
    }
    if (filters.netaReportReviewRequiredOnly && !reviewSummary?.pendingCount) {
      return false;
    }
    if (filters.wrongDeviceReportOnly && !getWrongDeviceReports(manifest, row.equipment_id).length) {
      return false;
    }
    if (
      filters.newNetaCompleteOnly &&
      ![
        row.display_equipment_id,
        row.equipment_id,
        row.source_equipment_label,
      ].some((value) => newNetaCompleteIds.has(normalizeEquipmentKey(value)))
    ) {
      return false;
    }

    return true;
  });
}

function sortEquipmentRows(rows: FlattenedEquipmentRow[]): FlattenedEquipmentRow[] {
  return [...rows].sort((a, b) => {
    return (
      getOpenCaseCount(b) - getOpenCaseCount(a) ||
      getCasesMissingIssueImageCount(b) - getCasesMissingIssueImageCount(a) ||
      Number(hasMissingNetaReport(b)) - Number(hasMissingNetaReport(a)) ||
      a.display_equipment_id.localeCompare(b.display_equipment_id)
    );
  });
}

function normalizeEquipmentKey(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
}

function getFiltersForQuickFilter(filter: string | null): EquipmentFiltersState {
  const quickFilter = quickFilters.find((candidate) => candidate === filter);
  return quickFilter ? { ...defaultFilters, [quickFilterFields[quickFilter]]: true } : defaultFilters;
}

function getNewNetaCompleteIds(data: DashboardData): Set<string> {
  return new Set(
    (data.historyComparison?.neta_complete?.new_equipment_ids ?? [])
      .map(normalizeEquipmentKey)
      .filter(Boolean),
  );
}

function getKprEquipmentFilterIds(
  data: DashboardData,
  kprFilter: string,
  lifecycleStage: string,
  lifecycleTransition: string,
): Set<string> | null {
  if (!kprFilter && !lifecycleStage && !lifecycleTransition) {
    return null;
  }

  let values: string[] = [];
  if (kprFilter === "netaCompletedMonth") {
    values = data.kprSummary?.monthly_progress.neta.completed_month_equipment_ids ?? [];
  } else if (kprFilter === "netaCompletePeriodEnd") {
    values = data.kprSummary?.monthly_progress.neta.period_end_complete_equipment_ids ?? [];
  } else if (kprFilter === "netaCompleteLatest") {
    values = data.kprSummary?.current_snapshot?.neta_complete_equipment_ids ?? [];
  } else if (lifecycleStage) {
    values =
      data.kprSummary?.equipment_lifecycle.stages.find(
        (stage) => stage.key === lifecycleStage,
      )?.equipment_ids ?? [];
  } else if (lifecycleTransition) {
    const [fromKey, toKey] = lifecycleTransition.split(":", 2);
    values =
      data.kprSummary?.equipment_lifecycle.transitions.find(
        (transition) =>
          transition.from_key === fromKey && transition.to_key === toKey,
      )?.equipment_ids ?? [];
  }

  return new Set(values.map(normalizeEquipmentKey).filter(Boolean));
}

function equipmentRowMatchesIds(
  row: FlattenedEquipmentRow,
  equipmentIds: Set<string>,
): boolean {
  return [row.display_equipment_id, row.equipment_id, row.source_equipment_label].some((value) =>
    equipmentIds.has(normalizeEquipmentKey(value)),
  );
}

function getNewNetaCompleteDisplayCount(
  equipmentRows: FlattenedEquipmentRow[],
  newNetaCompleteIds: Set<string>,
): number {
  return new Set(
    equipmentRows
      .filter((row) =>
        [
          row.display_equipment_id,
          row.equipment_id,
          row.source_equipment_label,
        ].some((value) => newNetaCompleteIds.has(normalizeEquipmentKey(value))),
      )
      .map((row) => normalizeEquipmentKey(row.display_equipment_id))
      .filter(Boolean),
  ).size;
}

export function EquipmentPage({ data }: EquipmentPageProps) {
  const { state: navigationState } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const quickFilterParam = searchParams.get("quickFilter");
  const statusParam = searchParams.get("status")?.trim() ?? "";
  const kprFilterParam = searchParams.get("kprFilter")?.trim() ?? "";
  const lifecycleStageParam = searchParams.get("lifecycleStage")?.trim() ?? "";
  const lifecycleTransitionParam =
    searchParams.get("lifecycleTransition")?.trim() ?? "";
  const baselineIssueRaw = searchParams.get("baselineIssue")?.trim() ?? "";
  const baselineIssueParam = (Object.prototype.hasOwnProperty.call(baselineFilterLabels, baselineIssueRaw)
    ? baselineIssueRaw : "") as EquipmentBaselineFilter;
  const equipmentParam = searchParams.get("equipment")?.trim() ?? "";
  const initialFilters = () => {
    const base = statusParam
      ? { ...getFiltersForQuickFilter(quickFilterParam), status: statusParam }
      : getFiltersForQuickFilter(quickFilterParam);
    return { ...base, baselineIssue: baselineIssueParam, equipmentSearch: equipmentParam || base.equipmentSearch };
  };
  const [filters, setFilters] = useState<EquipmentFiltersState>(initialFilters);
  const [positionCheck, setPositionCheck] = useState<NetaPositionCheck | null>(null);
  const [selection, setSelection] = useState<{
    equipment: FlattenedEquipmentRow;
    reviewTarget?: NetaReviewTarget;
    reviewPassFiles: ReadonlySet<string>;
  } | null>(null);
  const selectedEquipment = selection?.equipment ?? null;
  const reviewPassFiles = selection?.reviewPassFiles;
  const [netaReportReviews, setNetaReportReviews] =
    useState<NetaReportReviewsResponse | null>(null);
  const [netaReviewsEditable, setNetaReviewsEditable] = useState(false);
  const [netaReviewsReload, setNetaReviewsReload] = useState(0);
  const deferredFilters = useDeferredValue(filters);
  const uploadScope = data.cxalloyReportStatus?.upload_scope;
  const cableIndex = useMemo(() => buildConnectedCableIndex(data.layoutPlanManifest, data.netaReportManifest, uploadScope),
    [data.layoutPlanManifest, data.netaReportManifest, uploadScope]);

  useEffect(() => {
    let cancelled = false;
    loadNetaReportReviews()
      .then((response) => {
        if (!cancelled) {
          setNetaReportReviews(response.data);
          setNetaReviewsEditable(response.editable);
        }
      })
      .catch(() => {
        // The Equipment page remains usable when the loopback automation API is offline.
      });
    return () => {
      cancelled = true;
    };
  }, [netaReviewsReload]);

  useEffect(() => {
    let cancelled = false;
    loadNetaPositionCheck()
      .then((check) => { if (!cancelled && check.available) setPositionCheck(check); })
      .catch(() => {
        // Optional dataset; the baseline filter stays disabled when it is missing.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const positionIndex = useMemo(() => buildNetaPositionIndex(positionCheck), [positionCheck]);

  const handleNetaReportsChanged = useCallback(() => {
    // A GC rename moves review results to the new file path.
    clearNetaReportReviewCache();
    clearPublishedNetaReviewCache();
    setNetaReviewsReload((value) => value + 1);
  }, []);

  const equipmentRows = useMemo(
    () =>
      flattenEquipmentFromPdms(
        data.pdms,
        data.equipment,
        data.cases,
        data.epsTestItems,
        data.cxalloyReportStatus,
      ),
    [data.cases, data.cxalloyReportStatus, data.epsTestItems, data.equipment, data.pdms],
  );
  const summaryMetrics = useMemo(() => getEquipmentSummaryMetrics(equipmentRows), [equipmentRows]);
  const newNetaCompleteIds = useMemo(() => getNewNetaCompleteIds(data), [data]);
  const kprEquipmentFilterIds = useMemo(
    () =>
      getKprEquipmentFilterIds(
        data,
        kprFilterParam,
        lifecycleStageParam,
        lifecycleTransitionParam,
      ),
    [data, kprFilterParam, lifecycleStageParam, lifecycleTransitionParam],
  );
  const newNetaCompleteCount = useMemo(
    () => getNewNetaCompleteDisplayCount(equipmentRows, newNetaCompleteIds),
    [equipmentRows, newNetaCompleteIds],
  );
  const filterOptions = useMemo(
    () => ({
      equipmentTypes: getFilterOptions(equipmentRows, "equipment_type"),
      statuses: getFilterOptions(equipmentRows, "status"),
      parents: getFilterOptions(equipmentRows, "parent"),
    }),
    [equipmentRows],
  );
  const reviewSummaries = useMemo(() => new Map(
    netaReportReviews ? equipmentRows.map((row) => [
      row.row_id,
      getEquipmentNetaReviewSummary(row.neta_test_report, netaReportReviews, data.netaReportManifest, row.equipment_id ?? row.display_equipment_id),
    ] as const) : [],
  ), [equipmentRows, netaReportReviews, data.netaReportManifest]);
  const netaReviewCounts = useMemo(() => {
    const failed = new Set<string>();
    const reviewRequired = new Set<string>();
    for (const row of equipmentRows) {
      const summary = reviewSummaries.get(row.row_id);
      const equipmentKey = normalizeEquipmentKey(row.display_equipment_id);
      if (summary?.failedCount) failed.add(equipmentKey);
      if (summary?.pendingCount) reviewRequired.add(equipmentKey);
    }
    return { failed: failed.size, reviewRequired: reviewRequired.size };
  }, [equipmentRows, reviewSummaries]);
  const wrongDeviceReportCount = useMemo(() => new Set(equipmentRows
    .filter((row) => getWrongDeviceReports(data.netaReportManifest, row.equipment_id).length)
    .map((row) => normalizeEquipmentKey(row.display_equipment_id))).size,
  [equipmentRows, data.netaReportManifest]);
  const filteredRows = useMemo(() => {
    const rows = filterEquipmentRows(
      equipmentRows,
      deferredFilters,
      newNetaCompleteIds,
      reviewSummaries,
      data.netaReportManifest,
      cableIndex,
      positionIndex,
    );
    return sortEquipmentRows(
      kprEquipmentFilterIds === null
        ? rows
        : rows.filter((row) => equipmentRowMatchesIds(row, kprEquipmentFilterIds)),
    );
  }, [
    deferredFilters,
    equipmentRows,
    kprEquipmentFilterIds,
    reviewSummaries,
    newNetaCompleteIds,
    data.netaReportManifest,
    cableIndex,
    positionIndex,
  ]);
  const selectedGroup = useMemo(() => {
    if (!selectedEquipment) {
      return [];
    }
    const groupKey = normalizeEquipmentKey(selectedEquipment.display_equipment_id);
    const associatedRows = equipmentRows.filter(
      (row) => normalizeEquipmentKey(row.display_equipment_id) === groupKey,
    );
    return associatedRows.length > 0 ? associatedRows : [selectedEquipment];
  }, [equipmentRows, selectedEquipment]);
  const activeQuickFilters = new Set(quickFilters.filter((filter) => filters[quickFilterFields[filter]]));
  const getNextEquipmentReviewAction = useCallback((excludedFiles: ReadonlySet<string>) => {
    if (!selectedEquipment || !netaReviewsEditable) return undefined;
    const currentId = normalizeEquipmentKey(selectedEquipment.display_equipment_id);
    for (const row of filteredRows) {
      if (normalizeEquipmentKey(row.display_equipment_id) === currentId) continue;
      if (!reviewSummaries.get(row.row_id)?.pendingCount) continue;
      const target = findNextNetaReviewWithPdf(row.neta_test_report, netaReportReviews, data.netaReportManifest,
        row.equipment_id ?? row.display_equipment_id, excludedFiles);
      if (target) {
        return () => setSelection({ equipment: row, reviewTarget: target, reviewPassFiles: excludedFiles });
      }
    }
    return undefined;
  }, [data.netaReportManifest, filteredRows, netaReportReviews, netaReviewsEditable, reviewSummaries, selectedEquipment]);

  function handleReviewPassFilesChange(files: ReadonlySet<string>) {
    setSelection((current) => current ? { ...current, reviewPassFiles: files } : current);
  }

  useEffect(() => {
    setFilters(initialFilters());
  }, [quickFilterParam, statusParam, baselineIssueParam, equipmentParam]);

  function handleQuickFilter(filter: EquipmentQuickFilter) {
    const field = quickFilterFields[filter];
    setFilters((current) => ({ ...current, [field]: !current[field] }));
  }

  function resetFilters() {
    setFilters(defaultFilters);
    if (scopeParams.some((param) => searchParams.has(param))) {
      const next = new URLSearchParams(searchParams);
      scopeParams.forEach((param) => next.delete(param));
      setSearchParams(next, { replace: true, state: navigationState });
    }
  }

  const handleSelectEquipment = useCallback((equipment: FlattenedEquipmentRow, reviewTarget?: NetaReviewTarget) => {
    setSelection({ equipment, reviewTarget, reviewPassFiles: new Set() });
  }, []);

  function handleNetaReportReviewUpdated(updated: NetaReportReview) {
    setNetaReportReviews((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        reports: current.reports.map((report) =>
          report.file === updated.file ? updated : report,
        ),
      };
    });
  }

  if (equipmentRows.length === 0) {
    return (
      <EmptyState
        title="No equipment data found."
        description="Run python scripts/etl/run_etl.py first, then refresh this page."
      />
    );
  }

  return (
    <div className="equipment-page mx-auto flex w-full max-w-[1440px] flex-col gap-5">
      <div className="equipment-page-heading">
        <div>
          <h2>Equipment</h2>
          <p>Find an asset, check its test evidence and follow up on open issues.</p>
        </div>
        <div className="equipment-inventory-note">
          <Database className="h-4 w-4" aria-hidden="true" />
          <span><strong>{formatNumber(summaryMetrics.uniqueEquipmentIds)}</strong> equipment IDs<br />Includes cables and terminations</span>
        </div>
      </div>
      <EquipmentSummaryCards
        activeFilters={activeQuickFilters}
        historyComparison={data.historyComparison}
        metrics={summaryMetrics}
        newNetaCompleteCount={newNetaCompleteCount}
        netaReportFailedCount={netaReviewCounts.failed}
        netaReportReviewRequiredCount={netaReviewCounts.reviewRequired}
        netaReportReviewsAvailable={netaReportReviews !== null}
        wrongDeviceReportCount={wrongDeviceReportCount}
        wrongDeviceReportsAvailable={Array.isArray(data.netaReportManifest?.wrong_device_reports)}
        onSelectFilter={handleQuickFilter}
      />

      {netaReportReviews && !netaReviewsEditable ? (
        <p className="equipment-review-note">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
          NETA review results: read-only published snapshot
          {netaReportReviews.published_at
            ? ` · Published ${new Date(netaReportReviews.published_at).toLocaleString()}`
            : ""}. Changes are made locally and appear after the next data publication.
          </span>
        </p>
      ) : null}

      <EquipmentFilters
        baselineAvailable={positionCheck !== null}
        duplicateReportsAvailable={data.netaReportManifest?.duplicate_audit?.available === true}
        equipmentTypes={filterOptions.equipmentTypes}
        filters={filters}
        onChange={setFilters}
        onReset={resetFilters}
        parents={filterOptions.parents}
        statuses={filterOptions.statuses}
      />
      {!data.netaReportManifest?.duplicate_audit?.available && <p className="text-xs text-amber-900">Duplicate check unavailable. Duplicate filters are disabled until report evidence is refreshed.</p>}
      {!!data.netaReportManifest?.duplicate_audit?.errors.length && <details className="text-xs text-amber-900">
        <summary>Duplicate audit diagnostics ({data.netaReportManifest.duplicate_audit.errors.length})</summary>
        {data.netaReportManifest.duplicate_audit.errors.map((error, index) => <p key={index}>{typeof error === "string" ? error : JSON.stringify(error)}</p>)}
      </details>}

      <EquipmentTable
        cableIndex={cableIndex}
        onSelectEquipment={handleSelectEquipment}
        prioritizeEquipment={Boolean(deferredFilters.equipmentSearch.trim())}
        reviewSummaries={reviewSummaries}
        rows={filteredRows}
        selectedRowId={selectedEquipment?.row_id ?? null}
      />

      <EquipmentDetailDrawer
        cableIndex={cableIndex}
        associatedRows={selectedGroup}
        equipment={selectedEquipment}
        cxalloyEvidenceAt={data.cxalloyReportStatus?.generated_at}
        initialReviewTarget={selection?.reviewTarget}
        getNextEquipmentReviewAction={getNextEquipmentReviewAction}
        onReviewPassFilesChange={handleReviewPassFilesChange}
        reviewPassFiles={reviewPassFiles}
        netaReportReviews={netaReportReviews}
        netaReviewsEditable={netaReviewsEditable}
        positionEntry={selectedEquipment
          ? findNetaPositionEntry(positionIndex, selectedEquipment.equipment_id, selectedEquipment.display_equipment_id)
          : null}
        onClose={() => setSelection(null)}
        onNetaReportReviewUpdated={handleNetaReportReviewUpdated}
        onNetaReportsChanged={handleNetaReportsChanged}
      />
    </div>
  );
}
