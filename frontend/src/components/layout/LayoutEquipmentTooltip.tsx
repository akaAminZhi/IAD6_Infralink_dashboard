import { forwardRef, useImperativeHandle, useRef, useState } from "react";

import type { LayoutEquipmentRecord } from "../../types/data";
import { LAYOUT_STATUS_COLORS, LAYOUT_STATUS_LABELS, type LayoutStatus } from "../../utils/layoutPlanUtils";

interface EquipmentInspection {
  record: LayoutEquipmentRecord;
  left: number;
  top: number;
  setInspected: (value: boolean) => void;
}

export interface LayoutEquipmentTooltipHandle {
  show: (next: EquipmentInspection) => void;
  clear: (annotationId?: string) => void;
}

export const LayoutEquipmentTooltip = forwardRef<LayoutEquipmentTooltipHandle, {
  floorLabel: (record: LayoutEquipmentRecord) => string;
  statusOf: (record: LayoutEquipmentRecord) => LayoutStatus;
}>(function LayoutEquipmentTooltip({ floorLabel, statusOf }, ref) {
  const current = useRef<EquipmentInspection | null>(null);
  const [inspection, setInspection] = useState<EquipmentInspection | null>(null);

  // Inspection updates only the tooltip and the two device models involved.
  useImperativeHandle(ref, () => ({
    show(next) {
      const previous = current.current;
      current.current = next;
      if (previous?.setInspected !== next.setInspected) previous?.setInspected(false);
      next.setInspected(true);
      setInspection(next);
    },
    clear(annotationId) {
      const previous = current.current;
      if (!previous || (annotationId !== undefined && annotationId !== previous.record.annotation_id)) return;
      current.current = null;
      previous.setInspected(false);
      setInspection(null);
    },
  }), []);

  if (!inspection) return null;
  const { record, left, top } = inspection;
  const status = statusOf(record);
  return <div id="layout-equipment-tooltip" role="tooltip"
    className="pointer-events-none absolute z-10 w-72 max-w-[calc(100%-24px)] rounded-lg border bg-card p-3 text-card-foreground shadow-lg"
    style={{ left, top }}>
    <p className="break-all text-base font-semibold leading-snug">{record.matched_equipment_id ?? record.label}</p>
    <p className="mt-2 text-sm font-medium" style={{ color: LAYOUT_STATUS_COLORS[status].stroke }}>{LAYOUT_STATUS_LABELS[status]}</p>
    <p className="mt-1 text-xs text-muted-foreground">{floorLabel(record)} · Select for details</p>
  </div>;
});
