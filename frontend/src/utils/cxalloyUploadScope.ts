import type { CxalloyReportFileStatus, CxalloyUploadScope } from "../types/data";

export function indexCxalloyUploadScope(scope: CxalloyUploadScope | undefined) {
  const exclusions = {
    equipment: new Set(scope?.equipment_reports_excluded),
    cable: new Set(scope?.cable_reports_excluded),
  };
  return (equipmentId: string | null | undefined, kind: CxalloyReportFileStatus["report_kind"]) => {
    const key = (equipmentId ?? "").trim().replace(/\s+/g, " ").toLowerCase().replace(/^iad0?6-/, "");
    return exclusions[kind].has(key);
  };
}
