import { useEffect, useMemo, useState } from "react";

import { useOperationsIdentity } from "../components/dataOperations/OperationsAuth";
import type { LayoutEnergizationRecord, LayoutManualCableEnergization, LayoutManualEnergization } from "../types/data";
import { AutomationApiError, getLayoutEnergizations, saveLayoutCableEnergization, saveLayoutEnergization } from "../utils/automationApi";

type EnergizationRecords = {
  equipment: ReadonlyMap<string, LayoutManualEnergization>;
  cable: ReadonlyMap<string, LayoutManualCableEnergization>;
};

function mergeRecords(
  previous: EnergizationRecords | null, incoming: LayoutEnergizationRecord[],
): EnergizationRecords {
  const equipment = new Map(previous?.equipment);
  const cable = new Map(previous?.cable);
  function merge<T extends LayoutEnergizationRecord>(records: Map<string, T>, id: string, record: T) {
    if (record.revision >= (records.get(id)?.revision ?? 0)) records.set(id, record);
  }
  for (const record of incoming) {
    if ("cable_id" in record) merge(cable, record.cable_id, record);
    else merge(equipment, record.equipment_id, record);
  }
  return { equipment, cable };
}

export function useLayoutEnergizations(
  publishedEquipment: LayoutManualEnergization[] | undefined,
  publishedCables: LayoutManualCableEnergization[] | undefined,
  refreshKey: number,
) {
  const local = useOperationsIdentity() === "local_operator";
  const [live, setLive] = useState<EnergizationRecords | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ kind: keyof EnergizationRecords; id: string; message: string } | null>(null);
  const records = useMemo(() => (local && live) || mergeRecords(null, [
    ...(publishedEquipment ?? []), ...(publishedCables ?? []),
  ]), [local, live, publishedEquipment, publishedCables]);
  const canEdit = local && live !== null && !loadError && !reloading;

  function retry() {
    setReloading(true);
    setAttempt((value) => value + 1);
  }

  useEffect(() => {
    if (!local) return;
    let active = true;
    void getLayoutEnergizations().then(({ records }) => {
      if (!active) return;
      setLive((previous) => mergeRecords(previous, records));
      setLoadError(false);
      setReloading(false);
    }, () => {
      if (active) {
        setLoadError(true);
        setReloading(false);
      }
    });
    return () => { active = false; };
  }, [local, refreshKey, attempt]);

  async function save(id: string, energized: boolean, kind: keyof EnergizationRecords = "equipment") {
    if (!canEdit || !live || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const write = kind === "cable" ? saveLayoutCableEnergization : saveLayoutEnergization;
      const record = await write(id, energized, live[kind].get(id)?.revision ?? 0);
      setLive((previous) => mergeRecords(previous, [record]));
    } catch (error) {
      setSaveError({ kind, id, message: error instanceof Error ? error.message : "Unable to save energization." });
      if (error instanceof AutomationApiError && error.status === 409) retry();
    } finally {
      setSaving(false);
    }
  }

  return { records: records.equipment, cableRecords: records.cable, local, canEdit, loadError, saving, saveError, retry, save };
}
