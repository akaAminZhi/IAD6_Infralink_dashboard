import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearNetaReportReviewCache } from "../utils/automationApi";
import { clearPublishedNetaReviewCache } from "../utils/loadNetaReportReviews";

import { NetaReportManifestProvider } from "../contexts/NetaReportManifestContext";
import { InfralinkEquipmentLinksProvider } from "../contexts/InfralinkEquipmentLinksContext";
import { CxalloyEquipmentLinksProvider } from "../contexts/CxalloyEquipmentLinksContext";
import { makeDashboardData, makeLayoutCable, makeLayoutManifest } from "../test/fixtures";
import { duplicateManifest, makeDuplicate } from "../test/netaDuplicateFixtures";
import type { KprSummary } from "../types/data";
import type { NetaReportReviewsResponse } from "../types/automation";
import type { NetaPositionEquipment } from "../types/netaPositions";
import * as positionCheck from "../utils/loadNetaPositionCheck";
import { EquipmentPage } from "./EquipmentPage";

describe("EquipmentPage", () => {
  it("opens a named equipment dialog from the keyboard, focuses its title and handles cancel", async () => {
    const user = userEvent.setup();
    const equipmentId = "IAD06-EQ-1";
    const data = makeDashboardData({ equipment: [{ equipment_id: equipmentId }] });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);

    const trigger = screen.getByRole("button", { name: equipmentId });
    trigger.focus();
    await user.keyboard("{Enter}");

    const dialog = screen.getByRole("dialog", { name: equipmentId });
    expect(within(dialog).getByRole("heading", { name: equipmentId })).toHaveFocus();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("scrolls a focused report button out from behind the sticky equipment column", async () => {
    const user = userEvent.setup();
    const equipmentId = "IAD06-EQ-1";
    const data = makeDashboardData({
      equipment: [{ equipment_id: equipmentId, neta_test_report: "Equipment.pdf" }],
    });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);

    const results = screen.getByRole("region", { name: "Equipment results" });
    const row = within(results).getByRole("cell", { name: equipmentId }).closest("tr")!;
    const report = within(row).getByRole("button", { name: "1 reports" });
    const scrollBy = vi.fn();
    Object.defineProperties(results, {
      clientWidth: { value: 1000 },
      clientHeight: { value: 640 },
      scrollBy: { value: scrollBy },
    });
    vi.spyOn(row.cells[0], "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 250, 80));
    vi.spyOn(report, "getBoundingClientRect").mockReturnValue(new DOMRect(45, 75, 72, 32));
    const matches = report.matches.bind(report);
    vi.spyOn(report, "matches").mockImplementation((selector) => selector === ":focus-visible" || matches(selector));

    within(row).getByRole("button", { name: equipmentId }).focus();
    await user.tab();
    expect(report).toHaveFocus();
    expect(scrollBy).toHaveBeenCalledWith(-209, 0);
  });

  it("applies the baseline issue from a shared Equipment link when position data loads", async () => {
    const user = userEvent.setup();
    const equipment = ["EQ-MISSING", "EQ-FAIL", "EQ-PASS"].map((equipment_id) => ({ equipment_id }));
    const issueCounts: Record<string, number>[] = [{ missing: 1 }, { failed_only: 1 }, {}];
    const entries: NetaPositionEquipment[] = equipment.map(({ equipment_id }, index) => ({
      equipment_id, family: "EQ|-", equipment_type: null, neta_complete: true,
      baseline_basis: "confirmed", report_stage: "formal", report_count: 1,
      nonconforming: index < 2, complete_but_nonconforming: index < 2, issue_counts: issueCounts[index],
      positions: [], reports: [], extra_reports: [], needs_review_reports: [], exception_note: null,
    }));
    vi.spyOn(positionCheck, "loadNetaPositionCheck").mockResolvedValue({
      available: true, baseline_revision: 1, generated_at: "2026-11-20", summary: {}, families: [], equipment: entries,
    });
    render(<MemoryRouter initialEntries={["/equipment?baselineIssue=missing"]}>
      <EquipmentPage data={makeDashboardData({ equipment, pdms: [] })} />
    </MemoryRouter>);

    expect(await screen.findByRole("cell", { name: "EQ-MISSING" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "EQ-FAIL" })).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "EQ-PASS" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    expect(screen.getByRole("combobox", { name: "Report baseline" })).toHaveValue("missing");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("cell", { name: "EQ-PASS" })).toBeInTheDocument();
  });

  it("shows connected cable evidence in the table and details, previews ATP and filters energization readiness", async () => {
    const user = userEvent.setup();
    const cable = makeLayoutCable({ feeder_cable_atp_names: ["ATP.pdf"], feeder_cable_atp_files: [
      { file_name: "ATP.pdf", relative_path: "cable/ATP.pdf", url: "/feeder-cable-atp/cable/ATP.pdf" },
    ] });
    const data = makeDashboardData({ cxalloyReportStatus: {
      upload_scope: { equipment_reports_excluded: ["tx-cupp6-01a"], cable_reports_excluded: ["ups6-01a", "ahu6-01r"] },
    }, equipment: [
      { equipment_id: "IAD06-EQ-1", neta_complete: true, neta_test_report: "Equipment.pdf" },
      { equipment_id: "IAD06-EQ-2", neta_complete: false },
      { equipment_id: "IAD06-EQ-3", neta_complete: true },
    ], layoutPlanManifest: makeLayoutManifest([cable, makeLayoutCable({
      cable_id: "FDR-IAD06-EQ-1-IAD06-TX-CUPP6-01A", target_equipment_key: "TX-CUPP6-01A", eps_daily_test_status: "failed",
    }), makeLayoutCable({ cable_id: "FDR-EQ-1-UPS6-01A", target_equipment_key: "UPS6-01A", eps_daily_test_status: "failed" }),
    makeLayoutCable({ cable_id: "FDR-EQ-1-AHU6-01R", target_equipment_key: "AHU6-01R", eps_daily_test_status: "failed" })]) });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);
    const row = screen.getByRole("cell", { name: "IAD06-EQ-1" }).closest("tr")!;
    expect(within(row).getByText("Not ready")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "EPS Test Items" })).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "2 cables" }));
    expect(screen.queryByText("Equipment Summary")).not.toBeInTheDocument();
    const list = within(row).getByRole("region", { name: "Connected cables" });
    expect(list).toHaveTextContent("Tested: 1");
    expect(list).toHaveTextContent("Test failed: 1");
    expect(list).toHaveTextContent("With reports: 1/2");
    expect(list).toHaveTextContent("2 connection(s) excluded");
    expect(list).toHaveTextContent("TX-CUPP6-01A");
    expect(list).not.toHaveTextContent("UPS6-01A");
    expect(list).not.toHaveTextContent("AHU6-01R");
    const cableName = within(list).getByText(cable.cable_id, { exact: true });
    expect(cableName.closest("button")).toBeNull();
    expect(cableName).toHaveClass("select-text", "cursor-pointer");
    await user.click(within(list).getByRole("button", { name: `View cable details for ${cable.cable_id}` }));
    const inspector = screen.getByRole("region", { name: "Cable inspector" });
    expect(list).not.toContainElement(inspector);
    await user.click(within(inspector).getByRole("button", { name: "ATP.pdf" }));
    expect(screen.getByTitle("ATP.pdf")).toHaveAttribute("src", "/feeder-cable-atp/cable/ATP.pdf");
    await user.click(screen.getByRole("button", { name: "Close Feeder Cable ATP preview" }));
    await user.click(within(row).getByRole("button", { name: "2 cables" }));
    await user.click(within(row).getByRole("button", { name: "IAD06-EQ-1" }));
    expect(screen.getByRole("region", { name: "Energization readiness" })).toHaveTextContent("1/2 connected cables tested with reports; 1 failed");
    const detailList = screen.getByRole("region", { name: "Connected cables" });
    expect(detailList).toHaveTextContent(cable.cable_id);
    expect(detailList).toHaveTextContent("TX-CUPP6-01A");
    expect(screen.queryByText("EPS Test Execution")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close equipment detail" }));
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Energization readiness" }), "not_ready");
    expect(screen.getByRole("cell", { name: "IAD06-EQ-1" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "IAD06-EQ-2" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "IAD06-EQ-3" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("cell", { name: "IAD06-EQ-3" })).toBeInTheDocument();
  });
  it("opens the GEN6-MDS6 cable by clicking its selectable ID in a separate inspector and closes it with Escape", async () => {
    const user = userEvent.setup();
    const cableId = "FDR-IAD06-GEN6-01R-IAD06-MDS6-01R";
    const data = makeDashboardData({ equipment: [{ equipment_id: "IAD06-MDS6-01R", neta_complete: true }],
      layoutPlanManifest: makeLayoutManifest([makeLayoutCable({ cable_id: cableId,
        source_equipment_key: "GEN6-01R", target_equipment_key: "MDS6-01R", eps_daily_test_status: "tested" })]) });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "IAD06-MDS6-01R" }));
    const list = screen.getByRole("region", { name: "Connected cables" });
    await user.click(within(list).getByText(cableId, { exact: true }));
    const inspector = screen.getByRole("region", { name: "Cable inspector" });
    expect(inspector).toHaveFocus();
    expect(list).not.toContainElement(inspector);
    expect(inspector).toHaveTextContent("GEN6-01R");
    expect(inspector).toHaveTextContent("MDS6-01R");
    expect(inspector).toHaveTextContent("EPS daily: tested");
    expect(screen.getByText("Equipment Summary")).toBeInTheDocument();
    await user.click(within(inspector).getByText("Cable connection"));
    expect(inspector).toBeInTheDocument();
    await user.click(screen.getByText("Equipment Summary"));
    expect(screen.queryByRole("region", { name: "Cable inspector" })).not.toBeInTheDocument();
    const trigger = within(list).getByRole("button", { name: `View cable details for ${cableId}` });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Cable inspector" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Cable inspector" })).not.toBeInTheDocument();
    expect(within(list).getByText(cableId, { exact: true })).toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.keyboard(" ");
    await user.click(screen.getByRole("button", { name: "Close cable details" }));
    expect(screen.queryByRole("region", { name: "Cable inspector" })).not.toBeInTheDocument();
  });
  it("shows no cable requirements when every connection is excluded", async () => {
    const user = userEvent.setup();
    const data = makeDashboardData({ equipment: [{ equipment_id: "IAD06-EQ-1", neta_complete: true }],
      cxalloyReportStatus: { upload_scope: { equipment_reports_excluded: [], cable_reports_excluded: ["ahu6-01a-1"] } },
      layoutPlanManifest: makeLayoutManifest([makeLayoutCable({ target_equipment_key: "AHU6-01A-1" })]) });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);
    const row = screen.getByRole("cell", { name: "IAD06-EQ-1" }).closest("tr")!;
    expect(within(row).getByText("Energization ready")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "IAD06-EQ-1" }));
    expect(within(screen.getByRole("region", { name: "Energization readiness" })).getAllByText("None required")).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Connected cables" })).toHaveTextContent("Connected cables (0)");
  });
  it("counts duplicate groups and filters possible, confirmed and invalid evidence", async () => {
    const user = userEvent.setup();
    const manifest = duplicateManifest([
      makeDuplicate(),
      makeDuplicate({ match_id: "possible", device_name: "EQ-2", status: "possible" }),
      makeDuplicate({ match_id: "invalid", device_name: "EQ-3", status: "invalid" }),
    ]);
    const data = makeDashboardData({ pdms: [], netaReportManifest: manifest,
      equipment: ["EQ-1", "EQ-2", "EQ-3", "EQ-4"].map((id) => ({ equipment_id: id, neta_test_report: "Original-1.pdf; Original-2.pdf" })) });
    render(<MemoryRouter><NetaReportManifestProvider manifest={manifest}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    expect(screen.getByText("1 Confirmed Duplicate group(s)")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Duplicate reports" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    const filter = screen.getByRole("combobox", { name: "Duplicate reports" });
    await user.selectOptions(filter, "confirmed");
    expect(screen.getByRole("cell", { name: "EQ-1" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "EQ-2" })).not.toBeInTheDocument();
    await user.selectOptions(filter, "possible");
    expect(screen.getByRole("cell", { name: "EQ-2" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "EQ-1" })).not.toBeInTheDocument();
    await user.selectOptions(filter, "all");
    expect(screen.getByRole("cell", { name: "EQ-3" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "EQ-4" })).not.toBeInTheDocument();
  });
  it.each(["/equipment", "/equipment?quickFilter=cxalloyPending"])("limits the pending upload card and filter to complete equipment with pending PDFs (%s)", async (path) => {
    const user = userEvent.setup();
    const entries = [
      { id: "EQ-PENDING", complete: true, status: "pending" as const },
      { id: "IAD06-CUPP6-04R-3", complete: true, status: "pending" as const },
      { id: "IAD06-TX-CUPP6-01R-1", complete: true, status: "pending" as const },
      { id: "IAD06-TX-UPP6-01A", complete: true, status: "pending" as const },
      { id: "IAD06-UPP6-01A", complete: true, status: "pending" as const },
      { id: "IAD06-CUPP6-04F-3", complete: true, status: "pending" as const },
      { id: "IAD06-TX-CUPP6-01A-1", complete: true, status: "pending" as const },
      { id: "EQ-INCOMPLETE", complete: false, status: "pending" as const },
      { id: "EQ-UNKNOWN", complete: null, status: "pending" as const },
      { id: "EQ-REVIEW", complete: true, status: "review_required" as const },
      { id: "EQ-MISSING", complete: true, status: "missing_pdf" as const },
      { id: "EQ-UPLOADED", complete: true, status: "uploaded" as const },
    ];
    const data = makeDashboardData({ pdms: [],
      equipment: entries.map((entry) => ({ equipment_id: entry.id, neta_complete: entry.complete, neta_test_report: "Report.pdf" })),
      cxalloyReportStatus: {
        upload_scope: { equipment_reports_excluded: ["cupp6-04f-3", "tx-cupp6-01a-1"], cable_reports_excluded: [] },
        records: entries.map((entry) => ({ equipment_id: entry.id, upload_status: "pending", reports: [
          { report_name: "Report.pdf", report_kind: "equipment", upload_status: entry.status },
          ...(entry.id === "IAD06-CUPP6-04F-3" ? [{ report_name: "Cable.pdf", report_kind: "cable" as const, upload_status: "pending" as const }] : []),
        ] })),
      },
    });
    render(<MemoryRouter initialEntries={[path]}><EquipmentPage data={data} /></MemoryRouter>);
    const card = screen.getByText("Pending CxAlloy Upload").closest("button")!;
    expect(card).toHaveTextContent("6");
    if (path === "/equipment") await user.click(card);
    expect(screen.getByRole("cell", { name: "EQ-PENDING" })).toBeInTheDocument();
    for (const entry of entries.slice(0, 6)) expect(screen.getByRole("cell", { name: entry.id })).toBeInTheDocument();
    for (const entry of entries.slice(6)) expect(screen.queryByRole("cell", { name: entry.id })).not.toBeInTheDocument();
  });

  it.each(["/equipment", "/equipment?quickFilter=wrongDeviceReport"])("filters equipment whose reports name another device and marks the report in the list (%s)", async (path) => {
    const user = userEvent.setup();
    const manifest = { records: [], wrong_device_reports: [{ device_name: "IAD06-MDB6-01B", reports: [
      { name: "IAD06-MDB6-01B - NETA Test Report-02.pdf", identifier: "IAD06-MDB6-01A-FB2 PRI", required_slot: "MDB6-01B-FB2 PRI" },
    ] }] };
    const data = makeDashboardData({ pdms: [], netaReportManifest: manifest,
      equipment: ["IAD06-MDB6-01B", "IAD06-MDB6-01A"].map((id) => ({ equipment_id: id, neta_complete: true,
        neta_test_report: `${id} - NETA Test Report-01.pdf; ${id} - NETA Test Report-02.pdf` })) });
    render(<MemoryRouter initialEntries={[path]}><NetaReportManifestProvider manifest={manifest}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const card = screen.getByText("Report Names Other Device").closest("button")!;
    expect(card).toHaveTextContent("1");
    if (path === "/equipment") {
      expect(screen.getByRole("cell", { name: "IAD06-MDB6-01A" })).toBeInTheDocument();
      await user.click(card);
    }
    expect(card).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("cell", { name: "IAD06-MDB6-01A" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "IAD06-MDB6-01B" }));
    expect(screen.queryByRole("region", { name: "NETA reports naming another device" })).not.toBeInTheDocument();
    const reports = within(screen.getByRole("region", { name: "NETA test reports" }));
    const [first, second] = reports.getAllByRole("listitem").filter((item) => item.hasAttribute("data-review-status"));
    expect(first).toHaveAttribute("data-review-status", "NOT_CHECKED");
    expect(second).toHaveAttribute("data-review-status", "FILE_MISMATCH");
    expect(second).toHaveTextContent("File mismatch");
    expect(second).toHaveTextContent(
      "Report names IAD06-MDB6-01A-FB2 PRI. Needs a report for MDB6-01B-FB2 PRI. Formal reports are held");
  });

  it("suggests the GC name for a report that names another device", async () => {
    const user = userEvent.setup();
    const device = "IAD06-MDB6-01B";
    const report = `${device} - NETA Test Report-02.pdf`;
    const gcPath = `${device}/IAD06-MDB6-01A-FB2 PRI.pdf`;
    const manifest = { records: [
      { source_key: "gc", equipment_id: device, report_name: "IAD06-MDB6-01A-FB2 PRI.pdf", source_report_name: report,
        relative_path: gcPath, url: `/neta-reports-gc/${gcPath}`, report_stage: "formal" as const },
    ], wrong_device_reports: [{ device_name: device, reports: [
      { name: report, identifier: "IAD06-MDB6-01A-FB2 PRI", required_slot: "MDB6-01B-FB2 PRI" },
    ] }] };
    vi.spyOn(positionCheck, "loadNetaPositionCheck").mockResolvedValue({
      available: true, baseline_revision: 1, generated_at: "2026-12-08", summary: {}, families: [], equipment: [{
        equipment_id: device, family: "MDB6|A-F", equipment_type: null, neta_complete: true, baseline_basis: "confirmed",
        report_stage: "formal", report_count: 1, nonconforming: false, complete_but_nonconforming: false, issue_counts: {},
        positions: [], extra_reports: [], needs_review_reports: [], exception_note: null,
        reports: [{ file: gcPath, source_report_name: report, flags: ["asset_equipment_conflict"],
          suggested_gc_name: `${device}-FB2 PRI.pdf` }],
      } as unknown as NetaPositionEquipment],
    });
    const data = makeDashboardData({ pdms: [], netaReportManifest: manifest,
      equipment: [{ equipment_id: device, neta_complete: true, neta_test_report: report }] });
    render(<MemoryRouter><NetaReportManifestProvider manifest={manifest}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    await waitFor(() => expect(positionCheck.loadNetaPositionCheck).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: device }));
    const item = within(screen.getByRole("region", { name: "NETA test reports" })).getAllByRole("listitem")
      .find((entry) => entry.getAttribute("data-review-status") === "FILE_MISMATCH")!;
    await waitFor(() => expect(item).toHaveTextContent("Suggested name: IAD06-MDB6-01B-FB2 PRI.pdf"));
    expect(item).not.toHaveTextContent("PDF header suggests");
  });

  it("shows the wrong-device card as unavailable for an older manifest", () => {
    const data = makeDashboardData({ pdms: [], netaReportManifest: { records: [] },
      equipment: [{ equipment_id: "IAD06-MDB6-01B", neta_test_report: "Report.pdf" }] });
    render(<MemoryRouter><EquipmentPage data={data} /></MemoryRouter>);
    const card = screen.getByText("Report Names Other Device").closest("button")!;
    expect(card).toBeDisabled();
    expect(card).toHaveTextContent("--");
  });

  beforeEach(() => {
    clearNetaReportReviewCache();
    clearPublishedNetaReviewCache();
  });
  afterEach(() => vi.restoreAllMocks());
  it("switches report names with a separate button and uses the report count only to expand or collapse", async () => {
    const user = userEvent.setup();
    const data = makeDashboardData({
      pdms: [],
      // The equipment ETL already merged the published Updates report into neta_test_report.
      equipment: [{ equipment_id: "EQ-REPORTS", neta_test_report: "Original-1.pdf; Original-2.pdf; Update.pdf" }],
      netaReportManifest: { records: [
        { source_key: "downloaded", report_name: "Original-1.pdf", url: "/neta-reports/Original-1.pdf" },
        { source_key: "gc", source_report_name: "Original-1.pdf", report_name: "GC-Equipment-Report.pdf", url: "/gc-reports/GC-Equipment-Report.pdf" },
        { source_key: "downloaded", report_name: "Original-2.pdf", url: "/neta-reports/Original-2.pdf" },
        { source_key: "downloaded", equipment_id: "EQ-REPORTS", report_name: "Update.pdf", url: "/neta-reports/Update.pdf" },
      ] },
    });
    render(<MemoryRouter><NetaReportManifestProvider manifest={data.netaReportManifest}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const row = screen.getByRole("cell", { name: "EQ-REPORTS" }).closest("tr")!;
    const reports = () => within(row).getByRole("button", { name: "3 reports" });
    expect(within(row).queryByRole("button", { name: "Show GC report names" })).not.toBeInTheDocument();

    await user.click(reports());
    expect(within(row).getByRole("button", { name: "Original-1.pdf" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Update.pdf" })).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Show GC report names" }));
    expect(reports()).toHaveAttribute("aria-expanded", "true");
    expect(within(row).queryByRole("button", { name: "Original-1.pdf" })).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Original-2.pdf" })).toBeInTheDocument();
    expect(screen.queryByText("Asset Information")).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "GC-Equipment-Report.pdf" }));
    expect(document.querySelector('iframe[title="GC-Equipment-Report.pdf"]')).toHaveAttribute("src", "/gc-reports/GC-Equipment-Report.pdf");
    await user.click(screen.getByRole("button", { name: "Close NETA report preview" }));
    await user.click(within(row).getByRole("button", { name: "Show original report names" }));
    expect(within(row).getByRole("button", { name: "Original-1.pdf" })).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Show GC report names" }));
    await user.click(reports());
    expect(reports()).toHaveAttribute("aria-expanded", "false");
    expect(within(row).queryByRole("button", { name: "Show original report names" })).not.toBeInTheDocument();
    await user.click(reports());
    expect(within(row).getByRole("button", { name: "Original-1.pdf" })).toBeInTheDocument();

    await user.click(within(row).getByRole("cell", { name: "EQ-REPORTS" }));
    const heading = screen.getByRole("heading", { name: "NETA Test Report" });
    expect(heading.parentElement).toHaveTextContent("3");
    const testEvidence = screen.getByLabelText("Equipment test evidence");
    expect(within(testEvidence).getByText("Original-2.pdf")).toBeInTheDocument();
    expect(within(testEvidence).getByText("Update.pdf")).toBeInTheDocument();
  });

  it("shows cable ATP completion consistently in table, summary, filters and details", async () => {
    const user = userEvent.setup();
    const cableId = "FDR-IAD06-MDS6-01B-IAD06-CH607-01B";
    const data = makeDashboardData({ pdms: [], equipment: [
      { equipment_id: cableId, equipment_type: "Feeder Cable - LV", neta_complete: false, feeder_cable_atp: "Cable ATP.pdf" },
      { equipment_id: "FDR-MISSING", equipment_type: "Feeder Cable - MV", neta_complete: true },
      { equipment_id: "FDR-UNTESTED", equipment_type: "Feeder Cable - LV", neta_complete: false, status: "L3: Pre Func Testing & Startup" },
    ] });
    render(<MemoryRouter><NetaReportManifestProvider manifest={null}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const row = screen.getByRole("cell", { name: cableId }).closest("tr")!;
    expect(within(row).getByText("Complete + Report Available")).toBeInTheDocument();
    expect(within(row).queryByText("NETA incomplete")).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "1 reports" }));
    expect(within(row).getByRole("region", { name: "Cable completion evidence" })).toHaveTextContent("Cable ATP.pdf");
    await user.click(within(row).getByRole("button", { name: "1 reports" }));
    const complete = screen.getByText("NETA Complete With Report").closest("button")!;
    expect(complete).toHaveTextContent("1");
    await user.click(complete);
    expect(screen.getByRole("cell", { name: cableId })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "FDR-UNTESTED" })).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "FDR-MISSING" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("cell", { name: cableId }));
    expect(screen.getByRole("region", { name: "Cable completion evidence" })).toHaveTextContent("Attached in Infralink");
    expect(screen.getAllByText("Complete + Report Available")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Close equipment detail" }));
    await user.click(screen.getByText("Missing NETA Report").closest("button")!);
    expect(screen.getByText("No equipment matches the current filters")).toBeInTheDocument();
    await user.click(screen.getByText("NETA Complete With Report").closest("button")!);
    expect(screen.getByRole("cell", { name: "FDR-MISSING" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: cableId })).not.toBeInTheDocument();
  });

  it("places ordinary equipment first during search while retaining column sort order for equal-length IDs", async () => {
    const user = userEvent.setup();
    const cableId = "FDR-IAD06-EQ-1-IAD06-EQ-2";
    const regularIds = ["IAD06-EQ-1", "IAD06-EQ-2"];
    const data = makeDashboardData({
      pdms: [],
      equipment: [
        { equipment_id: cableId, equipment_type: "Feeder Cable - LV", open_issues_count_from_system_elements: 9 },
        { equipment_id: cableId + "-A", equipment_type: "tErMiNaTiOn", open_issues_count_from_system_elements: 8 },
        ...regularIds.map((equipment_id) => ({ equipment_id, equipment_type: "Switchgear" })),
      ],
    });
    render(<MemoryRouter><NetaReportManifestProvider manifest={null}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const ids = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0].textContent);
    expect(ids()[0]).toBe(cableId);
    expect(screen.getByRole("button", { name: "More filters" })).toHaveAttribute("aria-expanded", "false");
    const search = screen.getByPlaceholderText("Search equipment ID or source label");
    await user.type(search, "eq");
    await waitFor(() => expect(ids().slice(0, 2)).toEqual(regularIds));
    expect(ids().slice(2)).toEqual([cableId, cableId + "-A"]);
    await user.click(screen.getByRole("button", { name: "Equipment ID" }));
    await user.click(screen.getByRole("button", { name: "Equipment ID" }));
    expect(ids().slice(0, 2)).toEqual([...regularIds].reverse());
    expect(ids().slice(2)).toEqual([cableId, cableId + "-A"]);
    await user.clear(search);
    await user.type(search, cableId + "-A");
    await waitFor(() => expect(ids()).toEqual([cableId + "-A"]));
    await user.click(screen.getByRole("button", { name: "Remove Equipment filter" }));
    await waitFor(() => expect(ids()).toHaveLength(4));
    await user.click(screen.getByRole("button", { name: "More filters" }));
    await user.selectOptions(screen.getByLabelText("Equipment Type", { exact: true }), "Switchgear");
    await waitFor(() => expect(ids()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    expect(screen.queryByLabelText("Equipment Type", { exact: true })).not.toBeInTheDocument();
    expect(ids()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Remove Equipment type filter" }));
    await waitFor(() => expect(ids()).toHaveLength(4));
  });

  it("ranks shorter equipment IDs first in search and hides numeric-leading inventory labels", async () => {
    const user = userEvent.setup();
    const shortId = "IAD06-TX6-01D";
    const sidecarId = "IAD06-TX6-01C-Sidecar";
    const pullboxId = "IAD06-TX6-01D-PULLBOX";
    const numericLabels = [
      '3/4" Power (Emergency LV 277/480V) -EMT -Set Screw-23',
      '1 1/2" Power (Life Safety 277/480V) -EMT -Set Screw-2',
    ];
    const data = makeDashboardData({ pdms: [], equipment: [
      { equipment_id: sidecarId, open_issues_count_from_system_elements: 9 },
      { equipment_id: pullboxId },
      { equipment_id: shortId },
      ...numericLabels.map((equipment_id) => ({ equipment_id })),
    ] });
    render(<MemoryRouter><NetaReportManifestProvider manifest={null}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const ids = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0].textContent);
    expect(ids()[0]).toBe(sidecarId);
    for (const label of numericLabels) {
      expect(screen.queryByRole("cell", { name: label })).not.toBeInTheDocument();
    }
    const search = screen.getByPlaceholderText("Search equipment ID or source label");
    await user.type(search, "TX6");
    await waitFor(() => expect(ids()).toEqual([shortId, sidecarId, pullboxId]));
    await user.clear(search);
    await waitFor(() => expect(ids()[0]).toBe(sidecarId));
    await user.type(search, "Power");
    await waitFor(() => expect(screen.queryByRole("cell")).not.toBeInTheDocument());
  });

  it("searches cables, terminations and other Excel IDs outside PDMs without NETA evidence", async () => {
    const user = userEvent.setup();
    const cableId = "FDR-IAD06-EQ-1-IAD06-EQ-2";
    const data = makeDashboardData({
      pdms: [{ pdm_name: "PDM-A", equipment: [{ equipment_id: "IAD06-EQ-1" }] }],
      equipment: [
        { equipment_id: "IAD06-EQ-1" },
        { equipment_id: cableId, equipment_type: "Feeder Cable - LV", neta_complete: false },
        { equipment_id: "IAD06-TERM-1", equipment_type: "Termination" },
        { equipment_id: "IAD06-INV6-01", test_tracking_required: false },
      ],
      cases: [{ case_id: "CABLE-ISSUE", equipment_id: cableId, status: "Open", issue_image: "evidence.jpg", corrective_images: "repair.jpg" }],
    });
    render(<MemoryRouter><NetaReportManifestProvider manifest={null}><EquipmentPage data={data} /></NetaReportManifestProvider></MemoryRouter>);
    const search = screen.getByPlaceholderText("Search equipment ID or source label");
    for (const id of [cableId, "IAD06-TERM-1", "IAD06-INV6-01"]) {
      await user.clear(search);
      await user.type(search, id.toLowerCase());
      expect(await screen.findByRole("cell", { name: id })).toBeInTheDocument();
      expect(screen.queryByRole("cell", { name: "IAD06-EQ-1" })).not.toBeInTheDocument();
    }
    await user.clear(search);
    await user.type(search, cableId);
    await user.click(await screen.findByRole("cell", { name: cableId }));
    expect(screen.getByText("Asset Information")).toBeInTheDocument();
    expect(screen.getByText("CABLE-ISSUE")).toBeInTheDocument();
  });
  it("shows current columns, excludes resolved cases from open count, and opens asset details", async () => {
    const user = userEvent.setup();
    const data = makeDashboardData({
      pdms: [
        {
          pdm_name: "IAD06-PDM-E6-210-01",
          equipment: [
            {
              equipment_id: "IAD06-PDU6-01D-4",
              source_equipment_label: "PDU6-01D-4",
              status: "Conditional Yellow Tag",
              neta_complete: true,
              neta_test_report: "Report-01.pdf",
              cases: [
                {
                  case_id: "CASE-RESOLVED",
                  status: "Resolved",
                  summary: "Resolved issue",
                },
              ],
            },
          ],
        },
      ],
      equipment: [
        {
          equipment_id: "IAD06-PDU6-01D-4",
          equipment_type: "Power Distribution Unit",
          manufacturer: "IEM",
          model: "PDU54SHAM",
          serial_number: "J02PDU000-00032",
          updated_by: "Equipment Editor",
          neta_complete: true,
          neta_test_report: "Report-01.pdf",
        },
      ],
      cxalloyReportStatus: {
        records: [{
          equipment_id: "IAD06-PDU6-01D-4",
          upload_status: "pending",
          expected_report_count: 2,
          reports: [
            { report_name: "Report-01.pdf", report_kind: "equipment", upload_status: "uploaded" },
            { report_name: "FDR-new.pdf", report_kind: "cable", upload_status: "pending" },
          ],
        }],
      },
    });

    render(
      <MemoryRouter initialEntries={["/equipment"]}>
        <NetaReportManifestProvider manifest={null}>
          <EquipmentPage data={data} />
        </NetaReportManifestProvider>
      </MemoryRouter>,
      { wrapper: ({ children }) => <InfralinkEquipmentLinksProvider records={[
        { equipment_id: "IAD06-PDU6-01D-4", infralink_id: "1301515161" },
      ]}><CxalloyEquipmentLinksProvider records={[
        { equipment_id: "IAD06-PDU6-01D-4", project_id: "49402", cxalloy_id: "77", cxalloy_name: "PDU6-01D-4" },
      ]}>{children}</CxalloyEquipmentLinksProvider></InfralinkEquipmentLinksProvider> },
    );

    expect(screen.getByText("Equipment Lookup Table")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "EPS Status" })).not.toBeInTheDocument();
    const equipmentCell = screen.getByRole("cell", { name: "IAD06-PDU6-01D-4" });
    const row = equipmentCell.closest("tr");
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("0");
    expect(within(row!).getByText("Uploaded").parentElement).toHaveTextContent("1 equipment, 0 cable");
    expect(within(row!).getByText("Pending upload").parentElement).toHaveTextContent("0 equipment, 1 cable");

    await user.click(equipmentCell);
    expect(screen.getByText("Asset Information")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Infralink" })).toHaveAttribute("href", "https://jc2.mcdean.com/#:DeviceFullPage;viewModelId=1301515161");
    expect(screen.getByRole("link", { name: "Open in CxAlloy" })).toHaveAttribute("href", "https://tq.cxalloy.com/project/49402/equipment/77");
    expect(screen.getByText("IEM")).toBeInTheDocument();
    expect(screen.getByText("PDU54SHAM")).toBeInTheDocument();
    expect(screen.getByText("J02PDU000-00032")).toBeInTheDocument();
    expect(screen.getByLabelText("System Elements update")).toHaveTextContent("Equipment Editor");
    expect(within(screen.getByRole("region", { name: "Equipment Reports" })).queryByText("Pending")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Equipment Reports" })).getAllByText("Uploaded")).toHaveLength(2);
    expect(screen.getByText("FDR-new.pdf").closest("li")).toHaveTextContent("Pending");
  });

  it("applies an exact KPR lifecycle-stage equipment cohort", () => {
    const data = makeDashboardData({
      pdms: [
        {
          pdm_name: "PDM-A",
          equipment: [{ equipment_id: "IAD06-EQ-IN", source_equipment_label: "EQ-IN" }],
        },
        {
          pdm_name: "PDM-B",
          equipment: [{ equipment_id: "IAD06-EQ-OUT", source_equipment_label: "EQ-OUT" }],
        },
      ],
      kprSummary: {
        equipment_lifecycle: {
          stages: [{ key: "ifc", equipment_ids: ["IAD06-EQ-IN"] }],
        },
      } as unknown as KprSummary,
    });

    render(
      <MemoryRouter initialEntries={["/equipment?lifecycleStage=ifc"]}>
        <NetaReportManifestProvider manifest={null}>
          <EquipmentPage data={data} />
        </NetaReportManifestProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText("IAD06-EQ-IN")).toBeInTheDocument();
    expect(screen.queryByText("IAD06-EQ-OUT")).not.toBeInTheDocument();
  });

  it("applies an exact KPR lifecycle-transition equipment cohort", () => {
    const data = makeDashboardData({
      pdms: [
        {
          pdm_name: "PDM-A",
          equipment: [{ equipment_id: "IAD06-EQ-MOVED" }],
        },
        {
          pdm_name: "PDM-B",
          equipment: [{ equipment_id: "IAD06-EQ-OTHER" }],
        },
      ],
      kprSummary: {
        equipment_lifecycle: {
          transitions: [
            {
              from_key: "ifc",
              to_key: "neta_complete",
              equipment_ids: ["IAD06-EQ-MOVED"],
            },
          ],
        },
      } as unknown as KprSummary,
    });

    render(
      <MemoryRouter
        initialEntries={[
          "/equipment?lifecycleTransition=ifc%3Aneta_complete",
        ]}
      >
        <NetaReportManifestProvider manifest={null}>
          <EquipmentPage data={data} />
        </NetaReportManifestProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText("IAD06-EQ-MOVED")).toBeInTheDocument();
    expect(screen.queryByText("IAD06-EQ-OTHER")).not.toBeInTheDocument();
  });

  it.each([false, true])("filters and shows evidence (published read-only: %s)", async (readOnly) => {
    const user = userEvent.setup();
    const reviews = {
      total_reports: 2,
      summary: { PASSED: 0, FAILED: 1, REVIEW_REQUIRED: 1, ERROR: 0 },
      reports: [
        { file: "IAD06-EQ-FAILED/IAD06-EQ-FAILED.pdf", status: "FAILED", is_passed: false },
        {
          file: "IAD06-EQ-REVIEW/IAD06-EQ-REVIEW.pdf",
          status: "REVIEW_REQUIRED",
          is_passed: null,
          evidence: ["Page 2: Verify breaker settings."],
        },
      ],
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (readOnly && String(input).startsWith("/api/automation")) {
        throw new Error("Local service unavailable");
      }
      if (init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            report: {
              file: "IAD06-EQ-REVIEW/IAD06-EQ-REVIEW.pdf",
              status: "PASSED",
              is_passed: true,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(reviews), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const data = makeDashboardData({
      pdms: [
        {
          pdm_name: "PDM-A",
          equipment: [
            {
              equipment_id: "IAD06-EQ-FAILED",
              neta_complete: true,
              neta_test_report: "IAD06-EQ-FAILED - NETA Test Report-01.pdf",
            },
            {
              equipment_id: "IAD06-EQ-REVIEW",
              neta_complete: true,
              neta_test_report: "IAD06-EQ-REVIEW - NETA Test Report-01.pdf",
            },
          ],
        },
      ],
      netaReportManifest: {
        records: [
          {
            source_key: "gc",
            report_name: "IAD06-EQ-FAILED.pdf",
            source_report_name: "IAD06-EQ-FAILED - NETA Test Report-01.pdf",
            relative_path: "IAD06-EQ-FAILED/IAD06-EQ-FAILED.pdf",
          },
          {
            source_key: "gc",
            report_name: "IAD06-EQ-REVIEW.pdf",
            source_report_name: "IAD06-EQ-REVIEW - NETA Test Report-01.pdf",
            relative_path: "IAD06-EQ-REVIEW/IAD06-EQ-REVIEW.pdf",
          },
        ],
      },
    });

    render(
      <MemoryRouter initialEntries={["/equipment"]}>
        <NetaReportManifestProvider manifest={data.netaReportManifest}>
          <EquipmentPage data={data} />
        </NetaReportManifestProvider>
      </MemoryRouter>,
    );

    const failedCard = (await screen.findByText("Failed NETA Reports")).closest("button");
    expect(failedCard).not.toBeNull();
    await waitFor(() => expect(failedCard).toHaveTextContent("1"));
    await user.click(failedCard!);
    expect(screen.getByText("IAD06-EQ-FAILED")).toBeInTheDocument();
    expect(screen.queryByText("IAD06-EQ-REVIEW")).not.toBeInTheDocument();

    await user.click(failedCard!);
    await user.click(screen.getByRole("button", { name: "IAD06-EQ-REVIEW" }));
    expect(document.querySelector('[data-review-status="REVIEW_REQUIRED"]')).not.toBeNull();
    const evidence = screen.getByRole("button", { name: "Evidence for IAD06-EQ-REVIEW - NETA Test Report-01.pdf" });
    expect(evidence).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Page 2: Verify breaker settings.")).not.toBeVisible();
    await user.click(evidence);
    expect(evidence).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Page 2: Verify breaker settings.")).toBeVisible();
    await user.click(evidence);
    expect(screen.getByText("Page 2: Verify breaker settings.")).not.toBeVisible();
    if (readOnly) {
      expect(screen.getByText("Read only")).toBeInTheDocument();
      expect(screen.queryByLabelText(
        "PDF review result for IAD06-EQ-REVIEW - NETA Test Report-01.pdf",
      )).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close equipment detail" }));
      await user.click(screen.getByText("NETA Review Required").closest("button")!);
      expect(screen.getByRole("button", { name: "IAD06-EQ-REVIEW" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "IAD06-EQ-FAILED" })).not.toBeInTheDocument();
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
      return;
    }
    await user.click(evidence);
    await user.selectOptions(
      screen.getByLabelText(
        "PDF review result for IAD06-EQ-REVIEW - NETA Test Report-01.pdf",
      ),
      "PASSED",
    );
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save review decision" }));
    await waitFor(() =>
      expect(document.querySelector('[data-review-status="PASSED"]')).not.toBeNull(),
    );
    expect(screen.queryByText("Page 2: Verify breaker settings.")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/automation/neta-report-reviews",
      expect.objectContaining({ method: "PUT" }),
    );
    fetchMock.mockRestore();
  });

  it("keeps mixed results in both queues, opens the reviewed copy, and saves only on explicit retry", async () => {
    const user = userEvent.setup();
    const equipmentId = "IAD06-PDU6-REVIEW";
    const failedName = "01-failed.pdf";
    const pendingName = "02-pending.pdf";
    const pendingCopy = "Reviewed copy.pdf";
    const pendingFile = `${equipmentId}/${pendingCopy}`;
    const pendingUrl = "/neta-reports-gc/02-reviewed.pdf";
    const evidence = "Page 2: Verify breaker settings.";
    const savedAt = "2026-12-03T18:20:00Z";
    const snapshotAt = "2026-12-03T17:00:00Z";
    const reviews: NetaReportReviewsResponse = {
      total_reports: 2,
      summary: { PASSED: 0, FAILED: 1, REVIEW_REQUIRED: 1, ERROR: 0 },
      reports: [
        { file: `${equipmentId}/${failedName}`, status: "FAILED", is_passed: false },
        { file: pendingFile, status: "REVIEW_REQUIRED", is_passed: null, evidence: [evidence] },
      ],
    };
    const writes: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/neta-report-reviews")) return new Response(null, { status: 404 });
      if (init?.method !== "PUT") return Response.json(reviews);

      writes.push(JSON.parse(String(init.body)));
      if (writes.length === 1) {
        return Response.json({ detail: "Review service unavailable" }, { status: 503 });
      }
      return Response.json({
        report: {
          ...reviews.reports[1], status: "PASSED", is_passed: true,
          manual_review: { status: "PASSED", reviewed_at: savedAt },
        },
      });
    });
    const data = makeDashboardData({
      pdms: [{
        pdm_name: "PDM-A",
        equipment: [{
          equipment_id: equipmentId,
          equipment_type: "PDU",
          status: "Ship to Site",
          neta_complete: false,
          neta_test_report: `${failedName}; ${pendingName}`,
        }],
      }],
      netaReportManifest: { records: [
        { source_key: "downloaded", equipment_id: equipmentId, report_name: failedName,
          relative_path: `${equipmentId}/${failedName}`, url: "/neta-reports/01-failed.pdf" },
        { source_key: "downloaded", equipment_id: equipmentId, report_name: pendingName,
          relative_path: `${equipmentId}/${pendingName}`, url: "/neta-reports/02-original.pdf" },
        { source_key: "gc", equipment_id: equipmentId, report_name: pendingCopy, source_report_name: pendingName,
          relative_path: pendingFile, url: pendingUrl },
      ] },
      cxalloyReportStatus: { generated_at: snapshotAt, records: [{
        equipment_id: equipmentId, upload_status: "pending", reports: [
          { report_name: pendingName, report_kind: "equipment", upload_status: "review_required" },
          { report_name: "Cable.pdf", report_kind: "cable", upload_status: "uploaded" },
        ],
      }] },
    });
    render(<MemoryRouter>
      <NetaReportManifestProvider manifest={data.netaReportManifest}>
        <EquipmentPage data={data} />
      </NetaReportManifestProvider>
    </MemoryRouter>);

    const pending = screen.getByRole("button", { name: /NETA Review Required/ });
    const failed = screen.getByRole("button", { name: /Failed NETA Reports/ });
    await waitFor(() => expect(pending).toBeEnabled());
    const search = screen.getByRole("searchbox", { name: "Equipment ID or source label" });
    const pdm = screen.getByRole("searchbox", { name: "PDM name" });
    await user.type(search, equipmentId);
    await user.type(pdm, "PDM-A");
    await user.click(screen.getByRole("button", { name: /More filters/ }));
    const status = screen.getByRole("combobox", { name: "Status" });
    await user.selectOptions(status, "Ship to Site");

    await user.click(failed);
    expect(screen.getByRole("button", { name: equipmentId })).toBeVisible();
    await user.click(failed);
    await user.click(pending);
    expect(screen.getByRole("button", { name: equipmentId })).toBeVisible();
    expect(search).toHaveValue(equipmentId);
    expect(pdm).toHaveValue("PDM-A");
    expect(status).toHaveValue("Ship to Site");
    expect(screen.getByRole("button", { name: "Remove Status filter" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove NETA review required filter" })).toBeVisible();
    const reviewCounts = screen.getByRole("group", { name: "PDF review result" });
    expect(within(reviewCounts).getByText("1 pending")).toBeVisible();
    expect(within(reviewCounts).getByText("1 failed")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Review next PDF" }));
    const drawer = screen.getByRole("dialog", { name: equipmentId });
    const preview = await screen.findByRole("dialog", { name: pendingCopy });
    expect(within(preview).getByTitle(pendingCopy)).toHaveAttribute("src", pendingUrl);
    expect(within(preview).getByRole("button", { name: "Close NETA report preview" })).toHaveFocus();

    const resultLabel = `PDF review result for ${pendingName}`;
    const inPreview = within(preview);
    expect(inPreview.getByText(evidence)).toBeVisible();
    await user.selectOptions(inPreview.getByRole("combobox", { name: resultLabel }), "PASSED");
    expect(writes).toHaveLength(0);
    await user.click(inPreview.getByRole("button", { name: "Save review decision" }));
    expect(await inPreview.findByRole("alert")).toHaveTextContent("Review service unavailable");
    expect(inPreview.getByRole("combobox", { name: resultLabel })).toHaveValue("PASSED");
    expect(writes).toEqual([{ file: pendingFile, status: "PASSED" }]);
    inPreview.getByRole("combobox", { name: resultLabel }).focus();
    await user.keyboard("{Escape}");

    expect(preview).not.toBeInTheDocument();
    expect(drawer).toBeVisible();
    const reports = within(drawer).getByRole("region", { name: "NETA test reports" });
    const pdfLink = within(reports).getByRole("button", { name: pendingCopy });
    expect(pdfLink).toHaveFocus();
    expect(within(drawer).getByText(evidence)).toBeVisible();
    expect(within(reports).getByRole("combobox", { name: resultLabel })).toHaveValue("PASSED");
    await user.click(pdfLink);
    const reopened = within(await screen.findByRole("dialog", { name: pendingCopy }));
    await user.click(reopened.getByRole("button", { name: "Save review decision" }));
    const confirmation = await reopened.findByText(/Saved result/);
    expect(confirmation).toHaveTextContent("Passed");
    expect(confirmation.parentElement?.querySelector("time")).toHaveAttribute("datetime", savedAt);
    expect(writes).toHaveLength(2);
    await user.keyboard("{Escape}");

    const upload = within(drawer).getByRole("region", { name: "CxAlloy Upload Verification" });
    expect(within(upload).getByText(/Evidence snapshot/).querySelector("time")).toHaveAttribute("datetime", snapshotAt);
    expect(within(upload).getByRole("region", { name: "Equipment Reports" })).toHaveTextContent("1 file");
    expect(within(upload).getByRole("region", { name: "Cable Reports" })).toHaveTextContent("1 file");
    expect(within(upload).getAllByText("Upload not verified")).toHaveLength(2);

    await user.click(within(drawer).getByRole("button", { name: "Close equipment detail" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(search).toHaveValue("");
    expect(pdm).toHaveValue("");
    expect(status).toHaveValue("");
    expect(pending).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: equipmentId })).toBeVisible();
  });

  it("skips pending PDFs without saving or revisiting them during the same filtered review pass", async () => {
    const user = userEvent.setup();
    const firstEquipment = "IAD06-PDU6-01";
    const secondEquipment = "IAD06-PDU6-02";
    const excludedEquipment = "IAD06-PDU6-03";
    const unavailableName = "00-unavailable.pdf";
    const files = [
      { owner: firstEquipment, name: "01-first.pdf" },
      { owner: firstEquipment, name: "02-same-equipment.pdf" },
      { owner: secondEquipment, name: "03-next-equipment.pdf" },
      { owner: excludedEquipment, name: "04-excluded.pdf" },
      { owner: secondEquipment, name: unavailableName },
    ];
    const reviews: NetaReportReviewsResponse = {
      total_reports: files.length,
      summary: { PASSED: 0, FAILED: 0, REVIEW_REQUIRED: files.length, ERROR: 0 },
      reports: files.map(({ owner, name }) => ({
        file: `${owner}/${name}`, status: "REVIEW_REQUIRED", is_passed: null,
      })),
    };
    const writes: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/neta-report-reviews")) return new Response(null, { status: 404 });
      if (init?.method !== "PUT") return Response.json(reviews);
      const decision = JSON.parse(String(init.body));
      writes.push(decision.file);
      return Response.json({ report: { ...decision, is_passed: true } });
    });
    const data = makeDashboardData({
      equipment: [firstEquipment, secondEquipment, excludedEquipment].map((equipmentId) => ({
        equipment_id: equipmentId,
        neta_test_report: files.filter(({ owner }) => owner === equipmentId).map(({ name }) => name).join("; "),
        status: equipmentId === excludedEquipment ? "Energized" : "Ship to Site",
      })),
      netaReportManifest: {
        records: files.filter(({ name }) => name !== unavailableName).map(({ owner, name }) => ({
          source_key: "gc", equipment_id: owner, report_name: name,
          relative_path: `${owner}/${name}`, url: `/neta-reports-gc/${name}`,
        })),
      },
    });
    render(<MemoryRouter initialEntries={["/equipment?quickFilter=netaReportReviewRequired&status=Ship+to+Site"]}>
      <NetaReportManifestProvider manifest={data.netaReportManifest}>
        <EquipmentPage data={data} />
      </NetaReportManifestProvider>
    </MemoryRouter>);

    const asset = await screen.findByRole("button", { name: firstEquipment });
    await user.click(within(asset.closest("td")!).getByRole("button", { name: "Review next PDF" }));

    async function saveReport(name: string) {
      const preview = await screen.findByRole("dialog", { name });
      const controls = within(preview);
      await user.selectOptions(controls.getByRole("combobox"), "PASSED");
      await user.click(controls.getByRole("button", { name: "Save review decision" }));
      expect(await controls.findByText(/Saved result/)).toHaveTextContent("Passed");
      return preview;
    }

    const first = await screen.findByRole("dialog", { name: files[0].name });
    const firstNext = within(first).getByRole("button", { name: "Next pending PDF" });
    expect(firstNext).toBeEnabled();
    expect(within(first).getByRole("button", { name: "Save review decision" })).toBeDisabled();
    await user.click(firstNext);
    const second = await screen.findByRole("dialog", { name: files[1].name });
    expect(second).toBe(first);
    await user.selectOptions(within(second).getByRole("combobox"), "FAILED");
    await user.click(within(second).getByRole("button", { name: "Next pending PDF" }));
    expect(writes).toEqual([]);
    const third = await saveReport(files[2].name);
    expect(within(third).getByText(secondEquipment)).toBeVisible();
    expect(within(third).getByText("No more pending PDFs in this review pass.")).toBeVisible();
    expect(within(third).getByRole("button", { name: "Next pending PDF" })).toBeDisabled();
    expect(writes).toEqual([`${files[2].owner}/${files[2].name}`]);
    within(third).getByRole("combobox").focus();
    await user.keyboard("{Escape}");
    const drawer = screen.getByRole("dialog", { name: secondEquipment });
    expect(drawer).toBeVisible();
    expect(within(drawer).getByRole("button", { name: files[2].name })).toHaveFocus();
    await user.click(within(drawer).getByRole("button", { name: "Close equipment detail" }));
    const originalRow = screen.getByRole("button", { name: firstEquipment }).closest("td")!;
    expect(within(originalRow).getByText("2 pending")).toBeVisible();
    await user.click(within(originalRow).getByRole("button", { name: "Review next PDF" }));
    expect(await screen.findByRole("dialog", { name: files[0].name })).toBeVisible();
  });
});
