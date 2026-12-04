import { formatNumber } from "../../utils/formatters";
import type { CxalloyReportFileStatus } from "../../types/data";
import type { FlattenedEquipmentRow } from "../../utils/equipmentUtils";
import { StatusBadge } from "../common/StatusBadge";

type FileStatus = CxalloyReportFileStatus["upload_status"];

const uploadStatuses = {
  uploaded: { label: "Uploaded", tone: "success" },
  pending: { label: "Pending upload", tone: "warning" },
  review_required: { label: "Upload not verified", tone: "warning" },
  missing_pdf: { label: "Missing local PDF", tone: "danger" },
} as const satisfies Record<FileStatus, { label: string; tone: "success" | "warning" | "danger" }>;

export function CxalloyFileStatusBadge({ status }: { status: FileStatus }) {
  const { label, tone } = uploadStatuses[status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

export function CxalloyUploadBadge({ equipment }: { equipment: FlattenedEquipmentRow }) {
  const reports = equipment.cxalloy_reports;
  if (reports != null) {
    if (reports.length === 0) {
      return <span className="text-muted-foreground">No report files</span>;
    }

    return (
      <div className="space-y-2">
        {(Object.keys(uploadStatuses) as FileStatus[]).map((status) => {
          const matching = reports.filter((report) => report.upload_status === status);
          if (matching.length === 0) return null;
          const equipmentCount = matching.filter((report) => report.report_kind === "equipment").length;
          const cableCount = matching.length - equipmentCount;
          return (
            <div className="space-y-0.5" key={status}>
              <CxalloyFileStatusBadge status={status} />
              <div className="text-xs text-muted-foreground">
                {formatNumber(equipmentCount)} equipment, {formatNumber(cableCount)} cable
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Legacy manifests have no per-file evidence for a pending count.
  if (equipment.cxalloy_upload_status) {
    return <CxalloyFileStatusBadge status={equipment.cxalloy_upload_status} />;
  }

  return <span className="text-muted-foreground">--</span>;
}
