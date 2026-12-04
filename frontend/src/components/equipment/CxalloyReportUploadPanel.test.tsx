import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { NetaReportManifestProvider } from "../../contexts/NetaReportManifestContext";
import type { CxalloyReportFileStatus } from "../../types/data";
import { flattenEquipmentFromPdms } from "../../utils/equipmentUtils";
import { CxalloyReportUploadPanel } from "./CxalloyReportUploadPanel";

function equipment(reports?: CxalloyReportFileStatus[]) {
  return flattenEquipmentFromPdms([], [{ equipment_id: "IAD06-MDS6-01D", neta_complete: true }], [], [], {
    records: [{ equipment_id: "MDS6-01D", upload_status: "pending", reports }],
  })[0];
}

describe("CxalloyReportUploadPanel", () => {
  it("opens equipment and cable PDFs for the current equipment, including temporary reports", async () => {
    const user = userEvent.setup();
    render(<NetaReportManifestProvider manifest={{ records: [
      { equipment_id: "IAD06-OTHER", source_key: "gc", report_name: "switchboard.pdf", url: "/wrong.pdf" },
      { equipment_id: "IAD06-MDS6-01D", source_key: "gc", report_name: "switchboard.pdf", url: "/neta-reports-gc/switchboard.pdf" },
      { equipment_id: "IAD06-MDS6-01D", source_key: "gc", report_name: "cable.pdf", report_stage: "temporary", url: "/neta-reports-gc/_temporary/cable.pdf" },
    ] }}><CxalloyReportUploadPanel equipment={equipment([
      { report_name: "switchboard.pdf", report_kind: "equipment", upload_status: "uploaded" },
      { report_name: "cable.pdf", report_kind: "cable", upload_status: "review_required" },
    ])} /></NetaReportManifestProvider>);
    await user.click(screen.getByText("Equipment report files"));
    await user.click(screen.getByRole("button", { name: "switchboard.pdf" }));
    expect(document.querySelector("iframe")).toHaveAttribute("src", "/neta-reports-gc/switchboard.pdf");
    await user.click(screen.getByRole("button", { name: "Close NETA report preview" }));
    await user.click(screen.getByRole("button", { name: "cable.pdf" }));
    expect(document.querySelector("iframe")).toHaveAttribute("src", "/neta-reports-gc/_temporary/cable.pdf");
    expect(screen.getByText("Temporary")).toBeInTheDocument();
  });

  it("keeps missing and unmatched PDFs visible without opening another equipment's report", () => {
    render(<NetaReportManifestProvider manifest={{ records: [
      { equipment_id: "IAD06-MDS6-01D", source_key: "gc", report_name: "missing.pdf", url: "/stale.pdf" },
      { equipment_id: "IAD06-OTHER", source_key: "gc", report_name: "unmatched.pdf", url: "/wrong.pdf" },
    ] }}><CxalloyReportUploadPanel equipment={equipment([
      { report_name: "missing.pdf", report_kind: "equipment", upload_status: "missing_pdf" },
      { report_name: "unmatched.pdf", report_kind: "cable", upload_status: "pending" },
    ])} /></NetaReportManifestProvider>);
    expect(screen.getByText("missing.pdf")).toBeInTheDocument();
    expect(screen.getByText("unmatched.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\.pdf$/ })).not.toBeInTheDocument();
    expect(screen.getByText("No local PDF link found.")).toBeInTheDocument();
  });

  it.each(["uploaded", "skipped_existing_on_site", "skipped_manifest_uploaded"])("does not show a successful %s note as an upload error", (status) => {
    render(<CxalloyReportUploadPanel equipment={{ ...equipment([
      { report_name: "report.pdf", report_kind: "equipment", upload_status: "uploaded" },
    ]), neta_complete: false, cxalloy_last_attempt_status: status,
      cxalloy_last_attempt_error: "Same target equipment and PDF hash already completed." }} />);
    expect(screen.queryByText(/Last upload attempt/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Same target equipment/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Uploaded")).toHaveLength(2);
  });

  it.each([true, false, null])("keeps equipment uploaded independently of NETA completion (%s) and each cable's own status", (netaComplete) => {
    const row = { ...equipment([
      { report_name: "switchboard.pdf", report_kind: "equipment", upload_status: "uploaded" },
      { report_name: "uploaded-cable.pdf", report_kind: "cable", upload_status: "uploaded" },
      { report_name: "new-cable.pdf", report_kind: "cable", upload_status: "pending" },
    ]), neta_complete: netaComplete };
    const { rerender } = render(<CxalloyReportUploadPanel equipment={row} />);
    const deviceSection = screen.getByRole("region", { name: "Equipment Reports" });
    expect(within(deviceSection).getAllByText("Uploaded")).toHaveLength(2);
    expect(within(deviceSection).queryByText("Pending upload")).not.toBeInTheDocument();
    expect(within(deviceSection).getByText("1 file")).toBeVisible();
    expect(deviceSection.querySelector("details")).not.toHaveAttribute("open");
    const cables = screen.getByRole("region", { name: "Cable Reports" });
    expect(within(cables).getByText("uploaded-cable.pdf").closest("li")).toHaveTextContent("Uploaded");
    expect(within(cables).getByText("new-cable.pdf").closest("li")).toHaveTextContent("Pending upload");
    expect(cables.querySelector("details")).toBeNull();
    expect(within(cables).getByText("2 files")).toBeVisible();
    expect(within(cables).queryByText("switchboard.pdf")).not.toBeInTheDocument();

    rerender(<CxalloyReportUploadPanel equipment={equipment([
      ...row.cxalloy_reports!,
      { report_name: "later-cable.pdf", report_kind: "cable", upload_status: "pending" },
    ])} />);
    expect(within(screen.getByRole("region", { name: "Equipment Reports" })).queryByText("Pending upload")).not.toBeInTheDocument();
    expect(within(cables).getByText("3 files")).toBeVisible();
    expect(screen.getByText("later-cable.pdf").closest("li")).toHaveTextContent("Pending upload");
  });

  it("distinguishes missing PDFs and unverified history and retains the last upload error", () => {
    render(<CxalloyReportUploadPanel equipment={{ ...equipment([
      { report_name: "missing.pdf", report_kind: "equipment", upload_status: "missing_pdf" },
      { report_name: "changed-cable.pdf", report_kind: "cable", upload_status: "review_required" },
    ]), cxalloy_last_attempt_error: "Could not save attachment." }} />);
    expect(screen.getByText("missing.pdf").closest("li")).toHaveTextContent("Missing local PDF");
    expect(screen.getByText("changed-cable.pdf").closest("li")).toHaveTextContent("Upload not verified");
    expect(screen.getByText(/Could not save attachment/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Equipment Reports" }).querySelector("details")).toHaveAttribute("open");
  });

  it("does not infer cable completion or equipment upload when there are no downloaded files", () => {
    render(<CxalloyReportUploadPanel equipment={equipment([])} />);
    expect(screen.getByText("No downloaded equipment reports.")).toBeInTheDocument();
    expect(screen.getByText("No downloaded cable reports.")).toBeInTheDocument();
    expect(screen.queryByText("Uploaded")).not.toBeInTheDocument();
  });

  it("requires refreshed data rather than guessing file categories from an old combined status", () => {
    render(<CxalloyReportUploadPanel equipment={equipment()} />);
    expect(screen.getByText(/Refresh report status data/)).toBeInTheDocument();
    expect(screen.queryByText("Uploaded")).not.toBeInTheDocument();
  });
});
