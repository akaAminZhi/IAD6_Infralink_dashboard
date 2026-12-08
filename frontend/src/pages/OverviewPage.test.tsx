import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { NetaReportManifestProvider } from "../contexts/NetaReportManifestContext";
import { makeDashboardData } from "../test/fixtures";
import { OverviewPage } from "./OverviewPage";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function overviewData() {
  return makeDashboardData({
    pdms: [
      {
        pdm_name: "IAD06-PDM-E6-220-01-MDB",
        equipment_count: 1,
        equipment: [
          {
            equipment_id: "IAD06-MDB6-01A",
            neta_complete: false,
            cases: [
              {
                case_id: "CASE-OPEN",
                equipment_id: "IAD06-MDB6-01A",
                status: "Open",
                issue_image: "issue.jpg",
              },
            ],
          },
        ],
      },
    ],
    epsPdmExecution: [
      {
        pdm_name: "IAD06-PDM-E6-220-01-MDB",
        completed_test_item_count: 1,
        tracker_item_count: 2,
      },
    ],
  });
}

describe("OverviewPage", () => {
  it("counts pending uploads using the same completion/file rules as Equipment and links to that filter", async () => {
    const user = userEvent.setup();
    const data = makeDashboardData({
      pdms: [{ pdm_name: "PDM-A", equipment: [{ equipment_id: "EQ-PDM", neta_complete: true }] }],
      equipment: [
        { equipment_id: "EQ-PDM", neta_complete: true },
        { equipment_id: "EQ-STANDALONE", neta_complete: true },
        { equipment_id: "IAD06-TX-UPP6-01A", neta_complete: true },
        { equipment_id: "IAD06-UPP6-01A", neta_complete: true },
        { equipment_id: "IAD06-CUPP6-04F-3", neta_complete: true },
        { equipment_id: "IAD06-TX-CUPP6-01A-1", neta_complete: true },
        { equipment_id: "IAD06-CUPP6-04R-3", neta_complete: true },
        { equipment_id: "EQ-INCOMPLETE", neta_complete: false },
        { equipment_id: "EQ-REVIEW", neta_complete: true },
        { equipment_id: "EQ-MISSING", neta_complete: true },
      ],
      cxalloyReportStatus: { summary: { pending_equipment: 999 },
        upload_scope: { equipment_reports_excluded: ["cupp6-04f-3", "tx-cupp6-01a-1"], cable_reports_excluded: [] }, records: [
        ...["EQ-PDM", "EQ-STANDALONE", "EQ-INCOMPLETE", "IAD06-TX-UPP6-01A", "IAD06-UPP6-01A",
          "IAD06-TX-CUPP6-01A-1", "IAD06-CUPP6-04R-3"].map((equipment_id) => ({ equipment_id, upload_status: "pending" as const,
          reports: [{ report_name: "Report.pdf", report_kind: "equipment" as const, upload_status: "pending" as const }],
        })),
        { equipment_id: "IAD06-CUPP6-04F-3", upload_status: "pending", reports: [{ report_name: "Cable.pdf", report_kind: "cable", upload_status: "pending" }] },
        { equipment_id: "EQ-REVIEW", upload_status: "pending", reports: [{ report_name: "Review.pdf", report_kind: "equipment", upload_status: "review_required" }] },
        { equipment_id: "EQ-MISSING", upload_status: "missing_pdf", reports: [{ report_name: "Missing.pdf", report_kind: "equipment", upload_status: "missing_pdf" }] },
      ] },
    });
    render(<MemoryRouter initialEntries={["/overview"]}><Routes>
      <Route path="/overview" element={<OverviewPage data={data} />} />
      <Route path="/equipment" element={<LocationProbe />} />
    </Routes></MemoryRouter>);
    const button = screen.getByRole("button", { name: /Pending CxAlloy report upload/ });
    expect(button).toHaveTextContent("6");
    expect(button).not.toHaveTextContent("999");
    await user.click(button);
    expect(screen.getByTestId("location")).toHaveTextContent("/equipment?quickFilter=cxalloyPending");
  });

  it("navigates readiness metrics with the intended PDM filter", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/overview"]}>
        <Routes>
          <Route
            path="/overview"
            element={<OverviewPage data={overviewData()} />}
          />
          <Route path="/pdms" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /Testing Started/i }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/pdms?quickFilter=testingStarted",
    );
  });

  it("navigates management exceptions with an applied EPS status filter", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/overview"]}>
        <Routes>
          <Route path="/overview" element={<OverviewPage data={overviewData()} />} />
          <Route path="/eps-test-execution" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole("button", { name: /Waiting Infralink NETA completion/i }),
    );
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/eps-test-execution?status=Complete%2C%20Waiting%20Infralink%20NETA%20Completion",
    );
  });

  it("opens a PDM action detail over Overview without changing routes", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/overview"]}>
        <NetaReportManifestProvider manifest={null}>
          <OverviewPage data={overviewData()} />
          <LocationProbe />
        </NetaReportManifestProvider>
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole("cell", { name: "IAD06-PDM-E6-220-01-MDB" }),
    );
    expect(screen.getByText("Equipment Under This PDM")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/overview");
  });
});
