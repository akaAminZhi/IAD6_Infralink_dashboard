import { FileX2 } from "lucide-react";
import { useNetaReportManifest } from "../../contexts/NetaReportManifestContext";
import { getWrongDeviceReports } from "../../utils/netaWrongDevice";

/** Reports holding this equipment's formal NETA set until a corrected report is posted. */
export function NetaWrongDevicePanel({ equipmentId }: { equipmentId: string | null }) {
  const reports = getWrongDeviceReports(useNetaReportManifest(), equipmentId);
  if (!reports.length) return null;
  return <section className="space-y-2 rounded-md border border-red-200 bg-red-50/60 p-3" aria-label="NETA reports naming another device">
    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
      <FileX2 className="h-4 w-4 text-red-700" aria-hidden="true" /> Report names another device
    </h3>
    <p className="text-xs text-muted-foreground">
      Formal reports for this equipment are held. Ask for a corrected report in Infralink Updates;
      the next manual NETA refresh uses a passing correction.
    </p>
    <ul className="space-y-1 text-xs">
      {reports.map((report) => <li key={report.name} className="break-words">
        <span className="font-medium">{report.name}</span>: names <span className="font-medium">{report.identifier}</span>
        {report.required_slot && <>; needs a report for <span className="font-medium">{report.required_slot}</span></>}
      </li>)}
    </ul>
  </section>;
}
