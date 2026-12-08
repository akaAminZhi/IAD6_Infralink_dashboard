import { AlertTriangle, CheckCircle2, ChevronRight, CircleHelp, FileX2, Repeat2, X, XCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { useDashboardResources } from "../../contexts/DashboardResourcesContext";
import { useNetaReportManifest } from "../../contexts/NetaReportManifestContext";
import { NetaDuplicatePanel } from "../common/NetaDuplicatePanel";
import { NetaVersionReview } from "../common/NetaVersionReview";
import { NetaDuplicateBadge } from "../common/NetaDuplicateBadge";
import type {
  NetaReportReview,
  NetaReportReviewsResponse,
} from "../../types/automation";
import type { CaseIssue } from "../../types/data";
import { updateNetaReportReview } from "../../utils/automationApi";
import { cn } from "../../utils/cn";
import { formatDateTime, formatNumber } from "../../utils/formatters";
import { requiresEquipmentTestTracking } from "../../utils/equipmentTrackingUtils";
import {
  getCasesMissingIssueImageCount,
  getOpenCaseCount,
  isBlank,
  type FlattenedEquipmentRow,
} from "../../utils/equipmentUtils";
import {
  getGcReportRecord,
  getNetaReportNames,
  getNetaReviewReportLink,
  hasGcNetaReportLinks,
  type NetaReportNameMode,
} from "../../utils/netaReports";
import { findNextNetaReviewWithPdf, getNetaReviewsForReport, isPendingNetaReview, type NetaReviewTarget } from "../../utils/netaReportReviews";
import { getReportDuplicates } from "../../utils/netaDuplicates";
import { getWrongDeviceReports } from "../../utils/netaWrongDevice";
import type { ConnectedCableIndex } from "../../utils/connectedCables";
import { ConnectedCablesPanel } from "./ConnectedCablesPanel";
import { EnergizationReadinessPanel } from "./EnergizationReadinessPanel";
import { EquipmentExternalLinks } from "../common/EquipmentExternalLinks";
import { EquipmentUpdateInfo } from "../common/EquipmentUpdateInfo";
import { NetaReportChips, ReportPreviewModal, type ReportPreview } from "../common/NetaReportChips";
import { ResizableNetaReportList } from "../common/ResizableNetaReportList";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { EquipmentCaseList } from "./EquipmentCaseList";
import { CxalloyReportUploadPanel } from "./CxalloyReportUploadPanel";
import { EquipmentNetaBadge } from "./EquipmentNetaBadge";
import { EquipmentCableAtpEvidence } from "./EquipmentCableAtpEvidence";
import { EquipmentPdmAssociations } from "./EquipmentPdmAssociations";
import { NetaGcNameEditor, useLocalGcRenameAccess } from "./NetaGcNameEditor";
import { NetaTestPositionsPanel } from "./NetaTestPositionsPanel";
import type { NetaPositionEquipment } from "../../types/netaPositions";

interface EquipmentDetailDrawerProps {
  cableIndex?: ConnectedCableIndex | null;
  equipment: FlattenedEquipmentRow | null;
  cxalloyEvidenceAt?: string | null;
  initialReviewTarget?: NetaReviewTarget;
  getNextEquipmentReviewAction: (excludedFiles: ReadonlySet<string>) => (() => void) | undefined;
  onReviewPassFilesChange: (files: ReadonlySet<string>) => void;
  reviewPassFiles?: ReadonlySet<string>;
  associatedRows: FlattenedEquipmentRow[];
  netaReportReviews: NetaReportReviewsResponse | null;
  netaReviewsEditable?: boolean;
  onClose: () => void;
  onNetaReportReviewUpdated: (review: NetaReportReview) => void;
  /** Called after a GC report rename so review results can be reloaded. */
  onNetaReportsChanged?: () => void;
  /** Test-position comparison for this equipment (neta_position_check.json). */
  positionEntry?: NetaPositionEquipment | null;
}

function valueOrDash(value: string | number | boolean | null | undefined): string {
  return isBlank(value) ? "--" : String(value);
}

function Field({ label, value }: { label: string; value: string | number | boolean | null | undefined }) {
  return (
    <div className="min-w-0 rounded-md border bg-background p-3">
      <div className="text-xs font-medium uppercase text-muted-foreground">{label}</div>
      <div className="mt-1 break-words text-sm font-medium">{valueOrDash(value)}</div>
    </div>
  );
}

function mergeCases(rows: FlattenedEquipmentRow[]): CaseIssue[] {
  const merged: CaseIssue[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    for (const caseItem of row.cases) {
      const key = !isBlank(caseItem.case_id) ? String(caseItem.case_id).trim() : JSON.stringify(caseItem);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      merged.push(caseItem);
    }
  }

  return merged;
}

function reviewTone(status: NetaReportReview["status"] | null) {
  if (status === "FAILED") {
    return {
      container: "border-red-300 bg-red-50",
      label: "text-red-800",
      text: "Failed",
    };
  }
  if (status === "REVIEW_REQUIRED" || status === "ERROR") {
    return {
      container: "border-orange-300 bg-orange-50",
      label: "text-orange-800",
      text: status === "ERROR" ? "Review required (scan error)" : "Review required",
    };
  }
  if (status === "PASSED") {
    return {
      container: "border-green-300 bg-green-50",
      label: "text-green-800",
      text: "Passed",
    };
  }
  return {
    container: "border-slate-200 bg-slate-50",
    label: "text-slate-600",
    text: "Not checked",
  };
}

type ReviewDecision = "PASSED" | "FAILED";

function PdfReviewDetails({ review, reportName, showFile, editable, onReviewUpdated, previewPanel, onNext }: {
  review: NetaReportReview;
  reportName: string;
  showFile: boolean;
  editable: boolean;
  onReviewUpdated: (review: NetaReportReview) => void;
  previewPanel: HTMLDivElement | null;
  onNext?: () => void;
}) {
  const selectId = useId();
  const [draft, setDraft] = useState<ReviewDecision | "">("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const result = review.status === "PASSED" || review.status === "FAILED" ? review.status : "";
  const reviewedAt = review.manual_review?.reviewed_at;
  const tone = reviewTone(review.status);

  useEffect(() => {
    if (!saving && (saved || saveError)) feedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [saved, saveError, saving]);

  async function saveDecision() {
    if (!editable || !draft || draft === result || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const response = await updateNetaReportReview(review.file, draft);
      onReviewUpdated(response.report);
      setSaved(true);
      setDraft("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to update the review result.";
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  }

  const evidence = review.evidence?.length ? (
    <div className={cn("space-y-1 leading-relaxed", tone.label)}>
      {review.evidence.map((line, index) => (
        <p className="whitespace-pre-wrap break-words" key={index}>{line}</p>
      ))}
    </div>
  ) : review.status !== "PASSED" ? (
    <p className="text-muted-foreground">No evidence provided in the check results.</p>
  ) : null;
  const details = (
    <div className="space-y-2 text-xs">
      {showFile ? <p className="break-all font-medium">{review.file}</p> : null}
      {!previewPanel && evidence}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label className="font-medium" htmlFor={selectId}>PDF review result</label>
            <select aria-label={`PDF review result for ${showFile ? review.file : reportName}`}
              className="h-8 rounded-md border bg-background px-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              disabled={saving}
              id={selectId}
              onChange={(event) => {
                setDraft(event.target.value as ReviewDecision);
                setSaveError(null);
              }}
              value={draft || result}>
              <option disabled value="">Choose a result</option>
              <option value="PASSED">PASS</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>
          <Button className="h-8 px-3 text-xs" disabled={saving || !draft || draft === result}
            onClick={() => void saveDecision()} type="button">
            {saving ? "Saving…" : "Save review decision"}
          </Button>
        </div>
      ) : null}
      <div className="space-y-1 empty:hidden" ref={feedback}>
        {saved || review.manual_review?.status || reviewedAt ? (
          <p className="flex flex-wrap gap-x-2 text-muted-foreground" role="status">
            <span>Saved result: <strong className="font-semibold text-foreground">{tone.text}</strong></span>
            {reviewedAt ? <time dateTime={reviewedAt}>{formatDateTime(reviewedAt)}</time> : null}
          </p>
        ) : showFile ? <p className={tone.label}>{tone.text}</p> : null}
        {saveError ? <p className="text-destructive" role="alert">{saveError}</p> : null}
      </div>
      {previewPanel && editable ? (
        <div className="space-y-1">
          <Button className="h-8 px-3 text-xs" disabled={!onNext || saving} onClick={onNext} type="button" variant="outline">
            Next pending PDF
          </Button>
          {!onNext ? <p className="text-muted-foreground">No more pending PDFs in this review pass.</p> : null}
        </div>
      ) : null}
      {previewPanel && evidence}
    </div>
  );
  return previewPanel ? createPortal(details, previewPanel) : details;
}

function NetaReportNames({
  value,
  equipmentId,
  reviews,
  onReviewUpdated,
  onReportsChanged,
  editable,
  initialReviewTarget,
  getNextEquipmentReviewAction,
  onReviewPassFilesChange,
  reviewPassFiles,
  positionEntry = null,
}: {
  value: string | null;
  equipmentId: string | null;
  reviews: NetaReportReviewsResponse | null;
  onReviewUpdated: (review: NetaReportReview) => void;
  onReportsChanged?: () => void;
  editable: boolean;
  initialReviewTarget?: NetaReviewTarget;
  getNextEquipmentReviewAction: EquipmentDetailDrawerProps["getNextEquipmentReviewAction"];
  onReviewPassFilesChange: EquipmentDetailDrawerProps["onReviewPassFilesChange"];
  reviewPassFiles?: ReadonlySet<string>;
  positionEntry?: NetaPositionEquipment | null;
}) {
  const manifest = useNetaReportManifest();
  const manifestResource = useDashboardResources(["netaReportManifest"]);
  const canRenameGc = useLocalGcRenameAccess();
  const disclosureId = useId();
  const [expandedReports, setExpandedReports] = useState(() => new Set(
    initialReviewTarget ? [initialReviewTarget.reportName] : [],
  ));
  const [nameMode, setNameMode] = useState<NetaReportNameMode>("original");
  const [showRequestedCopy, setShowRequestedCopy] = useState(true);
  const [reviewRequest, setReviewRequest] = useState(initialReviewTarget);
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [previewPanel, setPreviewPanel] = useState<HTMLDivElement | null>(null);
  const initialReportRef = useRef<HTMLLIElement>(null);
  const reportNames = getNetaReportNames(value);
  // A report naming another device holds the whole formal set until a corrected report is posted.
  const mismatches = new Map(getWrongDeviceReports(manifest, equipmentId)
    .map((report) => [report.name.trim().toLowerCase(), report]));
  const canShowGcNames = hasGcNetaReportLinks(reportNames, manifest, equipmentId);
  const reportEntries = reportNames.map((reportName) => ({
    reportName,
    matchedReviews: getNetaReviewsForReport(reportName, reviews, manifest, equipmentId),
  }));
  const currentReviews = reportEntries.find(({ reportName }) => reportName === preview?.displayName)?.matchedReviews ?? [];
  const linkForReview = (reportName: string, file: string) =>
    getNetaReviewReportLink(reportName, file, manifest, equipmentId);
  const previewReview = preview && currentReviews.find((review) =>
    linkForReview(preview.displayName, review.file)?.url === preview.url &&
    (editable || review.status !== "PASSED" || review.evidence?.length || review.manual_review),
  );
  const reviewedCopy = preview && !previewReview && editable ? currentReviews.find((review) =>
    linkForReview(preview.displayName, review.file),
  ) : null;

  const excludedFiles = previewReview ? new Set(reviewPassFiles).add(previewReview.file) : undefined;
  const nextTarget = excludedFiles
    ? findNextNetaReviewWithPdf(value, reviews, manifest, equipmentId, excludedFiles)
    : undefined;

  function openReview(target: NetaReviewTarget) {
    setExpandedReports((current) => new Set(current).add(target.reportName));
    setShowRequestedCopy(true);
    setReviewRequest(target);
  }
  const continueReview = nextTarget && excludedFiles ? () => {
    onReviewPassFilesChange(excludedFiles);
    openReview(nextTarget);
  } : excludedFiles && editable ? getNextEquipmentReviewAction(excludedFiles) : undefined;

  useEffect(() => {
    initialReportRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [reviewRequest]);

  return (
    <section aria-label="NETA test reports" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">NETA Test Report</h3>
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{reportNames.length}</span>
          {!editable && reviews ? <span className="text-xs text-muted-foreground">Read only</span> : null}
        </div>
        {canShowGcNames ? (
          <button
            aria-label="Toggle NETA report names between original and GC"
            aria-pressed={nameMode === "gc"}
            className="rounded-md border px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => {
              setShowRequestedCopy(false);
              setNameMode((currentMode) => (currentMode === "original" ? "gc" : "original"));
            }}
            title={nameMode === "original" ? "Show GC names" : "Show original names"}
            type="button"
          >
            <span className="flex items-center gap-1.5 text-xs"><Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />{nameMode === "gc" ? "GC names" : "Original names"}</span>
          </button>
        ) : null}
      </div>
      {reportNames.length > 0 ? <ResizableNetaReportList as="ul" className="mt-3 bg-muted/10" contentClassName="divide-y">
        {reportEntries.map(({ reportName, matchedReviews }, reportIndex) => {
          const duplicates = getReportDuplicates(manifest, equipmentId, reportName);
          const primaryStatus = matchedReviews.some((review) => review.status === "FAILED")
            ? "FAILED"
            : matchedReviews.some((review) => isPendingNetaReview(review.status))
              ? "REVIEW_REQUIRED"
              : matchedReviews.some((review) => review.status === "PASSED")
                ? "PASSED"
                : null;
          const mismatch = mismatches.get(reportName.trim().toLowerCase());
          const tone = mismatch
            ? { container: "border-red-300 bg-red-50", label: "text-red-800", text: "File mismatch" }
            : reviews
            ? reviewTone(primaryStatus)
            : {
                container: "border-slate-200 bg-slate-50",
                label: "text-slate-600",
                text: "Review data unavailable",
              };
          const evidenceReviews = matchedReviews.filter((review) => review.status !== "PASSED" || review.evidence?.length);
          const detailReviews = editable ? matchedReviews : matchedReviews.filter((review) =>
            review.status !== "PASSED" || review.evidence?.length || review.manual_review,
          );
          const StatusIcon = mismatch ? FileX2 : primaryStatus === "PASSED" ? CheckCircle2 : primaryStatus === "FAILED" ? XCircle
            : primaryStatus === "REVIEW_REQUIRED" ? AlertTriangle : CircleHelp;
          const isRequestedReport = reviewRequest?.reportName === reportName;
          const expanded = expandedReports.has(reportName);
          const hasDetails = detailReviews.length > 0;
          const panelId = `${disclosureId}-${reportIndex}`;
          const gcRecord = getGcReportRecord(reportName, manifest, equipmentId);
          const positionReport = gcRecord ? positionEntry?.reports.find((report) =>
            report.file.toLowerCase() === String(gcRecord.relative_path ?? "").toLowerCase()) : undefined;
          return (
            <li className={cn("min-w-0", mismatch && "bg-red-50/60")}
              data-review-status={mismatch ? "FILE_MISMATCH" : primaryStatus ?? "NOT_CHECKED"} key={reportName}
              ref={isRequestedReport ? initialReportRef : undefined}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <div className="col-span-2 min-w-0">
                  <NetaReportChips equipmentId={equipmentId} compactNameMode={nameMode}
                    initialReviewTarget={isRequestedReport && showRequestedCopy ? reviewRequest : undefined}
                    onPreview={setPreview}
                    reports={[reportName]} showLinkedFileNames listAppearance showDuplicateBadge={false} className="grid-cols-1 lg:grid-cols-1" />
                  {mismatch ? (
                    <p className="mt-1 break-words text-xs text-red-800">
                      Report names <span className="font-medium">{mismatch.identifier}</span>
                      {positionReport?.suggested_gc_name
                        ? <>. Suggested name: <span className="font-mono font-medium">{positionReport.suggested_gc_name}</span></>
                        : mismatch.required_slot ? <>. Needs a report for <span className="font-medium">{mismatch.required_slot}</span></> : null}
                      . Formal reports are held until a corrected report is posted in Infralink Updates.
                    </p>
                  ) : null}
                  {gcRecord ? (
                    <NetaGcNameEditor
                      suggestedName={mismatch ? null : positionReport?.suggested_gc_name ?? null}
                      // Renaming cannot release a held set; only a corrected report can.
                      canRename={canRenameGc && !mismatches.size}
                      onRenamed={async () => {
                        await manifestResource.refresh();
                        onReportsChanged?.();
                      }}
                      record={gcRecord}
                    />
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn("inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium", tone.container, tone.label)}>
                    <StatusIcon className="h-3 w-3 shrink-0" aria-hidden="true" />{tone.text}
                  </span>
                  <NetaDuplicateBadge matches={duplicates} />
                </div>
                {hasDetails ? <button type="button" aria-expanded={expanded} aria-controls={panelId}
                  aria-label={`${evidenceReviews.length ? "Evidence" : "Review"} for ${reportName}`}
                  className="inline-flex items-center justify-self-end gap-1 rounded px-1 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setExpandedReports((current) => {
                    const next = new Set(current);
                    if (next.has(reportName)) next.delete(reportName); else next.add(reportName);
                    return next;
                  })}>
                  <ChevronRight className={cn("h-3.5 w-3.5", expanded && "rotate-90")} aria-hidden="true" />
                  {evidenceReviews.length ? "Evidence" : "Review"}
                </button> : <span className="hidden sm:block" />}
              </div>
              {hasDetails ? <div id={panelId} hidden={!expanded} className="space-y-3 border-t bg-muted/20 px-4 py-3">
                {detailReviews.map((review) => {
                  const inPreview = preview?.displayName === reportName && previewReview === review;
                  return <PdfReviewDetails key={review.file} review={review} reportName={reportName}
                    showFile={matchedReviews.length > 1} editable={editable} onReviewUpdated={onReviewUpdated}
                    previewPanel={inPreview ? previewPanel : null}
                    onNext={continueReview} />;
                })}
              </div> : null}
            </li>
          );
        })}
      </ResizableNetaReportList> : (
        <div className="mt-2 text-sm text-muted-foreground">--</div>
      )}
      <ReportPreviewModal preview={preview} onClose={() => setPreview(null)}
        sidebar={previewReview || reviewedCopy ? (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold">PDF review</h3>
              <p className="break-words text-xs text-muted-foreground">{equipmentId}</p>
            </div>
            {previewReview ? <div ref={setPreviewPanel} /> : preview && reviewedCopy ? (
              <Button className="h-8 px-3 text-xs" type="button" variant="outline"
                onClick={() => openReview({ reportName: preview.displayName, file: reviewedCopy.file })}>
                Open PDF for review
              </Button>
            ) : null}
          </div>
        ) : undefined} />
    </section>
  );
}

export function EquipmentDetailDrawer({
  cableIndex = null,
  equipment,
  cxalloyEvidenceAt,
  initialReviewTarget,
  getNextEquipmentReviewAction,
  onReviewPassFilesChange,
  reviewPassFiles,
  associatedRows,
  netaReportReviews,
  netaReviewsEditable = false,
  onClose,
  onNetaReportReviewUpdated,
  onNetaReportsChanged,
  positionEntry = null,
}: EquipmentDetailDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const isOpen = equipment !== null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    const trigger = document.activeElement;
    dialog.showModal();
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [isOpen]);

  function wrapTab(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("dialog") !== event.currentTarget) return;

    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, iframe, summary, [tabindex]",
    )).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") &&
      element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible");
    const first = controls[0];
    const last = controls[controls.length - 1];
    const destination = event.shiftKey
      ? (event.target === first || event.target === titleRef.current ? last : undefined)
      : (event.target === last ? first : undefined);
    if (destination) {
      event.preventDefault();
      destination.focus();
    }
  }

  if (!equipment) {
    return null;
  }

  const rows = associatedRows.length > 0 ? associatedRows : [equipment];
  const relatedCases = mergeCases(rows);
  const openCaseCount = rows.reduce((total, row) => total + getOpenCaseCount(row), 0);
  const missingImageCount = rows.reduce(
    (total, row) => total + getCasesMissingIssueImageCount(row),
    0,
  );
  const pdmNames = rows
    .map((row) => row.pdm_name)
    .filter((name): name is string => !isBlank(name));
  const trackingRequired = requiresEquipmentTestTracking(equipment);

  return (
    <dialog
      aria-labelledby={titleId}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-visible bg-transparent p-0 text-foreground backdrop:bg-black/20"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={wrapTab}
      ref={dialogRef}
    >
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-6xl flex-col overflow-hidden border-l bg-background shadow-xl xl:w-[78vw]">
        <header className="border-b bg-card p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="break-words text-xl font-semibold tracking-normal" id={titleId} ref={titleRef} tabIndex={-1}>
                {equipment.display_equipment_id}
              </h2>
              <EquipmentExternalLinks equipmentId={equipment.equipment_id} />
              <p className="mt-1 text-sm text-muted-foreground">
                {equipment.status ?? "Unknown status"} - {pdmNames.length > 1 ? "Multiple PDMs" : pdmNames[0] ?? "No PDM association"}
              </p>
            </div>
            <Button aria-label="Close equipment detail" onClick={onClose} type="button" variant="ghost">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </header>

        <div
          aria-label="Equipment details"
          className="flex-1 overflow-y-auto p-5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          role="region"
          tabIndex={0}
        >
          <div className="grid grid-cols-1 gap-4">
            <Card>
              <CardContent className="space-y-4 p-4">
                <div>
                  <h3 className="text-lg font-semibold tracking-normal">Equipment Summary</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Current equipment status, NETA readiness, and issue visibility.
                  </p>
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <Field label="Equipment ID or Source Label" value={equipment.display_equipment_id} />
                  <Field label="Current Status" value={equipment.status} />
                  <Field label="Equipment Type" value={equipment.equipment_type} />
                  <Field label="PDM Name" value={pdmNames.length > 1 ? `${pdmNames.length} PDMs` : pdmNames[0]} />
                  <div className="min-w-0 rounded-md border bg-background p-3">
                      <div className="text-xs font-medium text-muted-foreground">NETA Completion</div>
                    <div className="mt-2">
                      <EquipmentNetaBadge equipment={equipment} />
                    </div>
                  </div>
                  <Field
                    label="NETA Completed Time"
                    value={trackingRequired ? formatDateTime(equipment.neta_completed_at) : "--"}
                  />
                  <Field label="Open Case Count" value={formatNumber(openCaseCount)} />
                  <Field label="Cases Missing Issue Image" value={formatNumber(missingImageCount)} />
                </div>
                <EquipmentUpdateInfo updated_by={equipment.updated_by} updated_at={equipment.updated_at} />
              </CardContent>
            </Card>

            <EnergizationReadinessPanel equipment={equipment} cableIndex={cableIndex} />
            <div className={`grid min-w-0 items-start gap-4 ${trackingRequired || initialReviewTarget ? "lg:grid-cols-2" : ""}`} aria-label="Equipment test evidence">
              {trackingRequired || initialReviewTarget ? <Card className="min-w-0">
                <CardContent className="space-y-4 p-4">
                  <NetaReportNames
                    key={equipment.row_id}
                    equipmentId={equipment.equipment_id}
                    editable={netaReviewsEditable}
                    initialReviewTarget={initialReviewTarget}
                    getNextEquipmentReviewAction={getNextEquipmentReviewAction}
                    onReviewPassFilesChange={onReviewPassFilesChange}
                    reviewPassFiles={reviewPassFiles}
                    onReviewUpdated={onNetaReportReviewUpdated}
                    onReportsChanged={onNetaReportsChanged}
                    reviews={netaReportReviews}
                    value={equipment.neta_test_report}
                    positionEntry={positionEntry}
                  />
                  <NetaTestPositionsPanel entry={positionEntry} />
                  <EquipmentCableAtpEvidence equipment={equipment} />
                  <NetaDuplicatePanel key={equipment.equipment_id} equipmentId={equipment.equipment_id} />
                  <NetaVersionReview key={`versions-${equipment.equipment_id}`} equipmentId={equipment.equipment_id} />
                  {equipment.cxalloy_upload_status || equipment.cxalloy_reports != null ? (
                    <CxalloyReportUploadPanel equipment={equipment} evidenceAt={cxalloyEvidenceAt} />
                  ) : null}
                </CardContent>
              </Card> : null}
              <Card className="min-w-0">
                <CardContent className="space-y-4 p-4">
                  <ConnectedCablesPanel key={equipment.equipment_id ?? equipment.row_id} equipment={equipment} cableIndex={cableIndex} />
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardContent className="space-y-4 p-4">
                <div>
                  <h3 className="text-lg font-semibold tracking-normal">Asset Information</h3>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <Field label="Manufacturer" value={equipment.manufacturer} />
                  <Field label="Model" value={equipment.model} />
                  <Field label="Serial Number" value={equipment.serial_number} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-4 p-4">
                <div>
                  <h3 className="text-lg font-semibold tracking-normal">PDM Associations</h3>
                </div>
                <EquipmentPdmAssociations rows={rows} />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-4 p-4">
                <div>
                  <h3 className="text-lg font-semibold tracking-normal">Related Cases / Issues</h3>
                </div>
                <EquipmentCaseList cases={relatedCases} />
              </CardContent>
            </Card>
          </div>
        </div>
      </aside>
    </dialog>
  );
}
