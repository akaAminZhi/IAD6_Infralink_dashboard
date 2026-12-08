import type { NetaReportManifest, NetaWrongDeviceReport } from "../types/data";

const key = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/** Reports that name another device and hold this equipment's formal NETA report set. */
export function getWrongDeviceReports(
  manifest: NetaReportManifest | null,
  equipmentId?: string | null,
): NetaWrongDeviceReport[] {
  if (!equipmentId) return [];
  return manifest?.wrong_device_reports?.find((entry) => key(entry.device_name) === key(equipmentId))?.reports ?? [];
}
