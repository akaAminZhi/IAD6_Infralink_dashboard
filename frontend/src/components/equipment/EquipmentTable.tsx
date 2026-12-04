import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Repeat2 } from "lucide-react";
import { useEffect, useMemo, useState, type FocusEvent } from "react";

import { useNetaReportManifest } from "../../contexts/NetaReportManifestContext";
import { cn } from "../../utils/cn";
import { formatNumber } from "../../utils/formatters";
import {
  getCasesMissingIssueImageCount,
  getNetaReportNames,
  getEquipmentTestReportCount,
  getOpenCaseCount,
  hasMissingNetaReport,
  type FlattenedEquipmentRow,
} from "../../utils/equipmentUtils";
import { hasGcNetaReportLinks } from "../../utils/netaReports";
import type { EquipmentNetaReviewSummary, NetaReviewTarget } from "../../utils/netaReportReviews";
import { equipmentSearchPriority } from "../../utils/searchUtils";
import { EmptyState } from "../common/EmptyState";
import { NetaReportChips } from "../common/NetaReportChips";
import { NetaDuplicateSummary } from "../common/NetaDuplicatePanel";
import { StatusBadge } from "../common/StatusBadge";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { EquipmentAttentionBadges } from "./EquipmentAttentionBadges";
import { CxalloyUploadBadge } from "./CxalloyUploadBadge";
import { EquipmentNetaBadge } from "./EquipmentNetaBadge";
import { EquipmentCableAtpEvidence } from "./EquipmentCableAtpEvidence";
import { connectedCableCounts, equipmentEnergizationReadiness, getConnectedCables, type ConnectedCableIndex } from "../../utils/connectedCables";
import { ConnectedCablesPanel } from "./ConnectedCablesPanel";
import { EnergizationReadyBadge } from "./EnergizationReadyBadge";

interface EquipmentTableProps {
  cableIndex?: ConnectedCableIndex | null;
  rows: FlattenedEquipmentRow[];
  selectedRowId: string | null;
  onSelectEquipment: (row: FlattenedEquipmentRow, reviewTarget?: NetaReviewTarget) => void;
  reviewSummaries: ReadonlyMap<string, EquipmentNetaReviewSummary>;
  prioritizeEquipment?: boolean;
}

const PAGE_SIZE = 100;
type ReportNameMode = "original" | "gc";

function revealTableFocus({ currentTarget: viewport, target }: FocusEvent<HTMLDivElement>) {
  if (!viewport.clientWidth || !viewport.contains(target) || !target.matches(":focus-visible")) return;

  const cell = target.closest("th, td");
  const firstCell = cell?.parentElement?.firstElementChild;
  if (!cell || !firstCell) return;

  // Leave room for the focus ring and the sticky cells that cover the scrollport.
  const inset = 4;
  const frame = viewport.getBoundingClientRect();
  const bounds = target.getBoundingClientRect();
  const leftEdge = frame.left + viewport.clientLeft;
  const topEdge = frame.top + viewport.clientTop;
  const right = leftEdge + viewport.clientWidth - inset;
  const bottom = topEdge + viewport.clientHeight - inset;
  const left = firstCell.getBoundingClientRect().right + inset;
  const header = cell.closest("table")?.tHead?.rows[0]?.cells[0];
  const top = (header?.getBoundingClientRect().bottom ?? topEdge) + inset;

  let x = 0;
  if (firstCell !== cell) {
    if (bounds.left < left) x = bounds.left - left;
    else if (bounds.right > right) x = Math.min(bounds.right - right, bounds.left - left);
  }

  let y = 0;
  if (cell.tagName === "TD") {
    if (bounds.top < top) y = bounds.top - top;
    else if (bounds.bottom > bottom) y = Math.min(bounds.bottom - bottom, bounds.top - top);
  }

  if (x || y) viewport.scrollBy(x, y);
}

function ConnectedCablesCell({ equipment, cableIndex }: { equipment: FlattenedEquipmentRow; cableIndex: ConnectedCableIndex | null }) {
  const [expanded, setExpanded] = useState(false);
  if (!cableIndex) return <span className="text-xs text-muted-foreground">Unavailable</span>;
  const counts = connectedCableCounts(getConnectedCables(equipment, cableIndex), cableIndex);
  return <div className={expanded ? "w-[420px] space-y-3" : "space-y-1"} onClick={(event) => event.stopPropagation()}>
    <Button type="button" variant="outline" className="h-8 px-2 text-xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {counts.total} cables
    </Button>
    <p className="text-xs text-muted-foreground" title={`${counts.tested} tested; ${counts.failed} failed; ${counts.unconfirmed} unconfirmed; ${counts.withReport} with reports`}>
      {counts.ready}/{counts.total} tested + report
    </p>
    {expanded ? <ConnectedCablesPanel equipment={equipment} cableIndex={cableIndex} /> : null}
  </div>;
}

function SortableHeader({
  children,
  column,
}: {
  children: string;
  column: {
    getCanSort: () => boolean;
    getIsSorted: () => false | "asc" | "desc";
    getToggleSortingHandler: () => ((event: unknown) => void) | undefined;
  };
}) {
  const sorted = column.getIsSorted();
  const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ChevronsUpDown;

  if (!column.getCanSort()) {
    return <span>{children}</span>;
  }

  return (
    <button
      className="inline-flex items-center gap-1 text-left font-medium"
      onClick={column.getToggleSortingHandler()}
      type="button"
    >
      {children}
      <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}

export function EquipmentTable({ rows, selectedRowId, onSelectEquipment, reviewSummaries, prioritizeEquipment = false, cableIndex = null }: EquipmentTableProps) {
  const [sorting, setSorting] = useState<SortingState>([
    { id: "openCases", desc: true },
  ]);
  const [pageIndex, setPageIndex] = useState(0);
  const [expandedReportModes, setExpandedReportModes] = useState<Map<string, ReportNameMode>>(
    () => new Map(),
  );
  const netaReportManifest = useNetaReportManifest();

  function toggleReports(rowId: string) {
    setExpandedReportModes((current) => {
      const next = new Map(current);
      const currentMode = next.get(rowId);
      if (currentMode) {
        next.delete(rowId);
      } else {
        next.set(rowId, "original");
      }
      return next;
    });
  }

  function toggleReportNames(rowId: string) {
    setExpandedReportModes((current) => {
      const mode = current.get(rowId);
      if (!mode) return current;
      const next = new Map(current);
      next.set(rowId, mode === "original" ? "gc" : "original");
      return next;
    });
  }

  const columns = useMemo<ColumnDef<FlattenedEquipmentRow>[]>(
    () => [
      {
        accessorKey: "display_equipment_id",
        header: "Equipment ID",
        cell: ({ row }) => {
          const equipment = row.original;
          const summary = reviewSummaries.get(equipment.row_id);
          const nextReport = summary?.nextPendingReport;
          return (
            <div className="space-y-2">
              <button
                className="equipment-id-button"
                onClick={(event) => {
                  event.stopPropagation();
                  event.currentTarget.focus({ preventScroll: true });
                  onSelectEquipment(equipment);
                }}
                type="button"
              >
                {equipment.display_equipment_id}
              </button>
              {summary && (summary.pendingCount > 0 || summary.failedCount > 0) ? (
                <div aria-label="PDF review result" className="space-y-1" role="group">
                  <div className="text-xs font-medium text-muted-foreground">PDF review result</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge tone={summary.pendingCount ? "warning" : "muted"}>
                      {`${formatNumber(summary.pendingCount)} pending`}
                    </StatusBadge>
                    <StatusBadge tone={summary.failedCount ? "danger" : "muted"}>
                      {`${formatNumber(summary.failedCount)} failed`}
                    </StatusBadge>
                  </div>
                </div>
              ) : null}
              {nextReport ? (
                <Button className="h-8 max-w-full px-2 text-xs" variant="outline" type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    event.currentTarget.focus({ preventScroll: true });
                    onSelectEquipment(equipment, nextReport);
                  }}>
                  Review next PDF
                </Button>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "pdm_name",
        header: "PDM Name",
        cell: ({ row }) => <span>{row.original.pdm_name ?? "--"}</span>,
      },
      {
        id: "netaReportCount",
        header: "NETA Test Reports",
        accessorFn: getEquipmentTestReportCount,
        cell: ({ row }) => {
          const reportNames = getNetaReportNames(row.original.neta_test_report);
          const reportCount = getEquipmentTestReportCount(row.original);
          const expandedMode = expandedReportModes.get(row.original.row_id);

          if (reportCount === 0) {
            return <div><span>0 reports</span><NetaDuplicateSummary equipmentId={row.original.equipment_id} /></div>;
          }

          return (
            <div
              className={cn(
                "space-y-2",
                expandedMode ? "w-[520px] max-w-[520px]" : "max-w-[640px]",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  aria-expanded={expandedMode !== undefined}
                  className="h-8 px-2 text-xs"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleReports(row.original.row_id);
                  }}
                  type="button"
                  variant="outline"
                >
                  {formatNumber(reportCount)} reports
                </Button>
                {expandedMode && hasGcNetaReportLinks(reportNames, netaReportManifest, row.original.equipment_id) ? (
                  <Button
                    aria-pressed={expandedMode === "gc"}
                    className="h-8 gap-1.5 border-blue-200 bg-blue-50 px-2 text-xs text-blue-900"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleReportNames(row.original.row_id);
                    }}
                    type="button"
                    variant="outline"
                  >
                    <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {expandedMode === "gc" ? "Show original report names" : "Show GC report names"}
                  </Button>
                ) : null}
              </div>
              <NetaDuplicateSummary equipmentId={row.original.equipment_id} />
              {expandedMode ? (
                <>
                  {reportNames.length ? <NetaReportChips equipmentId={row.original.equipment_id} compactNameMode={expandedMode} reports={reportNames} /> : null}
                  <EquipmentCableAtpEvidence equipment={row.original} />
                </>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <span>{row.original.status ?? "--"}</span>,
      },
      {
        id: "connectedCables",
        header: "Connected cables",
        accessorFn: (row) => cableIndex ? getConnectedCables(row, cableIndex).length : -1,
        cell: ({ row }) => <ConnectedCablesCell key={row.original.row_id} equipment={row.original} cableIndex={cableIndex} />,
      },
      {
        id: "energizationReady",
        header: "Energization ready",
        accessorFn: (row) => equipmentEnergizationReadiness(row, cableIndex).status,
        cell: ({ row }) => <EnergizationReadyBadge equipment={row.original} cableIndex={cableIndex} />,
      },
      {
        id: "neta",
        header: "NETA Completion",
        cell: ({ row }) => <EquipmentNetaBadge equipment={row.original} />,
      },
      {
        id: "cxalloyUpload",
        header: "CxAlloy Upload Verification",
        accessorFn: (row) => row.cxalloy_upload_status ?? "not_applicable",
        cell: ({ row }) => <CxalloyUploadBadge equipment={row.original} />,
      },
      {
        id: "openCases",
        header: "Open Cases",
        accessorFn: (row) => getOpenCaseCount(row),
        cell: ({ row }) => <span>{formatNumber(getOpenCaseCount(row.original))}</span>,
      },
      {
        id: "missingImages",
        header: "Cases Missing Image",
        accessorFn: (row) => getCasesMissingIssueImageCount(row),
        cell: ({ row }) => (
          <span className="text-red-700">
            {formatNumber(getCasesMissingIssueImageCount(row.original))}
          </span>
        ),
      },
      {
        id: "attention",
        header: "Attention",
        cell: ({ row }) => <EquipmentAttentionBadges equipment={row.original} />,
        enableSorting: false,
      },
    ],
    [expandedReportModes, onSelectEquipment, netaReportManifest, cableIndex, reviewSummaries],
  );

  const table = useReactTable({
    columns,
    data: rows,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    state: { sorting },
  });
  const tableRows = table.getRowModel().rows;
  const sortedRows = useMemo(() => prioritizeEquipment ? [...tableRows].sort((a, b) =>
    equipmentSearchPriority(a.original.equipment_type) - equipmentSearchPriority(b.original.equipment_type) ||
    a.original.display_equipment_id.trim().length - b.original.display_equipment_id.trim().length,
  ) : tableRows, [tableRows, prioritizeEquipment]);
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const pageStart = pageIndex * PAGE_SIZE;
  const pageEnd = Math.min(pageStart + PAGE_SIZE, sortedRows.length);
  const visibleRows = sortedRows.slice(pageStart, pageEnd);

  useEffect(() => {
    setPageIndex(0);
  }, [rows, sorting]);

  return (
    <Card className="equipment-lookup">
      <CardHeader className="gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <CardTitle>Equipment Lookup Table</CardTitle>
          <CardDescription>
            Open equipment details or go directly to the next PDF awaiting review.
          </CardDescription>
        </div>
        <StatusBadge tone="muted">
          {rows.length > PAGE_SIZE
            ? `${formatNumber(pageStart + 1)}-${formatNumber(pageEnd)} of ${formatNumber(rows.length)}`
            : `${formatNumber(rows.length)} shown`}
        </StatusBadge>
      </CardHeader>
      <CardContent className="equipment-lookup-content">
        {rows.length === 0 ? (
          <EmptyState
            title="No equipment matches the current filters"
            description="Clear filters or search for a different equipment ID."
          />
        ) : (
          <div>
            <div aria-label="Equipment results" className="equipment-table-scroll" onFocus={revealTableFocus} role="region" tabIndex={0}>
            <table className="w-full min-w-[1420px] text-left text-sm">
              <caption className="sr-only">Equipment, PDM associations, test reports and open cases. Select an equipment ID to open its details.</caption>
              <thead className="border-b text-xs text-muted-foreground">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <th
                        aria-sort={header.column.getCanSort()
                          ? header.column.getIsSorted() === "asc" ? "ascending"
                            : header.column.getIsSorted() === "desc" ? "descending" : "none"
                          : undefined}
                        className="px-3 py-2 font-medium"
                        scope="col"
                        key={header.id}
                      >
                        {header.isPlaceholder ? null : (
                          <SortableHeader column={header.column}>
                            {String(
                              flexRender(header.column.columnDef.header, header.getContext()),
                            )}
                          </SortableHeader>
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const original = row.original;
                  const isSelected = selectedRowId === original.row_id;
                  const hasAttention =
                    getOpenCaseCount(original) > 0 ||
                    getCasesMissingIssueImageCount(original) > 0 ||
                    hasMissingNetaReport(original);

                  return (
                    <tr
                      className={cn(
                        "cursor-pointer border-b align-top transition-colors last:border-0 hover:bg-muted/50",
                        isSelected ? "bg-primary/5" : "",
                      )}
                      data-selected={isSelected}
                      key={row.id}
                      onClick={(event) => {
                        event.currentTarget.querySelector<HTMLButtonElement>(".equipment-id-button")?.focus({ preventScroll: true });
                        onSelectEquipment(original);
                      }}
                    >
                      {row.getVisibleCells().map((cell, cellIndex) => (
                        <td
                          className={cn(
                            "px-3 py-3",
                            hasAttention && cellIndex === 0
                              ? "shadow-[inset_4px_0_0_#fcd34d]"
                              : "",
                          )}
                          key={cell.id}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            {rows.length > PAGE_SIZE ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
                <div className="text-muted-foreground">
                  Showing {formatNumber(pageStart + 1)}-{formatNumber(pageEnd)} of{" "}
                  {formatNumber(rows.length)} matching equipment rows
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    disabled={pageIndex === 0}
                    onClick={() => setPageIndex((current) => Math.max(0, current - 1))}
                    type="button"
                    variant="outline"
                  >
                    Previous
                  </Button>
                  <span className="min-w-[92px] text-center text-muted-foreground">
                    Page {formatNumber(pageIndex + 1)} / {formatNumber(pageCount)}
                  </span>
                  <Button
                    disabled={pageIndex >= pageCount - 1}
                    onClick={() => setPageIndex((current) => Math.min(pageCount - 1, current + 1))}
                    type="button"
                    variant="outline"
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
