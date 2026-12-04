import { useDashboardResources } from "../../contexts/DashboardResourcesContext";
import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useNetaReportManifest } from "../../contexts/NetaReportManifestContext";
import { cn } from "../../utils/cn";
import { getReportDuplicates } from "../../utils/netaDuplicates";
import { NetaDuplicateBadge } from "./NetaDuplicateBadge";
import {
  getNetaReportLinks,
  getNetaReviewReportLink,
  type NetaReportLink,
  type NetaReportNameMode,
} from "../../utils/netaReports";
import type { NetaReviewTarget } from "../../utils/netaReportReviews";

interface NetaReportChipsProps {
  reports: string[];
  equipmentId?: string | null;
  className?: string;
  compactNameMode?: NetaReportNameMode;
  showLinkedFileNames?: boolean;
  stackedCompact?: boolean;
  listAppearance?: boolean;
  showDuplicateBadge?: boolean;
  initialReviewTarget?: NetaReviewTarget;
  onPreview?: (preview: ReportPreview) => void;
}

export interface ReportPreview {
  displayName: string;
  fileName: string;
  sourceLabel: string;
  url: string;
  returnFocus?: HTMLElement;
}

function makePreview(reportName: string, link: NetaReportLink, returnFocus: HTMLElement): ReportPreview {
  return {
    displayName: reportName,
    fileName: link.fileName,
    sourceLabel: link.reportStage === "temporary" ? `${link.sourceLabel} (temporary)` : link.sourceLabel,
    url: link.url,
    returnFocus,
  };
}

export function ReportPreviewModal({
  preview,
  onClose,
  sidebar,
}: {
  preview: ReportPreview | null;
  onClose: () => void;
  sidebar?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const trigger = useRef<Element | null>(null);
  const titleId = useId();
  const isOpen = preview !== null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!preview || !dialog) return;
    if (!dialog.open) {
      trigger.current = document.activeElement;
      dialog.showModal();
    }
    if (preview.returnFocus) trigger.current = preview.returnFocus;
    closeRef.current?.focus({ preventScroll: true });
  }, [preview]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    return () => {
      dialog.close();
      const opener = trigger.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    dialog.addEventListener("keydown", handleEscape);
    return () => dialog.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  if (!preview) {
    return null;
  }

  return (
    <dialog aria-labelledby={titleId}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 text-foreground backdrop:bg-black/35"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={(event) => event.stopPropagation()}
      ref={dialogRef}>
      <button
        aria-label="Close NETA report preview overlay"
        className="absolute inset-0 focus-visible:outline-none"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        tabIndex={-1}
        type="button"
      />
      <section
        className="absolute inset-3 flex flex-col overflow-hidden rounded-md border bg-background shadow-2xl md:inset-6"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b bg-card p-4">
          <div className="min-w-0">
            <h2 id={titleId} className="min-w-0 break-words text-base font-semibold tracking-normal">
              {preview.fileName}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">{preview.sourceLabel}</p>
            {preview.displayName !== preview.fileName ? (
              <div className="mt-1 break-words text-xs text-muted-foreground">
                {preview.displayName}
              </div>
            ) : null}
          </div>
          <button
            aria-label="Close NETA report preview"
            className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            ref={closeRef}
            type="button"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className={cn("grid min-h-0 flex-1", sidebar &&
          "grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1")}>
          {sidebar ? (
            <aside aria-label="PDF review" className="max-h-[40dvh] overflow-y-auto border-t bg-card p-4 lg:max-h-none lg:border-l lg:border-t-0">
              {sidebar}
            </aside>
          ) : null}
          <iframe className="order-first h-full w-full bg-white" src={preview.url} title={preview.fileName} />
        </div>
      </section>
    </dialog>
  );
}

export function NetaReportChips({
  reports,
  equipmentId,
  className,
  compactNameMode = "original",
  showLinkedFileNames = false,
  stackedCompact = false,
  listAppearance = false,
  showDuplicateBadge = true,
  initialReviewTarget,
  onPreview,
}: NetaReportChipsProps) {
  const manifest = useNetaReportManifest(reports.length > 0);
  const { loading } = useDashboardResources(["netaReportManifest"], reports.length > 0);
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const requestedButton = useRef<HTMLButtonElement>(null);
  const attemptedPreview = useRef<NetaReviewTarget>();
  const openPreview = onPreview ?? setPreview;
  const requestedLink = useMemo(() => initialReviewTarget
    ? getNetaReviewReportLink(initialReviewTarget.reportName, initialReviewTarget.file, manifest, equipmentId)
    : null, [initialReviewTarget, manifest, equipmentId]);

  useEffect(() => {
    if (loading || !initialReviewTarget || attemptedPreview.current === initialReviewTarget) return;
    const trigger = requestedButton.current;
    if (requestedLink && trigger) {
      attemptedPreview.current = initialReviewTarget;
      openPreview(makePreview(initialReviewTarget.reportName, requestedLink, trigger));
    }
  }, [initialReviewTarget, loading, requestedLink, openPreview]);

  if (loading) return <span className="text-sm text-muted-foreground">Loading report links?</span>;

  if (reports.length === 0) {
    return <span className="text-sm text-muted-foreground">--</span>;
  }

  return (
    <>
      <div
        className={cn(
          showLinkedFileNames
            ? stackedCompact ? "grid grid-cols-1 gap-1.5" : "grid gap-2 lg:grid-cols-2"
            : "flex w-full flex-wrap gap-2 overflow-x-auto",
          className,
        )}
      >
        {reports.map((reportName, index) => {
          const links = getNetaReportLinks(reportName, manifest, equipmentId);
          const originalLink = links.find((link) => link.sourceKey === "downloaded") ?? null;
          const gcLink = links.find((link) => link.sourceKey === "gc") ?? null;
          const duplicates = showDuplicateBadge ? getReportDuplicates(manifest, equipmentId, reportName) : [];
          const duplicateBadge = duplicates.length ? <NetaDuplicateBadge matches={duplicates} /> : null;

          if (showLinkedFileNames) {
            const isRequested = initialReviewTarget?.reportName === reportName;
            const displayLink =
              (isRequested ? requestedLink : null) ??
              (compactNameMode === "gc" ? gcLink ?? originalLink : originalLink ?? gcLink);
            const displayName = isRequested && requestedLink
              ? requestedLink.fileName
              : compactNameMode === "gc" ? gcLink?.fileName ?? reportName : reportName;

            if (listAppearance) return <div className="min-w-0 text-xs leading-5" key={`${reportName}-${index}`}>
              {displayLink ? <button type="button" title={displayLink.fileName}
                ref={isRequested ? requestedButton : undefined}
                className="block w-full break-all text-left text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(event) => { event.stopPropagation(); openPreview(makePreview(reportName, displayLink, event.currentTarget)); }}>
                {displayName}
              </button> : <span className="block break-all">{displayName}</span>}
              {displayLink?.reportStage === "temporary" || duplicateBadge ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {displayLink?.reportStage === "temporary" ? <span className="text-[10px] text-amber-800">Temporary</span> : null}
                  {duplicateBadge}
                </div>
              ) : null}
              {!displayLink ? <span className="text-[11px] text-muted-foreground">No local PDF link found.</span> : null}
              {isRequested && displayLink && !requestedLink ? (
                <span className="block text-xs text-muted-foreground">The PDF for this review is unavailable.</span>
              ) : null}
            </div>;

            return (
              <div
                className={cn("max-w-full overflow-hidden rounded-md border border-blue-200 bg-blue-50 text-blue-950 shadow-sm", stackedCompact ? "text-[11px]" : "text-xs")}
                key={`${reportName}-${index}`}
              >
                {displayLink ? (
                  <button
                    className={cn("block w-full break-all text-left font-semibold underline-offset-4 hover:bg-blue-100 hover:underline", stackedCompact ? "px-2 py-1.5" : "px-3 py-2")}
                    onClick={(event) => {
                      event.stopPropagation();
                      openPreview(makePreview(reportName, displayLink, event.currentTarget));
                    }}
                    title={displayLink.fileName}
                    type="button"
                  >
                    {displayName}
                  </button>
                ) : (
                  <div className={cn("break-all font-semibold", stackedCompact ? "px-2 py-1.5" : "px-3 py-2")}>{displayName}</div>
                )}
                {displayLink?.reportStage === "temporary" || duplicateBadge ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-blue-200 bg-white/70 px-2 py-1">
                    {displayLink?.reportStage === "temporary" ? <span className="text-[10px] text-amber-800">Temporary</span> : null}
                    {duplicateBadge}
                  </div>
                ) : null}
                {!displayLink ? (
                  <div className="border-t border-blue-200 bg-white/70 px-3 py-2 text-muted-foreground">
                    No local PDF link found.
                  </div>
                ) : null}
              </div>
            );
          }

          const compactLink = compactNameMode === "gc" ? gcLink ?? originalLink : originalLink ?? gcLink;
          const compactDisplayName =
            compactNameMode === "gc" ? gcLink?.fileName ?? reportName : reportName;

          return (
            <span
              className="inline-flex w-full max-w-full flex-wrap items-center overflow-hidden rounded-md border border-blue-200 bg-blue-50 text-xs font-medium leading-5 text-blue-950 shadow-sm"
              key={`${reportName}-${index}`}
              title={compactDisplayName}
            >
              {compactLink?.reportStage === "temporary" ? (
                <span className="px-2.5 text-[10px] font-semibold text-amber-800">Temporary</span>
              ) : null}
              {compactLink ? (
                <button
                  className="min-w-0 flex-1 truncate px-2.5 py-1 text-left underline-offset-4 hover:bg-blue-100 hover:underline"
                  onClick={(event) => {
                    event.stopPropagation();
                    openPreview(makePreview(reportName, compactLink, event.currentTarget));
                  }}
                  title={compactLink.fileName}
                  type="button"
                >
                  {compactDisplayName}
                </button>
              ) : (
                <span className="min-w-0 flex-1 truncate px-2.5 py-1">{compactDisplayName}</span>
              )}
              {duplicateBadge ? <span className="m-1 inline-flex">{duplicateBadge}</span> : null}
            </span>
          );
        })}
      </div>
      <ReportPreviewModal preview={preview} onClose={() => setPreview(null)} />
    </>
  );
}
