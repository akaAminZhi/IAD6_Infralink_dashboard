import { describe, expect, it } from "vitest";
import { makeLayoutCable, makeLayoutManifest } from "../test/fixtures";
import { buildConnectedCableIndex, equipmentEnergizationReadiness, getConnectedCableScope } from "./connectedCables";
import { flattenEquipmentFromPdms } from "./equipmentUtils";

const equipment = flattenEquipmentFromPdms([], [{ equipment_id: "IAD06-EQ-1", neta_complete: true }], [])[0];

describe("connected cable energization readiness", () => {
  it.each(["UPS6-01A", " iad6-ups6-02f-1 ", "AHU6-01R-1", "IAD06-AHU6-01A"])(
    "counts %s connections unless the published Tracker cable scope excludes them", (endpoint) => {
      const cables = [
        makeLayoutCable({ source_equipment_key: endpoint, target_equipment_key: "EQ-1", eps_daily_test_status: "failed" }),
        makeLayoutCable({ cable_id: "reverse", source_equipment_key: "EQ-1", target_equipment_key: endpoint }),
      ];
      const layout = makeLayoutManifest(cables);
      const counted = buildConnectedCableIndex(layout, null);
      expect(getConnectedCableScope(equipment, counted)).toMatchObject({ cables, excludedCount: 0, counts: { total: 2, failed: 1 } });
      expect(equipmentEnergizationReadiness(equipment, counted).status).toBe("not_ready");

      const key = endpoint.trim().toLowerCase().replace(/^iad0?6-/, "");
      const excluded = buildConnectedCableIndex(layout, null, { equipment_reports_excluded: [key], cable_reports_excluded: [key] });
      expect(getConnectedCableScope(equipment, excluded)).toMatchObject({ cables: [], excludedCount: 2, counts: { total: 0 } });
      expect(equipmentEnergizationReadiness(equipment, excluded).status).toBe("ready");
    });

  it.each([" iad6-cupp6-04f-3 ", "TX-CUPP6-01A-1", "CUPP6", "TX-CUPP6-01R-1"])("includes %s at either endpoint in counts and readiness", (endpoint) => {
    const withoutReport = makeLayoutCable({ source_equipment_key: endpoint, target_equipment_key: "EQ-1", eps_daily_test_status: "failed" });
    const withReport = makeLayoutCable({ cable_id: "reverse", target_equipment_key: endpoint, feeder_cable_atp_names: ["ATP.pdf"] });
    const cables = [withoutReport, withReport];
    const index = buildConnectedCableIndex(makeLayoutManifest(cables), null);
    expect(getConnectedCableScope(equipment, index)).toEqual({
      cables, excludedCount: 0,
      counts: { total: 2, tested: 1, failed: 1, unconfirmed: 0, withReport: 1, ready: 1 },
    });
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe("not_ready");
  });

  it("applies only the published cable scope to either endpoint, not the equipment-report scope", () => {
    const cables = [
      makeLayoutCable({ source_equipment_key: " iad6-cupp6-04f-3 ", target_equipment_key: "EQ-1" }),
      makeLayoutCable({ cable_id: "reverse", target_equipment_key: "TX-CUPP6-01A-1" }),
    ];
    const layout = makeLayoutManifest(cables);
    const uploadScope = { equipment_reports_excluded: ["cupp6-04f-3", "tx-cupp6-01a-1"], cable_reports_excluded: [] };
    const included = buildConnectedCableIndex(layout, null, uploadScope);
    expect(getConnectedCableScope(equipment, included)).toMatchObject({ cables, excludedCount: 0 });
    expect(equipmentEnergizationReadiness(equipment, included).status).toBe("not_ready");

    const excluded = buildConnectedCableIndex(layout, null, {
      ...uploadScope, cable_reports_excluded: uploadScope.equipment_reports_excluded,
    });
    expect(getConnectedCableScope(equipment, excluded)).toMatchObject({ cables: [], excludedCount: 2, counts: { total: 0 } });
    expect(equipmentEnergizationReadiness(equipment, excluded).status).toBe("ready");
  });

  it.each(["UPP6-01A", "TX-UPP6-01A"])("requires tests and reports on connections to %s", (endpoint) => {
    const cable = makeLayoutCable({ source_equipment_key: endpoint, target_equipment_key: "EQ-1", eps_daily_test_status: "failed" });
    const index = buildConnectedCableIndex(makeLayoutManifest([cable]), null);
    expect(getConnectedCableScope(equipment, index)).toMatchObject({
      cables: [cable], excludedCount: 0, counts: { total: 1, failed: 1, withReport: 0 },
    });
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe("not_ready");
  });

  it("keeps R-zone connections and unresolved endpoints in scope", () => {
    const cables = [makeLayoutCable({ target_equipment_key: "CUPP6-01R-3" }),
      makeLayoutCable({ cable_id: "unresolved", target_equipment_key: null })];
    const index = buildConnectedCableIndex(makeLayoutManifest(cables), null)!;
    expect(getConnectedCableScope(equipment, index).cables).toEqual(cables);
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe("not_ready");
  });

  it("satisfies cable requirements when all known connections are explicitly excluded, while still requiring equipment NETA", () => {
    const index = buildConnectedCableIndex(makeLayoutManifest([makeLayoutCable({ target_equipment_key: "AHU6-01A-3" })]), null,
      { equipment_reports_excluded: [], cable_reports_excluded: ["ahu6-01a-3"] });
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe("ready");
    expect(equipmentEnergizationReadiness({ ...equipment, neta_complete: false }, index).status).toBe("not_ready");
  });
  it("matches complete endpoint IDs regardless of placement, case and project prefix, without substring matches", () => {
    const cable = makeLayoutCable({ source_equipment_key: " iad06-eq-1 ", target_equipment_key: null });
    const index = buildConnectedCableIndex(makeLayoutManifest([cable, makeLayoutCable({ cable_id: "unrelated", source_equipment_key: "EQ-10" })]), null);
    expect(getConnectedCableScope(equipment, index).cables).toEqual([cable]);
  });

  it.each([
    { evidence: { eps_daily_test_status: "tested" as const }, ready: false },
    { evidence: { system_element_status: "L3: Pre Func Testing & Startup" }, ready: false },
    { evidence: { neta_complete: true }, ready: false },
    { evidence: { neta_test_report: "Report.pdf" }, ready: false },
    { evidence: { eps_daily_test_status: "failed" as const, neta_test_report: "Report.pdf" }, ready: false },
    { evidence: { mv_daily_test_status: "partially_tested", neta_test_report: "Report.pdf" }, ready: false },
    { evidence: { eps_daily_test_status: "tested" as const, neta_test_report: "N/A; none; null" }, ready: false },
    { evidence: { eps_daily_test_status: "tested" as const, neta_test_report: "Report.pdf" }, ready: true },
    { evidence: { mv_daily_test_status: "retested_and_passed", neta_test_report: "Report.pdf" }, ready: true },
    { evidence: { feeder_cable_atp_names: ["ATP.pdf"] }, ready: true },
  ])("requires both passing test evidence and a report: $evidence", ({ evidence, ready }) => {
    const index = buildConnectedCableIndex(makeLayoutManifest([makeLayoutCable(evidence)]), null);
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe(ready ? "ready" : "not_ready");
    expect(equipmentEnergizationReadiness({ ...equipment, neta_complete: false }, index).status).toBe("not_ready");
    expect(equipmentEnergizationReadiness({ ...equipment, neta_complete: "true" }, index).status).toBe("not_ready");
  });

  it("requires every cable, including one-ended unresolved connections, with separate test/report counts", () => {
    const cables = [makeLayoutCable({ feeder_cable_atp_names: ["ATP.pdf"] }),
      makeLayoutCable({ cable_id: "FDR-unresolved", target_equipment_key: null, eps_daily_test_status: "tested" })];
    const index = buildConnectedCableIndex(makeLayoutManifest(cables), null);
    expect(getConnectedCableScope(equipment, index).counts).toMatchObject({ tested: 2, withReport: 1, ready: 1 });
    expect(equipmentEnergizationReadiness(equipment, index).status).toBe("not_ready");
  });

  it("counts an exact cable PDF filed under endpoint equipment, without accepting other cable suffixes", () => {
    const cable = makeLayoutCable({ eps_daily_test_status: "tested" });
    const layout = makeLayoutManifest([cable]);
    const report = { report_name: `${cable.cable_id}-A.pdf`, url: "/report.pdf" };
    expect(equipmentEnergizationReadiness(equipment, buildConnectedCableIndex(layout, { records: [report] })).status).toBe("not_ready");
    expect(equipmentEnergizationReadiness(equipment, buildConnectedCableIndex(layout, { records: [{ ...report, report_name: `${cable.cable_id}.pdf` }] })).status).toBe("ready");
  });

  it("does not turn absent cable data or missing associations into readiness", () => {
    expect(equipmentEnergizationReadiness(equipment, null).status).toBe("unknown");
    expect(equipmentEnergizationReadiness(equipment, buildConnectedCableIndex(makeLayoutManifest([]), null)).status).toBe("unknown");
    expect(buildConnectedCableIndex({ ...makeLayoutManifest([]), cables: undefined }, null)).toBeNull();
  });

  it("keeps cable/termination and tracking exclusions out of equipment readiness", () => {
    for (const reference of [{ equipment_type: "Feeder Cable - LV" }, { equipment_type: "Termination" }, { equipment_id: "IAD06-UPS6-01" }]) {
      expect(equipmentEnergizationReadiness({ ...equipment, ...reference }, null).status).toBe("not_applicable");
    }
  });
});
