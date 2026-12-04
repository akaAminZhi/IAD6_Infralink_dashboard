import { useNetaReportManifest } from "../../contexts/NetaReportManifestContext";
import type { CxalloyReportFileStatus } from "../../types/data";
import type { FlattenedEquipmentRow } from "../../utils/equipmentUtils";
import { formatDateTime, formatNumber } from "../../utils/formatters";
import { NetaReportChips } from "../common/NetaReportChips";
import { CxalloyFileStatusBadge } from "./CxalloyUploadBadge";

type FileStatus = CxalloyReportFileStatus["upload_status"];

function equipmentStatus(reports: CxalloyReportFileStatus[]): FileStatus {
  if (reports.some((report) => report.upload_status === "missing_pdf")) return "missing_pdf";
  if (reports.some((report) => report.upload_status === "review_required")) return "review_required";
  return reports.every((report) => report.upload_status === "uploaded") ? "uploaded" : "pending";
}

function ReportList({ reports, equipmentId }: { reports: CxalloyReportFileStatus[]; equipmentId: string | null }) {
  return (
    <ul className="divide-y rounded-md border bg-background">
      {reports.map((report) => (
        <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2" key={report.report_name}>
          <div className="min-w-0 flex-1 break-all text-xs">
            {report.upload_status === "missing_pdf" || !equipmentId?.trim() ? report.report_name : (
              <NetaReportChips reports={[report.report_name]} equipmentId={equipmentId}
                compactNameMode="gc" showLinkedFileNames listAppearance showDuplicateBadge={false} />
            )}
          </div>
          <span className="shrink-0"><CxalloyFileStatusBadge status={report.upload_status} /></span>
        </li>
      ))}
    </ul>
  );
}

export function CxalloyReportUploadPanel({ equipment, evidenceAt }: {
  equipment: FlattenedEquipmentRow;
  evidenceAt?: string | null;
}) {
  const reports = equipment.cxalloy_reports;
  const equipmentReports = reports?.filter((report) => report.report_kind === "equipment") ?? [];
  const cableReports = reports?.filter((report) => report.report_kind === "cable") ?? [];
  const status = equipmentStatus(equipmentReports);
  const manifest = useNetaReportManifest();
  const equipmentKey = equipment.equipment_id?.trim().toLowerCase() ?? "";
  const pendingRenames = (manifest?.records ?? []).filter((record) => record.source_key === "gc"
    && record.pending_cxalloy_rename && record.equipment_id?.trim().toLowerCase() === equipmentKey);
  const lastAttemptSucceeded = ["uploaded", "skipped_existing_on_site", "skipped_manifest_uploaded"]
    .includes(equipment.cxalloy_last_attempt_status?.trim().toLowerCase() ?? "");

  return (
    <section aria-label="CxAlloy Upload Verification" className="space-y-3 border-t pt-4">
      <div>
        <h3 className="text-sm font-semibold">CxAlloy Upload Verification</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload status for downloaded reports. Equipment and cable reports are tracked separately.
        </p>
        {evidenceAt ? <p className="mt-1 text-xs text-muted-foreground">
          Evidence snapshot <time dateTime={evidenceAt}>{formatDateTime(evidenceAt)}</time>
        </p> : null}
      </div>
      {pendingRenames.length > 0 ? (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          {pendingRenames.length} renamed GC report(s) pending on CxAlloy. The next Upload CxAlloy Reports run
          deletes the old attachment and uploads the renamed PDF.
        </p>
      ) : null}
      {reports == null ? (
        <p className="text-sm text-muted-foreground">Refresh report status data to show equipment and cable uploads separately.</p>
      ) : (
        <>
          <section aria-label="Equipment Reports" className="space-y-3 rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h4 className="text-sm font-medium">Equipment Reports</h4>
                <span className="text-xs text-muted-foreground">{formatNumber(equipmentReports.length)} {equipmentReports.length === 1 ? "file" : "files"}</span>
              </div>
              {equipmentReports.length > 0 ? <CxalloyFileStatusBadge status={status} /> : null}
            </div>
            {equipmentReports.length > 0 ? (
              <details key={`${equipment.row_id}-${status}`} open={status !== "uploaded"}>
                <summary className="cursor-pointer text-xs text-muted-foreground">Equipment report files</summary>
                <div className="mt-2"><ReportList reports={equipmentReports} equipmentId={equipment.equipment_id} /></div>
              </details>
            ) : <p className="text-xs text-muted-foreground">No downloaded equipment reports.</p>}
          </section>
          <section aria-label="Cable Reports" className="space-y-3 rounded-md border bg-muted/20 p-3">
            <div className="flex items-baseline gap-2">
              <h4 className="text-sm font-medium">Cable Reports</h4>
              <span className="text-xs text-muted-foreground">{formatNumber(cableReports.length)} {cableReports.length === 1 ? "file" : "files"}</span>
            </div>
            <p className="text-xs text-muted-foreground">Only downloaded cable reports are listed; this does not indicate that all cable reports are available.</p>
            {cableReports.length > 0 ? <ReportList reports={cableReports} equipmentId={equipment.equipment_id} /> : (
              <p className="text-xs text-muted-foreground">No downloaded cable reports.</p>
            )}
          </section>
        </>
      )}
      {reports?.some((report) => report.upload_status === "review_required") ? (
        <p className="text-xs text-amber-800">Upload not verified. The upload records do not verify the current PDF.</p>
      ) : null}
      {equipment.cxalloy_last_attempt_error && !lastAttemptSucceeded ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <span className="font-medium">Last upload attempt: </span>{equipment.cxalloy_last_attempt_error}
        </div>
      ) : null}
    </section>
  );
}
