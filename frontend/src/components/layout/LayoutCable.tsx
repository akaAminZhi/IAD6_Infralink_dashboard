import { memo } from "react";
import { CircleAlert } from "lucide-react";
import type { LayoutCableRecord, PowerPlanPoint } from "../../types/data";
import { LAYOUT_CABLE_MISSING_REPORT_MESSAGE, LAYOUT_CABLE_TEST_STATES, layoutCableMissingReport, layoutCableTestState } from "../../utils/cableTestUtils";
import { ENERGIZED_LAYOUT_CABLE_LABEL, LAYOUT_STATUS_COLORS } from "../../utils/layoutPlanUtils";

export const LayoutCable = memo(function LayoutCable({ cable, energized, path, markerPoint, markerSize, route, zone, externalKind, hubEquipmentKey, selected, active, dimmed, selectionMode, onSelect }: {
  cable: LayoutCableRecord;
  energized: boolean;
  path: string;
  markerPoint: PowerPlanPoint;
  markerSize: number;
  route: "arc" | "long" | "underground";
  zone: "fixed" | "mixed" | "room";
  externalKind?: "cross-floor" | "shared-feed";
  hubEquipmentKey?: string;
  selected: boolean;
  active: boolean;
  dimmed: boolean;
  selectionMode: boolean;
  onSelect: (cableId: string) => void;
}) {
  const stateKey = layoutCableTestState(cable), state = LAYOUT_CABLE_TEST_STATES[stateKey];
  const missingReport = layoutCableMissingReport(cable);
  const description = [state.label, energized ? ENERGIZED_LAYOUT_CABLE_LABEL : null,
    missingReport ? LAYOUT_CABLE_MISSING_REPORT_MESSAGE : null].filter(Boolean).join(" · ");
  const lineWidth = active ? 5.3 : externalKind === "cross-floor" ? 1.8 : zone === "fixed" ? 3.3 : zone === "mixed" ? 2.8 : 2.5;
  const lineOpacity = active || zone === "fixed" ? 1 : zone === "mixed" ? 0.76 : route === "long" ? 0.62 : 0.78;
  return <g role="button" tabIndex={selectionMode ? -1 : 0} data-cable-id={cable.cable_id}
    aria-label={`${cable.cable_id}: ${description}`} aria-pressed={selected}
    opacity={dimmed ? 0.1 : active ? 1 : 0.85} className="cursor-pointer outline-none focus:drop-shadow-md"
    data-cable-route={route} data-cable-zone={zone} data-cable-kind={externalKind} data-cable-hub={hubEquipmentKey} pointerEvents={selectionMode ? "none" : undefined}
    onClick={() => onSelect(cable.cable_id)}
    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(cable.cable_id); } }}>
    <title>{`${cable.source_equipment_key} → ${cable.target_equipment_key}\n${cable.cable_id}\n${description}`}</title>
    {route === "underground" ? <path d={path} fill="none" stroke={active ? "#cbd5e1" : "#e2e8f0"} strokeWidth={active ? 10 : 7}
      vectorEffect="non-scaling-stroke" strokeLinejoin="miter" pointerEvents="none" /> : null}
    {active ? <path d={path} fill="none" stroke="white" strokeWidth={8.5}
      vectorEffect="non-scaling-stroke" pointerEvents="none" /> : null}
    <path d={path} fill="none" stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" />
    <path d={path} fill="none" stroke={energized ? LAYOUT_STATUS_COLORS.energized.stroke : state.color} strokeWidth={lineWidth}
      strokeDasharray={energized ? undefined : state.dash}
      opacity={lineOpacity} vectorEffect="non-scaling-stroke" strokeLinecap={route === "underground" ? "butt" : "round"} strokeLinejoin={route === "underground" ? "miter" : "round"}
      pointerEvents="none" data-cable-state={stateKey} />
    {missingReport ? <CircleAlert x={markerPoint.x - markerSize / 2} y={markerPoint.y - markerSize / 2}
      width={markerSize} height={markerSize} color="#92400e" fill="#fef3c7" strokeWidth={2.5}
      aria-hidden="true" data-cable-missing-report="true" /> : null}
  </g>;
});
