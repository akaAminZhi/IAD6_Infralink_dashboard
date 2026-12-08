import type { CxalloyUploadScope, LayoutCableRecord, LayoutPlanManifest, NetaReportManifest } from "../types/data";
import { hasInfralinkCableTestReport, layoutCableTestState, parseCableAttachmentNames } from "./cableTestUtils";
import { indexCxalloyUploadScope } from "./cxalloyUploadScope";
import { requiresEquipmentTestTracking } from "./equipmentTrackingUtils";
import { isCableEquipment, type FlattenedEquipmentRow } from "./equipmentUtils";

export function connectedEquipmentKey(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase().replace(/^IAD0?6-/, "");
}

const EMPTY_CABLE_COUNTS = { total: 0, tested: 0, failed: 0, unconfirmed: 0, withReport: 0, ready: 0 };
const EMPTY_CABLE_SCOPE = { cables: [], excludedCount: 0, counts: EMPTY_CABLE_COUNTS };

interface ConnectedCableScope {
  cables: readonly LayoutCableRecord[];
  excludedCount: number;
  counts: Readonly<typeof EMPTY_CABLE_COUNTS>;
}

export interface ConnectedCableIndex {
  byEquipment: ReadonlyMap<string, ConnectedCableScope>;
  reportCableIds: ReadonlySet<string>;
}

function isExcludedCableEndpoint(key: string): boolean {
  const match = /^(AHU6|UPS6)(?:-(.*))?$/.exec(key);
  if (!match) return false;
  if (match[1] === "AHU6") return true;
  const zone = (match[2] ?? "").replace(/^-+/, "").split("-", 1)[0];
  return !/^\d*R$/.test(zone);
}

/** Apply Equipment cable scope once to Layout connections, including unresolved and unplaced endpoints. */
export function buildConnectedCableIndex(
  layout: LayoutPlanManifest | null | undefined, reports: NetaReportManifest | null,
  uploadScope?: CxalloyUploadScope,
): ConnectedCableIndex | null {
  if (!Array.isArray(layout?.cables)) return null;
  const isUploadExcluded = indexCxalloyUploadScope(uploadScope);
  const connections = new Map<string, { cables: LayoutCableRecord[]; excludedCount: number }>();
  for (const cable of layout.cables) {
    const endpoints = [cable.source_equipment_key, cable.target_equipment_key].map(connectedEquipmentKey);
    const excluded = endpoints.some((key) => isExcludedCableEndpoint(key) || isUploadExcluded(key, "cable"));
    for (const key of new Set(endpoints.filter(Boolean))) {
      const scope = connections.get(key) ?? { cables: [], excludedCount: 0 };
      if (excluded) scope.excludedCount += 1;
      else scope.cables.push(cable);
      connections.set(key, scope);
    }
  }
  const reportCableIds = new Set<string>();
  for (const report of reports?.records ?? []) {
    if (!report.url) continue;
    for (const name of [report.report_name, report.source_report_name]) {
      if (name) reportCableIds.add(name.trim().replace(/\.pdf$/i, "").toUpperCase());
    }
  }
  const byEquipment = new Map<string, ConnectedCableScope>();
  const index = { byEquipment, reportCableIds };
  for (const [key, scope] of connections) {
    byEquipment.set(key, { ...scope, counts: countConnectedCables(scope.cables, index) });
  }
  return index;
}

export function getConnectedCableScope(equipment: FlattenedEquipmentRow, index: ConnectedCableIndex | null): ConnectedCableScope {
  const key = connectedEquipmentKey(equipment.equipment_id ?? equipment.display_equipment_id);
  return index?.byEquipment.get(key) ?? EMPTY_CABLE_SCOPE;
}

export function cableHasReport(cable: LayoutCableRecord, index: ConnectedCableIndex): boolean {
  return hasInfralinkCableTestReport(cable) || parseCableAttachmentNames(cable.neta_test_report).length > 0 ||
    index.reportCableIds.has(cable.cable_id.trim().toUpperCase());
}

function countConnectedCables(cables: LayoutCableRecord[], index: ConnectedCableIndex) {
  const counts = { ...EMPTY_CABLE_COUNTS, total: cables.length };
  for (const cable of cables) {
    const state = layoutCableTestState(cable);
    const tested = state === "updated" || state === "pending";
    const report = cableHasReport(cable, index);
    if (tested) counts.tested += 1;
    else if (state === "failed") counts.failed += 1;
    else counts.unconfirmed += 1;
    if (report) counts.withReport += 1;
    if (tested && report) counts.ready += 1;
  }
  return counts;
}

export type EnergizationReadiness = "ready" | "not_ready" | "unknown" | "not_applicable";

export function equipmentEnergizationReadiness(equipment: FlattenedEquipmentRow, index: ConnectedCableIndex | null): {
  status: EnergizationReadiness; reason: string;
} {
  if (!requiresEquipmentTestTracking(equipment) || isCableEquipment(equipment) || /cable|termination/i.test(equipment.equipment_type ?? "")) {
    return { status: "not_applicable", reason: "Energization readiness applies to tracked equipment." };
  }
  if (equipment.neta_complete !== true) return { status: "not_ready", reason: "Equipment NETA completion is not confirmed." };
  if (!index) return { status: "unknown", reason: "Connected cable data is unavailable." };
  const { counts, excludedCount } = getConnectedCableScope(equipment, index);
  if (!counts.total && !excludedCount) return { status: "unknown", reason: "No connected cables found; cable scope is not confirmed." };
  if (!counts.total) return { status: "ready", reason: "NETA complete; all connected cables are excluded by the cable scope rules." };
  return counts.ready === counts.total
    ? { status: "ready", reason: `NETA complete; all ${counts.total} connected cables tested with reports.` }
    : { status: "not_ready", reason: `${counts.ready}/${counts.total} connected cables tested with reports; ${counts.failed} failed, ${counts.unconfirmed} unconfirmed, ${counts.total - counts.withReport} missing reports.` };
}
