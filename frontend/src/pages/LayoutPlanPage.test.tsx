import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NetaReportManifestProvider } from "../contexts/NetaReportManifestContext";
import { InfralinkEquipmentLinksProvider } from "../contexts/InfralinkEquipmentLinksContext";
import { CxalloyEquipmentLinksProvider } from "../contexts/CxalloyEquipmentLinksContext";
import { DashboardResourcesProvider } from "../contexts/DashboardResourcesContext";
import { useOperationsIdentity } from "../components/dataOperations/OperationsAuth";
import type { LayoutCableRecord, LayoutEquipmentRecord, LayoutManualCableEnergization, LayoutManualEnergization, LayoutPlanManifest } from "../types/data";
import { LAYOUT_VIEW_KEY } from "../utils/layoutIsometricUtils";
import * as isometricUtils from "../utils/layoutIsometricUtils";
import { fetchJson } from "../utils/dataLoaders";
import * as automationApi from "../utils/automationApi";
import { LAYOUT_OVERRIDES_KEY, readLayoutOverrides, visibleLayoutEquipment } from "../utils/layoutPlanUtils";
import { LayoutPlanPage } from "./LayoutPlanPage";

vi.mock("../utils/dataLoaders", () => ({ fetchJson: vi.fn() }));
vi.mock("../components/dataOperations/OperationsAuth", () => ({ useOperationsIdentity: vi.fn() }));
const fetchMock = vi.mocked(fetchJson);

async function expandLayoutControls() {
  fireEvent.click(await screen.findByRole("button", { name: "Layout controls" }));
}

function device(label: string, values: Partial<LayoutEquipmentRecord> = {}): LayoutEquipmentRecord {
  return {
    annotation_id: label, equipment_key: label, label,
    rect: { x: label === "EQ-1" ? 100 : 10, y: 20, width: 30, height: 20 },
    fixed: false, source_floor_id: "first", match_status: "matched",
    matched_equipment_id: `IAD06-${label}`, candidate_equipment_ids: [`IAD06-${label}`],
    energized_completed_at: null, system_element_status: "L3", ...values,
  };
}
function dataset(): LayoutPlanManifest {
  return {
    generated_at: "2026-10-14", selected_input_files: {}, diagnostics: [],
    floors: [
      { floor_id: "first", label: "First Floor", file_name: "first.pdf", page_number: 1, width: 100, height: 100,
        equipment: [device("EQ-1", { energized_completed_at: "2026-10-14T08:00:00" }), device("EQ-UNKNOWN", { match_status: "ambiguous" })] },
      { floor_id: "second", label: "Second Floor", file_name: "second.pdf", page_number: 1, width: 100, height: 100,
        equipment: [device("EQ-2", { source_floor_id: "second" }), device("EQ-FIX", { annotation_id: "duplicate-fixed", source_floor_id: "second" })] },
    ],
    fixed_equipment: [device("EQ-FIX", { fixed: true })],
  };
}
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(LAYOUT_VIEW_KEY, "plan");
  vi.clearAllMocks();
  fetchMock.mockResolvedValue(dataset());
  vi.mocked(useOperationsIdentity).mockReturnValue(null);
});

describe("shared Layout energization", () => {
  const record: LayoutManualEnergization = {
    equipment_id: "IAD06-EQ-FIX", energized: true, revision: 1,
    updated_at: "2026-11-24T19:00:00Z", updated_by: "local_operator",
  };

  afterEach(() => vi.restoreAllMocks());

  it("lets the local operator confirm and revoke a shared status immediately", async () => {
    vi.mocked(useOperationsIdentity).mockReturnValue("local_operator");
    vi.spyOn(automationApi, "getLayoutEnergizations").mockResolvedValue({ records: [] });
    const save = vi.spyOn(automationApi, "saveLayoutEnergization").mockResolvedValueOnce(record)
      .mockResolvedValueOnce({ ...record, energized: false, revision: 2 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energizeToday", "EQ-1": "energizeToday" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);

    await user.click(await screen.findByRole("button", { name: "EQ-UNKNOWN: Unknown" }));
    const inspector = within(screen.getByRole("complementary"));
    expect(inspector.queryByRole("button", { name: "Energized" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Energize today" }));
    const energized = inspector.getByRole("button", { name: "Energized" });
    await waitFor(() => expect(energized).toBeEnabled());
    expect(inspector.getByRole("button", { name: "Energize today" }).nextElementSibling).toBe(energized);
    await user.click(energized);
    expect(confirm).toHaveBeenCalledWith("Confirm that IAD06-EQ-FIX is energized.");
    expect(save).not.toHaveBeenCalled();
    await user.click(energized);
    expect(save).toHaveBeenNthCalledWith(1, "IAD06-EQ-FIX", true, 0);
    expect(await screen.findByRole("img", { name: "EQ-FIX Energized lightning" })).toBeInTheDocument();
    expect(inspector.getByText("From manual energization")).toBeInTheDocument();
    expect(inspector.getByRole("button", { name: "Energize today" })).toBeDisabled();

    await user.click(inspector.getByRole("button", { name: "Revoke manual record" }));
    expect(save).toHaveBeenNthCalledWith(2, "IAD06-EQ-FIX", false, 1);
    expect(await screen.findByRole("img", { name: "EQ-FIX Energize today lightning" })).toBeInTheDocument();
  });

  it("reads the ETL snapshot in other browsers and prefers Excel while its date is present", async () => {
    vi.mocked(useOperationsIdentity).mockReturnValue("user_remote_operator");
    const live = vi.spyOn(automationApi, "getLayoutEnergizations");
    const exported = dataset();
    exported.manual_energizations = [record, { ...record, equipment_id: "IAD06-EQ-1" }];
    fetchMock.mockResolvedValue(exported);
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energizeToday" }));
    const user = userEvent.setup();
    const { rerender } = render(<LayoutPlanPage />);

    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    const inspector = within(screen.getByRole("complementary"));
    expect(inspector.getByText("From SystemElements Excel")).toBeInTheDocument();
    expect(inspector.getByText(/^Manual backup recorded/)).toBeInTheDocument();
    expect(inspector.queryByRole("button", { name: "Energized" })).not.toBeInTheDocument();
    expect(inspector.queryByRole("button", { name: "Revoke manual record" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset local statuses" }));
    expect(screen.getByRole("img", { name: "EQ-FIX Energized lightning" })).toBeInTheDocument();
    const nextExport = dataset();
    nextExport.floors[0].equipment[0].energized_completed_at = null;
    nextExport.manual_energizations = exported.manual_energizations;
    fetchMock.mockResolvedValue(nextExport);
    rerender(<LayoutPlanPage refreshKey={1} />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    expect(within(screen.getByRole("complementary")).getByText("From manual energization")).toBeInTheDocument();
    expect(live).not.toHaveBeenCalled();
  });
});

describe("2.5D Layout connections", () => {
  afterEach(() => vi.restoreAllMocks());

  it("starts with Layout controls collapsed and preserves cable visibility when toggled", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const toggle = await screen.findByRole("button", { name: "Layout controls" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox", { name: "Floor" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Map tool" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cable connections/ })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "All floors equipment layout" })).toBeVisible();
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: "Floor" })).toHaveValue("all-floors");
    await user.click(screen.getByRole("button", { name: /^Cable connections/ }));
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Cable connections/ })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole("button", { name: /^Cable connections/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows each equipment and cable's own System Elements editor", async () => {
    const manifest = isometricDataset();
    manifest.floors[0].equipment[0].updated_by = "Equipment Editor";
    manifest.cables![0].updated_by = "Cable Editor";
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByLabelText("System Elements update")).toHaveTextContent("Equipment Editor");
    await user.click(container.querySelector("[data-cable-route]")!);
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Cable Editor");
  });

  it("draws MV ducts below equipment and keeps their inspector and visibility controls", async () => {
    const manifest = isometricDataset();
    manifest.cables![0].equipment_type = "Feeder Cable - MV";
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const duct = container.querySelector('[data-cable-route="underground"]')!;
    expect(duct.closest('[data-layout-layer="underground-cables"]')).toBeInTheDocument();
    const equipment = container.querySelector('[data-layout-layer="equipment"]')!;
    expect(duct.compareDocumentPosition(equipment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(duct.querySelector('[data-cable-state]')).toHaveAttribute("stroke-linejoin", "miter");
    await user.click(duct);
    expect(screen.getByLabelText("Cable details")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    expect(container.querySelector('[data-cable-route="underground"]')).not.toBeInTheDocument();
  });

  it.each(["plan", "isometric"])("keeps multiple selections while switching between box selection and panning in %s", async (view) => {
    isometricDataset();
    localStorage.setItem(LAYOUT_VIEW_KEY, view);
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const first = await screen.findByRole("button", { name: "EQ-1: Energized" });
    const fixed = screen.getByRole("button", { name: "EQ-FIX: Not Energized" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    await user.click(first);
    await user.click(fixed);
    async function drag(target: Element, button: "MouseLeft" | "MouseMiddle" = "MouseLeft") {
      const camera = map.getAttribute("viewBox");
      await user.pointer([
        { target, keys: `[${button}>]`, coords: { clientX: 200, clientY: 150 } },
        { target, coords: { clientX: 250, clientY: 180 } },
        { target, keys: `[/${button}]`, coords: { clientX: 250, clientY: 180 } },
      ]);
      expect(map.getAttribute("viewBox")).not.toBe(camera);
      expect(screen.getByRole("status")).toHaveTextContent("2 selected");
      expect(first).toHaveAttribute("aria-pressed", "true");
      expect(fixed).toHaveAttribute("aria-pressed", "true");
      expect(container.querySelector('[data-layout-layer="selection"] rect')).not.toBeInTheDocument();
    }
    await drag(first);
    await user.click(screen.getByRole("button", { name: "Box select" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    await drag(map, "MouseMiddle");
    expect(screen.getByRole("button", { name: "Box select" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Pan" }));
    expect(screen.getByRole("button", { name: "Pan" })).toHaveAttribute("aria-pressed", "true");
    await drag(map);
    await user.click(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" }));
    expect(screen.getByRole("status")).toHaveTextContent("3 selected");
    await user.click(screen.getByRole("button", { name: "Box select" }));
    await user.click(screen.getByRole("button", { name: "Box select" }));
    expect(screen.getByRole("status")).toHaveTextContent("3 selected");
  });

  it("toggles multiple devices and highlights only their direct neighbors and cables", async () => {
    const manifest = isometricDataset();
    manifest.floors[0].equipment.push(device("EQ-3"), device("EQ-4"), device("EQ-ISOLATED"));
    manifest.cables!.push(
      cable({ cable_id: "FDR-NEIGHBOR", source_equipment_key: "EQ-FIX", target_equipment_key: "EQ-3" }),
      cable({ cable_id: "FDR-SEPARATE", source_equipment_key: "EQ-UNKNOWN", target_equipment_key: "EQ-4" }),
    );
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const first = await screen.findByRole("button", { name: "EQ-1: Energized" });
    const row = (key: string) => container.querySelector(`[data-equipment-key="${key}"]`)!;
    const route = (id: string) => container.querySelector(`[data-cable-id="${id}"]`)!;
    const map = screen.getByRole("img", { name: "All floors equipment layout" });
    const camera = map.getAttribute("viewBox");
    await user.click(first);
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");
    for (const key of ["EQ-1", "EQ-FIX", "EQ-2"]) expect(row(key)).toHaveAttribute("opacity", "1");
    for (const key of ["EQ-UNKNOWN", "EQ-3", "EQ-4", "EQ-ISOLATED"]) expect(row(key)).toHaveAttribute("opacity", "0.2");
    expect(route("FDR-NEIGHBOR")).toHaveAttribute("opacity", "0.1");
    await user.click(row("EQ-UNKNOWN"));
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(row("EQ-UNKNOWN")).toHaveAttribute("aria-pressed", "true");
    expect(row("EQ-4")).toHaveAttribute("opacity", "1");
    expect(route("FDR-SEPARATE")).toHaveAttribute("opacity", "1");
    expect(row("EQ-3")).toHaveAttribute("opacity", "0.2");
    expect(route("FDR-NEIGHBOR")).toHaveAttribute("opacity", "0.1");
    await user.click(first);
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");
    expect(first).toHaveAttribute("aria-pressed", "false");
    expect(row("EQ-FIX")).toHaveAttribute("opacity", "0.2");
    await user.click(row("EQ-ISOLATED"));
    expect(row("EQ-ISOLATED")).toHaveAttribute("opacity", "1");
    await user.click(screen.getByRole("button", { name: "Deselect EQ-UNKNOWN" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");
    for (const route of container.querySelectorAll("[data-cable-id]")) expect(route).toHaveAttribute("opacity", "0.1");
    expect(map).toHaveAttribute("viewBox", camera);
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
    expect(row("EQ-3")).toHaveAttribute("opacity", "1");
    expect(route("FDR-NEIGHBOR")).toHaveAttribute("opacity", "0.85");
    expect(screen.queryByRole("button", { name: "Zoom to device" })).not.toBeInTheDocument();
  });

  it("uses the same direct-connection focus for keyboard and box-mode selections", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const first = await screen.findByRole("button", { name: "EQ-1: Energized" });
    const unknown = screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" });
    fireEvent.keyDown(first, { key: "Enter" });
    fireEvent.keyDown(unknown, { key: " " });
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    fireEvent.keyDown(first, { key: "Enter" });
    expect(first).toHaveAttribute("opacity", "0.2");
    expect(container.querySelector("[data-cable-id]")).toHaveAttribute("opacity", "0.1");
    await user.click(screen.getByRole("button", { name: "Box select" }));
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    expect(first).toHaveAttribute("opacity", "1");
    expect(unknown).toHaveAttribute("opacity", "1");
    expect(unknown).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: "EQ-2: Not Energized" })).toHaveAttribute("opacity", "0.2");
    expect(container.querySelector('[data-cable-id="FDR-IAD06-EQ-1-IAD06-EQ-2"]')).toHaveAttribute("opacity", "0.1");
    expect(container.querySelector('[data-cable-id="FDR-IAD06-EQ-1-IAD06-EQ-FIX"]')).toHaveAttribute("opacity", "1");
    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
    expect(unknown).toHaveAttribute("opacity", "1");
  });

  it("adds searched devices without dimming other selected branches", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    await user.type(screen.getByLabelText("Find equipment"), "EQ-UNKNOWN");
    await user.click(screen.getByRole("option", { name: /^EQ-UNKNOWN/ }));
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" })).toHaveAttribute("aria-pressed", "true");
    for (const route of container.querySelectorAll("[data-cable-id]")) expect(route).toHaveAttribute("opacity", "1");
    await user.click(screen.getByRole("button", { name: "Clear focus" }));
    expect(screen.getByLabelText("Find equipment")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
  });

  it("highlights connections after a box drag and retains normal selections across view switches", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    await user.click(screen.getByRole("button", { name: "Box select" }));
    await user.pointer([
      { target: map, keys: "[MouseLeft>]", coords: { clientX: 0, clientY: 0 } },
      { target: map, coords: { clientX: 600, clientY: 400 } },
      { target: map, keys: "[/MouseLeft]", coords: { clientX: 600, clientY: 400 } },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("4 selected");
    for (const route of container.querySelectorAll("[data-cable-id]")) expect(route).toHaveAttribute("opacity", "1");
    await user.click(screen.getByRole("button", { name: "Box select" }));
    expect(screen.getByRole("status")).toHaveTextContent("4 selected");
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" })).toHaveAttribute("opacity", "0.2");
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
  });

  it("keeps an individually selected shared-trunk cable above overlapping sibling routes", async () => {
    const manifest = isometricDataset();
    manifest.floors[1].equipment.push(device("EQ-3", { source_floor_id: "second", rect: { x: 55, y: 20, width: 10, height: 8 } }));
    manifest.cables!.push(cable({ cable_id: "FDR-IAD06-EQ-1-IAD06-EQ-3", target_equipment_key: "EQ-3" }));
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await screen.findByRole("img", { name: "All floors equipment layout" });
    const siblings = container.querySelectorAll('[data-cable-hub="EQ-1"]');
    expect(siblings).toHaveLength(2);
    const id = manifest.cables![1].cable_id;
    await user.click(container.querySelector(`[data-cable-id="${id}"]`)!);
    expect(screen.getByLabelText("Cable details")).toHaveTextContent(id);
    expect(container.querySelector('[data-layout-layer="cables"]')!.lastElementChild).toHaveAttribute("data-cable-id", id);
    expect(container.querySelectorAll('[data-cable-hub="EQ-1"]')).toHaveLength(2);
    const sceneLayers = [...container.querySelector('[data-layout-scene]')!.children].map((element) => element.getAttribute("data-layout-layer"));
    expect(sceneLayers.indexOf("floor-grounds")).toBeLessThan(sceneLayers.indexOf("equipment"));
  });

  it("draws direct elevated outdoor feeds above devices and raises the selected feeder for tracing", async () => {
    const manifest = isometricDataset();
    const id = "FDR-IAD06-EQ-FIX-IAD06-EQ-2";
    manifest.cables!.push(cable({ cable_id: id, source_equipment_key: "EQ-FIX", target_equipment_key: "EQ-2" }));
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("img", { name: "All floors equipment layout" });
    const feeder = () => container.querySelector(`[data-cable-id="${id}"]`)!;
    expect(feeder()).toHaveAttribute("data-cable-route", "arc");
    expect(feeder().closest("[data-layout-layer]")).toHaveAttribute("data-layout-layer", "shared-feed-cables");
    const layers = [...container.querySelector("[data-layout-scene]")!.children].map((element) => element.getAttribute("data-layout-layer"));
    expect(layers.indexOf("equipment")).toBeLessThan(layers.indexOf("shared-feed-cables"));
    expect(layers.indexOf("shared-feed-cables")).toBeLessThan(layers.indexOf("cables"));
    await user.click(feeder());
    expect(screen.getByLabelText("Cable details")).toHaveTextContent(id);
    expect(feeder().closest("[data-layout-layer]")).toHaveAttribute("data-layout-layer", "cables");
    await user.click(screen.getByRole("button", { name: "Clear focus" }));
    expect(feeder().closest("[data-layout-layer]")).toHaveAttribute("data-layout-layer", "shared-feed-cables");
  });

  it("retains combined and single-floor choices across 2D/2.5D switches", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const floor = await screen.findByLabelText("Floor");
    expect(floor).toHaveValue("all-floors");
    expect(container.querySelectorAll("[data-layout-floor]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-layout-ground]")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(floor).toHaveValue("first");
    expect(container.querySelectorAll("[data-layout-ground]")).toHaveLength(0);
    expect(within(floor).queryByRole("option", { name: "All floors" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(floor).toHaveValue("all-floors");
    await user.selectOptions(floor, "second");
    expect(container.querySelectorAll("[data-layout-floor]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-layout-ground]")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(floor).toHaveValue("second");
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(floor).toHaveValue("second");
    await user.selectOptions(floor, "all-floors");
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(floor).toHaveValue("second");
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(floor).toHaveValue("all-floors");
  });

  it("keeps equipment searches in the combined scene and opens cross-floor cables from a single floor", async () => {
    const manifest = isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const search = await screen.findByLabelText("Find equipment");
    await user.type(search, "EQ-2");
    await user.click(screen.getByRole("option", { name: /^EQ-2/ }));
    expect(screen.getByLabelText("Floor")).toHaveValue("all-floors");
    const map = screen.getByRole("img", { name: "All floors equipment layout" });
    const before = map.getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "Zoom to device" }));
    expect(map.getAttribute("viewBox")).not.toBe(before);
    await user.selectOptions(screen.getByLabelText("Floor"), "first");
    await user.clear(search);
    await user.type(search, manifest.cables![1].cable_id);
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Floor")).toHaveValue("all-floors");
    expect(screen.getByRole("button", { name: "Zoom to connection" })).toBeEnabled();
    expect(container.querySelector('[data-cable-kind="cross-floor"]')).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zoom to connection" }));
    expect(screen.getByRole("img", { name: "All floors equipment layout" }).getAttribute("viewBox")).not.toBe(before);
  });

  it.each(["plan", "isometric"])("finds cables across floors and unresolved cables in %s view", async (view) => {
    const manifest = isometricDataset();
    localStorage.setItem(LAYOUT_VIEW_KEY, view);
    manifest.cables!.push(cable({ cable_id: "FD-UNRESOLVED", target_equipment_key: null, connection_status: "unresolved" }));
    const cableId = "FDR-IAD06-EQ-FIX-IAD06-EQ-2";
    manifest.cables!.push(cable({ cable_id: cableId, source_equipment_key: "EQ-FIX", target_equipment_key: "EQ-2" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const search = await screen.findByLabelText("Find equipment");
    await user.type(search, cableId.toLowerCase());
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent(cableId);
    expect(screen.getByLabelText("Floor")).toHaveValue(view === "isometric" ? "all-floors" : "second");
    expect(screen.getByRole("button", { name: "Zoom to connection" })).toBeEnabled();
    await user.clear(search);
    await user.type(search, "fd-unresolved");
    await user.click(screen.getByRole("option", { name: /FD-UNRESOLVED/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Connection is not drawn");
    expect(screen.getByRole("button", { name: "Zoom to connection" })).toBeDisabled();
    expect(screen.queryByLabelText("Cable energization")).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "FDR-IAD06-EQ-1-IAD06-EQ-2");
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Cable energization")).toHaveTextContent("EQ-1: Energized");
    expect(screen.getByLabelText("Cable energization")).toHaveTextContent("EQ-2: Not Energized");
  });

  it.each([true, false])("keeps the 2D cable diagnostic for repeated placements of the same asset (%s)", async (sameAsset) => {
    const manifest = isometricDataset();
    localStorage.setItem(LAYOUT_VIEW_KEY, "plan");
    manifest.floors[1].equipment.push(device("EQ-2", { annotation_id: "second-placement", source_floor_id: "second",
      matched_equipment_id: sameAsset ? "IAD06-EQ-2" : "IAD06-DIFFERENT" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const search = await screen.findByLabelText("Find equipment");
    await user.type(search, "FDR-IAD06-EQ-1-IAD06-EQ-2");
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Connection is not drawn");
    if (sameAsset) expect(screen.getByLabelText("Cable energization")).toHaveTextContent("EQ-2: Not Energized");
    else expect(screen.queryByLabelText("Cable energization")).not.toBeInTheDocument();
  });

  it("loads all Excel IDs only on search, shows unplaced details and clears them with Global view", async () => {
    localStorage.removeItem(LAYOUT_VIEW_KEY);
    const user = userEvent.setup();
    const loadResources = vi.fn().mockResolvedValue(undefined);
    render(<DashboardResourcesProvider value={{ loadResources, resourceStatus: { equipment: "loaded" } }}>
      <LayoutPlanPage equipment={[
        { equipment_id: "IAD06-TERM-1", equipment_type: "Termination", neta_complete: true },
        { equipment_id: "IAD06-INV6-01", test_tracking_required: false },
      ]} />
    </DashboardResourcesProvider>);
    await expandLayoutControls();
    const search = await screen.findByLabelText("Find equipment");
    expect(loadResources).not.toHaveBeenCalled();
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const before = map.getAttribute("viewBox");
    await user.type(search, "term-1");
    expect(loadResources).toHaveBeenCalledWith(["equipment"]);
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Excel equipment details" })).toHaveTextContent("IAD06-TERM-1");
    expect(screen.getByRole("region", { name: "Excel equipment details" })).toHaveTextContent("Not placed on layout");
    expect(screen.getByText("Data quality: NETA complete but report is missing.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Energize today" })).not.toBeInTheDocument();
    expect(map).toHaveAttribute("viewBox", before);
    await user.click(screen.getByRole("button", { name: "Global view" }));
    expect(screen.queryByRole("region", { name: "Excel equipment details" })).not.toBeInTheDocument();
    await user.type(search, "inv6-01");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Excel equipment details" })).toHaveTextContent("IAD06-INV6-01");
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.queryByRole("region", { name: "Excel equipment details" })).not.toBeInTheDocument();
  });

  it("reloads its independent manifest after dashboard ETL invalidation", async () => {
    const { rerender } = render(<LayoutPlanPage refreshKey={0} />);
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const updated = dataset();
    updated.floors[0].equipment[0].energized_completed_at = null;
    fetchMock.mockResolvedValue(updated);
    rerender(<LayoutPlanPage refreshKey={1} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "EQ-1: Not Energized" })).toBeInTheDocument();
  });
  it("opens the selected equipment and cable's own Infralink record", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<InfralinkEquipmentLinksProvider records={[
      { equipment_id: "IAD06-EQ-1", infralink_id: "101" },
      { equipment_id: "FDR-IAD06-EQ-1-IAD06-EQ-FIX", infralink_id: "202" },
    ]}><CxalloyEquipmentLinksProvider records={[
      { equipment_id: "IAD06-EQ-1", project_id: "49402", cxalloy_id: "77", cxalloy_name: "EQ-1" },
      { equipment_id: "FDR-IAD06-EQ-1-IAD06-EQ-FIX", project_id: "49402", cxalloy_id: "78", cxalloy_name: "FDR-IAD06-EQ-1-IAD06-EQ-FIX" },
    ]}><LayoutPlanPage /></CxalloyEquipmentLinksProvider></InfralinkEquipmentLinksProvider>);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByRole("link", { name: "Open in Infralink" })).toHaveAttribute("href", "https://jc2.mcdean.com/#:DeviceFullPage;viewModelId=101");
    expect(screen.getByRole("link", { name: "Open in CxAlloy" })).toHaveAttribute("href", "https://tq.cxalloy.com/project/49402/equipment/77");
    await user.click(screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ }));
    expect(within(screen.getByLabelText("Cable details")).getByRole("link", { name: "Open in Infralink" })).toHaveAttribute("href", "https://jc2.mcdean.com/#:DeviceFullPage;viewModelId=202");
    expect(within(screen.getByLabelText("Cable details")).getByRole("link", { name: "Open in CxAlloy" })).toHaveAttribute("href", "https://tq.cxalloy.com/project/49402/equipment/78");
  });
  it("shows equal enlarged breathing lightning without warning triangles for planned and energized devices of different sizes", async () => {
    localStorage.removeItem(LAYOUT_VIEW_KEY);
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energizeToday" }));
    const manifest = dataset();
    manifest.fixed_equipment[0].rect = { x: 10, y: 20, width: 5, height: 8 };
    fetchMock.mockResolvedValue(manifest);
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    const energized = await screen.findByRole("img", { name: "EQ-1 Energized lightning" });
    const planned = screen.getByRole("img", { name: "EQ-FIX Energize today lightning" });
    for (const icon of [energized, planned]) {
      expect(icon).toHaveAttribute("width", "9");
      expect(icon).toHaveAttribute("height", "9");
      expect(icon).toHaveClass("animate-energisation-breathe");
      expect(icon).toHaveAttribute("x", "0");
      expect(icon).toHaveAttribute("y", "0");
    }
    expect(container.querySelector(".lucide-triangle, .lucide-triangle-alert")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Find equipment"), "EQ-UNKNOWN");
    expect(energized.closest("[data-lightning-key]")).toHaveAttribute("opacity", "0.75");
    expect(planned.closest("[data-lightning-key]")).toHaveAttribute("opacity", "0.75");
    await user.clear(screen.getByLabelText("Find equipment"));
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Energize today" }));
    expect(screen.getByLabelText("Electrical hazard warning")).toHaveTextContent("Scheduled to energize today; confirmation pending.");
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByLabelText("Electrical hazard warning")).toHaveTextContent("Energized equipment.");
    await user.click(screen.getByRole("button", { name: "Reset local statuses" }));
    expect(screen.queryByRole("img", { name: "EQ-FIX Energize today lightning" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "EQ-1 Energized lightning" })).toBeInTheDocument();
  });
  function cable(values: Partial<LayoutCableRecord> = {}): LayoutCableRecord {
    return { cable_id: "FDR-IAD06-EQ-1-IAD06-EQ-FIX", equipment_type: "Feeder Cable - LV",
      source_equipment_key: "EQ-1", target_equipment_key: "EQ-FIX", connection_status: "resolved",
      system_element_status: "Installation Complete", neta_complete: false, neta_test_report: null,
      mv_daily_test_status: null, mv_daily_test_date: null, ...values };
  }
  function isometricDataset() {
    localStorage.removeItem(LAYOUT_VIEW_KEY);
    const manifest = dataset();
    manifest.cables = [cable(), cable({ cable_id: "FDR-IAD06-EQ-1-IAD06-EQ-2", target_equipment_key: "EQ-2" })];
    fetchMock.mockResolvedValue(manifest);
    return manifest;
  }

  it.each([false, true])("filters the map to energized cables and restores the other routes when toggled off (%s)", async (hasEnergizedCable) => {
    const manifest = isometricDataset();
    if (hasEnergizedCable) manifest.floors[1].equipment[0].energized_completed_at = "2026-10-14T09:00:00";
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();

    const filter = await screen.findByRole("button", { name: "Energized cable" });
    expect(filter).toHaveTextContent(hasEnergizedCable ? "1" : "0");
    await user.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    expect(Boolean(screen.queryByRole("button", { name: /^FDR-IAD06-EQ-1-IAD06-EQ-2:/ }))).toBe(hasEnergizedCable);
    expect(screen.queryByRole("button", { name: /^FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ })).not.toBeInTheDocument();
    await user.click(filter);
    expect(screen.getByRole("button", { name: /^FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ })).toBeInTheDocument();
  });

  it("confirms a single route with one energized endpoint and preserves the last save across failures and reloads", async () => {
    const manifest = isometricDataset();
    const cableId = manifest.cables![0].cable_id;
    const record: LayoutManualCableEnergization = {
      cable_id: cableId, energized: true, revision: 1,
      updated_at: "2026-11-24T19:00:00Z", updated_by: "local_operator",
    };
    const revoked = { ...record, energized: false, revision: 2 };
    vi.mocked(useOperationsIdentity).mockReturnValue("local_operator");
    const live = vi.spyOn(automationApi, "getLayoutEnergizations").mockResolvedValueOnce({ records: [] })
      .mockResolvedValueOnce({ records: [record] }).mockResolvedValueOnce({ records: [revoked] });
    const save = vi.spyOn(automationApi, "saveLayoutCableEnergization").mockResolvedValueOnce(record)
      .mockRejectedValueOnce(new Error("Unable to save local records."))
      .mockRejectedValueOnce(new automationApi.AutomationApiError("This record has changed.", 409));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const user = userEvent.setup();
    const route = () => screen.getByRole("button", { name: new RegExp(`^${cableId}:`) });
    const details = () => within(screen.getByLabelText("Cable details"));
    const { unmount } = render(<LayoutPlanPage />);
    await expandLayoutControls();

    await user.click(await screen.findByRole("button", { name: `${cableId}: Testing Not Confirmed` }));
    const mark = details().getByRole("button", { name: "Confirm cable energized" });
    await waitFor(() => expect(mark).toBeEnabled());
    await user.click(mark);
    expect(save).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(`Confirm that cable ${cableId} from EQ-1 to EQ-FIX is energized.`);
    await user.click(mark);
    expect(save).toHaveBeenCalledWith(cableId, true, 0);
    expect(await details().findByText("From manual cable energization")).toBeInTheDocument();
    expect(route().querySelector("[data-cable-state]")).toHaveAttribute("stroke", "#b91c1c");
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" })).toBeInTheDocument();
    const filter = screen.getByRole("button", { name: "Energized cable" });
    await user.click(filter);
    expect(route()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^FDR-IAD06-EQ-1-IAD06-EQ-2:/ })).not.toBeInTheDocument();

    unmount();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(within(screen.getByLabelText("Connected cable list")).getByRole("button", { name: new RegExp(cableId) }));
    expect(details().getByText("From manual cable energization")).toBeInTheDocument();
    const revoke = details().getByRole("button", { name: "Revoke manual record" });
    await user.click(revoke);
    expect(save).toHaveBeenLastCalledWith(cableId, false, 1);
    expect(await details().findByRole("alert")).toHaveTextContent("Unable to save local records.");
    expect(route().querySelector("[data-cable-state]")).toHaveAttribute("stroke", "#b91c1c");
    await user.click(revoke);
    expect(await details().findByRole("alert")).toHaveTextContent("This record has changed.");
    expect(live).toHaveBeenCalledTimes(3);
    expect(await details().findByRole("button", { name: "Confirm cable energized" })).toBeEnabled();
    expect(route().querySelector("[data-cable-state]")).toHaveAttribute("stroke-dasharray", "5 4");
  });

  it("gives remote viewers cable details without accessing the local records API", async () => {
    const manifest = isometricDataset();
    const cableId = manifest.cables![0].cable_id;
    vi.mocked(useOperationsIdentity).mockReturnValue("remote_operator");
    const live = vi.spyOn(automationApi, "getLayoutEnergizations");
    const user = userEvent.setup();
    render(<LayoutPlanPage />);

    await user.click(await screen.findByRole("button", { name: `${cableId}: Testing Not Confirmed` }));
    const details = within(screen.getByLabelText("Cable details"));
    expect(details.queryByRole("button", { name: /manual record|confirm cable/i })).not.toBeInTheDocument();
    expect(live).not.toHaveBeenCalled();
  });

  it("reloads published cable evidence and recalculates a revoked route from the viewer's statuses", async () => {
    const manifest = isometricDataset();
    const cableId = manifest.cables![0].cable_id;
    const record: LayoutManualCableEnergization = {
      cable_id: cableId, energized: true, revision: 1,
      updated_at: "2026-11-24T19:00:00Z", updated_by: "local_operator",
    };
    const live = vi.spyOn(automationApi, "getLayoutEnergizations");
    const user = userEvent.setup();
    const { rerender } = render(<LayoutPlanPage />);
    const name = new RegExp(`^${cableId}:`);
    const stroke = () => screen.getByRole("button", { name }).querySelector("[data-cable-state]");
    const details = () => within(screen.getByLabelText("Cable details"));

    await screen.findByRole("button", { name });
    expect(stroke()).toHaveAttribute("stroke-dasharray", "5 4");

    fetchMock.mockResolvedValue({ ...manifest, manual_cable_energizations: [record] });
    rerender(<LayoutPlanPage refreshKey={1} />);
    await waitFor(() => expect(stroke()).toHaveAttribute("stroke", "#b91c1c"));
    expect(stroke()).not.toHaveAttribute("stroke-dasharray");
    await user.click(screen.getByRole("button", { name }));
    expect(details().getByText("From manual cable energization")).toBeInTheDocument();
    expect(details().queryByRole("button", { name: /manual record|confirm cable/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    fetchMock.mockResolvedValue({ ...manifest, manual_cable_energizations: [] });
    rerender(<LayoutPlanPage refreshKey={2} />);
    await user.click(await screen.findByRole("button", { name }));
    expect(stroke()).toHaveAttribute("stroke", "#b91c1c");
    expect(details().getByText("From both endpoint statuses")).toBeInTheDocument();
    expect(details().queryByText("From manual cable energization")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset local statuses" }));
    expect(stroke()).toHaveAttribute("stroke-dasharray", "5 4");
    expect(live).not.toHaveBeenCalled();
  });

  it.each(["duplicate ID", "ambiguous status", "unresolved status", "blank endpoint"])(
    "shows diagnostics and disallows manual cable edits for a %s", async (problem) => {
      const manifest = isometricDataset();
      localStorage.setItem(LAYOUT_VIEW_KEY, "plan");
      const target = manifest.cables![0];
      switch (problem) {
        case "duplicate ID": manifest.cables!.push({ ...target }); break;
        case "ambiguous status": target.connection_status = "ambiguous_cable_id"; break;
        case "unresolved status": target.connection_status = "endpoint_equipment_not_found"; break;
        case "blank endpoint": target.target_equipment_key = ""; break;
      }
      vi.mocked(useOperationsIdentity).mockReturnValue("local_operator");
      vi.spyOn(automationApi, "getLayoutEnergizations").mockResolvedValue({ records: [] });
      const user = userEvent.setup();
      render(<LayoutPlanPage />);

      const search = await screen.findByLabelText("Find equipment");
      await user.type(search, target.cable_id);
      await user.keyboard("{Enter}");
      const details = within(screen.getByLabelText("Cable details"));
      expect(details.getByText(target.cable_id)).toBeInTheDocument();
      expect(details.queryByRole("button", { name: "Confirm cable energized" })).not.toBeInTheDocument();
      if (problem === "duplicate ID") expect(details.getByText("Ambiguous cable ID.")).toBeInTheDocument();
      else expect(details.getByText(/Connection is not drawn/)).toBeInTheDocument();
    },
  );

  it.each([false, true])("revokes a cable found by ID and recalculates its style when both endpoints qualify (%s)", async (bothEndsEnergized) => {
    const manifest = isometricDataset();
    const cableId = manifest.cables![0].cable_id;
    if (bothEndsEnergized) manifest.fixed_equipment[0].energized_completed_at = "2026-10-14T09:00:00";
    const record = {
      cable_id: cableId, energized: true, revision: 1,
      updated_at: "2026-11-24T19:00:00Z", updated_by: "local_operator",
    };
    vi.mocked(useOperationsIdentity).mockReturnValue("local_operator");
    vi.spyOn(automationApi, "getLayoutEnergizations").mockResolvedValue({ records: [record] });
    const save = vi.spyOn(automationApi, "saveLayoutCableEnergization")
      .mockResolvedValue({ ...record, energized: false, revision: 2 });
    const user = userEvent.setup();
    render(<LayoutPlanPage />);

    const search = await screen.findByLabelText("Find equipment");
    await user.type(search, cableId);
    await user.keyboard("{Enter}");
    const details = within(screen.getByLabelText("Cable details"));
    await user.click(details.getByRole("button", { name: "Revoke manual record" }));
    expect(save).toHaveBeenCalledWith(cableId, false, 1);
    expect(details.queryByText("From manual cable energization")).not.toBeInTheDocument();
    expect(Boolean(details.queryByText("From both endpoint statuses"))).toBe(bothEndsEnergized);
    const route = screen.getByRole("button", { name: new RegExp(`^${cableId}:`) });
    expect(route.getAttribute("aria-label")?.includes("Energized cable")).toBe(bothEndsEnergized);
  });

  it("lets a local operator confirm a cross-floor cable found in the 2D search", async () => {
    const manifest = isometricDataset();
    const cableId = manifest.cables![1].cable_id;
    localStorage.setItem(LAYOUT_VIEW_KEY, "plan");
    vi.mocked(useOperationsIdentity).mockReturnValue("local_operator");
    vi.spyOn(automationApi, "getLayoutEnergizations").mockResolvedValue({ records: [] });
    const save = vi.spyOn(automationApi, "saveLayoutCableEnergization").mockResolvedValue({
      cable_id: cableId, energized: true, revision: 1,
      updated_at: "2026-11-24T19:00:00Z", updated_by: "local_operator",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<LayoutPlanPage />);

    const search = await screen.findByLabelText("Find equipment");
    await user.type(search, cableId);
    await user.keyboard("{Enter}");
    const details = within(screen.getByLabelText("Cable details"));
    expect(details.getByRole("button", { name: "Zoom to connection" })).toBeDisabled();
    await user.click(details.getByRole("button", { name: "Confirm cable energized" }));
    expect(save).toHaveBeenCalledWith(cableId, true, 0);
    expect(await details.findByText("From manual cable energization")).toBeInTheDocument();
  });

  it("shows energized and planned endpoints on the cable while retaining its failed test evidence", async () => {
    const manifest = isometricDataset();
    const failed = cable({ mv_daily_test_status: "failed", neta_complete: true });
    manifest.cables![0] = failed;
    manifest.floors[1].equipment[0].energized_completed_at = "2026-10-14T09:00:00";
    manifest.cables![1].system_element_status = "L3: Pre Func Testing & Startup";
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();

    await screen.findByRole("button", { name: `${failed.cable_id}: Test Failed` });
    const route = () => screen.getByRole("button", { name: new RegExp(`^${failed.cable_id}: Test Failed`) });
    const stroke = () => route().querySelector("[data-cable-state]");
    expect(stroke()).toHaveAttribute("stroke", "#dc2626");
    expect(stroke()).toHaveAttribute("stroke-dasharray", "3 3");
    const legend = screen.getByText("Energized cable");
    expect(legend.querySelector("line")).toHaveAttribute("stroke", "#b91c1c");
    expect(legend.querySelector("line")).not.toHaveAttribute("stroke-dasharray");

    const updatedRoute = () => screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-2:/ });
    expect(updatedRoute().querySelector("[data-cable-state]")).toHaveAttribute("stroke", "#b91c1c");
    expect(updatedRoute().querySelector("[data-cable-missing-report]")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    expect(stroke()).toHaveAttribute("stroke", "#b91c1c");
    expect(stroke()).not.toHaveAttribute("stroke-dasharray");
    const failedFilter = screen.getByRole("button", { name: "Test Failed" });
    expect(failedFilter).toHaveTextContent("1");
    await user.click(failedFilter);
    expect(route()).toHaveAttribute("opacity", "1");
    expect(updatedRoute()).toHaveAttribute("opacity", "0.1");
    await user.click(route());
    const details = within(screen.getByLabelText("Cable details"));
    expect(details.getByText("Energized cable")).toBeInTheDocument();
    expect(details.getByText("EQ-1: Energized")).toBeInTheDocument();
    expect(details.getByText("EQ-FIX: Energize today")).toBeInTheDocument();
    expect(details.getByText("Test Failed")).toBeInTheDocument();
    expect(details.getByText(/NETA complete but report is missing/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "EQ-FIX: Energize today" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    expect(stroke()).toHaveAttribute("stroke-dasharray", "3 3");
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toBeInTheDocument();
    expect(readLayoutOverrides()).toEqual({});
  });

  it("styles two planned ends and keeps the test style when the other end is unknown", async () => {
    const manifest = isometricDataset();
    manifest.floors[0].equipment[0].energized_completed_at = null;
    manifest.cables![1] = cable({ cable_id: "FDR-UNKNOWN", target_equipment_key: "EQ-UNKNOWN" });
    const user = userEvent.setup();
    render(<LayoutPlanPage />);

    await user.click(await screen.findByRole("button", { name: "EQ-1: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    expect(readLayoutOverrides()).toEqual({ "EQ-1": "energizeToday", "EQ-FIX": "energizeToday" });
    const unknown = screen.getByRole("button", { name: "FDR-UNKNOWN: Testing Not Confirmed" });
    expect(unknown.querySelector("[data-cable-state]")).toHaveAttribute("stroke-dasharray", "5 4");
    const planned = screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:.*Energized cable/ });
    expect(planned.querySelector("[data-cable-state]")).toHaveAttribute("stroke", "#b91c1c");
    await user.click(planned);
    const details = within(screen.getByLabelText("Cable details"));
    expect(details.getByText("EQ-1: Energize today")).toBeInTheDocument();
    expect(details.getByText("EQ-FIX: Energize today")).toBeInTheDocument();
  });


  it.each(["plan", "isometric"])("matches a standard notch with 34 small wheel events in %s view", async (view) => {
    localStorage.setItem(LAYOUT_VIEW_KEY, view);
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const readView = () => map.getAttribute("viewBox")!.split(" ").map(Number);
    const initial = readView();
    for (const direction of [-1, 1]) {
      fireEvent.wheel(map, { deltaY: direction * 100, clientX: 180, clientY: 140 });
      await waitFor(() => expect(readView()[2] / initial[2]).toBeCloseTo(Math.pow(1.16, direction), 10));
      const single = readView();
      fireEvent.click(screen.getByRole("button", { name: /^(Global view|Fit layout)$/ }));
      for (let i = 0; i < 34; i++) {
        await act(async () => {
          fireEvent.wheel(map, { deltaY: direction * 100 / 34, clientX: 180, clientY: 140 });
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
      }
      await waitFor(() => readView().forEach((value, index) => expect(value).toBeCloseTo(single[index], 8)));
      fireEvent.click(screen.getByRole("button", { name: /^(Global view|Fit layout)$/ }));
    }
    fireEvent.wheel(map, { deltaY: 0, deltaX: 100 });
    await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
    expect(readView()).toEqual(initial);
  });

  it("draws an intermediate frame for a 2.5D wheel notch before committing the viewBox", async () => {
    isometricDataset();
    const { container } = render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const layer = container.querySelector<HTMLElement>("[data-layout-pan]")!;
    const initial = map.getAttribute("viewBox");
    fireEvent.wheel(map, { deltaY: -100, clientX: 180, clientY: 140 });
    const onset = Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1]);
    expect(onset).toBeGreaterThan(1);
    expect(onset).toBeLessThan(1.16);
    await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
    const scale = Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1]);
    expect(scale).toBeGreaterThan(onset);
    expect(scale).toBeLessThan(1.16);
    expect(map.getAttribute("viewBox")).toBe(initial);
    await waitFor(() => expect(map.getAttribute("viewBox")).not.toBe(initial));
    expect(layer.style.transform).toBe("");
  });

  it("keeps inspected equipment geometry stable until the zoom drawing commits", async () => {
    isometricDataset();
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const device = map.querySelector("[data-annotation-id]")!;
    fireEvent.focus(device);
    expect(device).toHaveAttribute("aria-describedby", "layout-equipment-tooltip");
    fireEvent.wheel(map, { deltaY: -100, clientX: 180, clientY: 140 });
    fireEvent.blur(device);
    expect(device).toHaveAttribute("aria-describedby", "layout-equipment-tooltip");
    await waitFor(() => expect(device).not.toHaveAttribute("aria-describedby"));
  });

  it("keeps two spaced mouse wheel notches on one preview before redrawing", async () => {
    isometricDataset();
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const initial = map.getAttribute("viewBox");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    try {
      const wheel = () => fireEvent.wheel(map, { deltaY: -100, clientX: 180, clientY: 140 });
      wheel();
      act(() => vi.advanceTimersByTime(112));
      expect(map).toHaveAttribute("viewBox", initial);
      wheel();
      act(() => vi.advanceTimersByTime(112));
      expect(map).toHaveAttribute("viewBox", initial);
      act(() => vi.advanceTimersByTime(64));
      expect(Number(map.getAttribute("viewBox")!.split(" ")[2])).toBeCloseTo(Number(initial!.split(" ")[2]) / 1.16 ** 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pans a pending 2.5D zoom preview without committing an intermediate viewBox", async () => {
    isometricDataset();
    const { container } = render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const layer = container.querySelector<HTMLElement>("[data-layout-pan]")!;
    const pointer = (type: string, x: number) => fireEvent(map,
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: 200 }));
    const initial = map.getAttribute("viewBox")!;
    fireEvent.wheel(map, { deltaY: -100, clientX: 300, clientY: 200 });
    await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
    const shown = Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1]);
    pointer("pointerdown", 300);
    pointer("pointermove", 340);
    expect(map).toHaveAttribute("viewBox", initial);
    expect(Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1])).toBeCloseTo(shown);
    pointer("pointerup", 340);
    expect(Number(map.getAttribute("viewBox")!.split(" ")[2]) / Number(initial.split(" ")[2])).toBeCloseTo(1 / shown);
    expect(layer.style.transform).toBe("");
  });

  it("rebases a rapid 2.5D zoom-out when the preview runs past its margin", async () => {
    isometricDataset();
    const { container } = render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const width = () => Number(map.getAttribute("viewBox")!.split(" ")[2]);
    const initial = width();
    fireEvent.wheel(map, { deltaY: 400, clientX: 180, clientY: 140 });
    await waitFor(() => {
      expect(width() / initial).toBeCloseTo(Math.pow(1.16, 4));
      expect(container.querySelector<HTMLElement>("[data-layout-pan]")!.style.transform).toBe("");
    });
    fireEvent.wheel(map, { deltaY: -400, clientX: 180, clientY: 140 });
    await waitFor(() => expect(width()).toBeCloseTo(initial));
  });

  it("defaults to both floors in 2.5D, draws unique endpoints, and shows cable IDs and test evidence", async () => {
    const manifest = isometricDataset();
    manifest.cables![0].system_element_status = "L3: Pre Func Testing & Startup";
    manifest.floors[0].equipment.push(device("FD-TERM-A", { equipment_type: "Termination" }),
      device("FD-CABLE", { equipment_type: "Feeder Cable - LV" }));
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    expect(await screen.findByRole("button", { name: "2.5D" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Floor")).toHaveValue("all-floors");
    expect(container.querySelectorAll("[data-device-kind]")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /FD-TERM-A|FD-CABLE/ })).not.toBeInTheDocument();
    expect(container.querySelectorAll("[data-cable-id]")).toHaveLength(2);
    expect(container.querySelector('[data-cable-state="updated"]')).toBeInTheDocument();
    expect(container.querySelector('[data-cable-state="updated"]')).toHaveAttribute("stroke", "#16a34a");
    expect(container.querySelector("[data-cable-missing-report]")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ })).toHaveAccessibleName(/no Feeder Cable ATP or NETA report is listed/);
    await user.click(screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("From: EQ-1");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("To: EQ-FIX");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Tested + Infralink Updated");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Infralink updated, but no Feeder Cable ATP or NETA report is listed.");
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByLabelText("Connected cable list")).toHaveTextContent("Report missing");
    expect(container.querySelector("[data-mv-termination]")).not.toBeInTheDocument();
  });

  it("uses EPS daily cable results even when MV daily has no entry", async () => {
    const manifest = isometricDataset();
    manifest.cables![0].eps_daily_test_status = "tested";
    manifest.cables![0].eps_daily_test_date = "2026-10-14";
    manifest.cables![0].eps_daily_report_name = "10-14.md";
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await screen.findByRole("img", { name: "All floors equipment layout" });
    expect(container.querySelector('[data-cable-state="pending"]')).toBeInTheDocument();
    expect(container.querySelector("[data-cable-missing-report]")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Tested - Infralink Update Pending");
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("EPS daily: tested · 2026-10-14 · 10-14.md");
  });

  it("treats an Infralink Feeder Cable ATP report as the primary cable test evidence", async () => {
    const manifest = isometricDataset();
    manifest.cables![0] = cable({
      cable_id: "FDR-IAD06-MDB6-01A-IAD06-ATS-TX-HTP6-01A",
      system_element_status: "Pre-Installation Complete",
      eps_daily_test_status: "tested",
      feeder_cable_atp_names: ["FDR-IAD06-MDB6-01A-IAD06-ATS-TX-HTP6-01A.pdf"],
    });
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await screen.findByRole("img", { name: "All floors equipment layout" });
    expect(container.querySelector('[data-cable-state="updated"]')).toBeInTheDocument();
    expect(container.querySelector("[data-cable-missing-report]")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /FDR-IAD06-MDB6-01A-IAD06-ATS-TX-HTP6-01A:/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("Tested + Infralink Updated");
  });

  it("opens equipment and exact-ID cable PDFs from the shared report manifest", async () => {
    const manifest = isometricDataset();
    const equipmentReport = "IAD06-EQ-1 - NETA Test Report-01.pdf";
    const gcEquipmentReport = "IAD06-EQ-1-NETA-01.pdf";
    const cableReport = "FDR-IAD06-EQ-1-IAD06-EQ-FIX.pdf";
    const atpReport = "EQ-1 Cable ATP.pdf";
    manifest.floors[0].equipment[0].neta_test_report = equipmentReport;
    manifest.cables![0].feeder_cable_atp_names = [atpReport];
    manifest.cables![0].feeder_cable_atp_files = [{ file_name: atpReport,
      relative_path: `${manifest.cables![0].cable_id}/${atpReport}`, url: "/feeder-cable-atp/eq-1.pdf" }];
    const user = userEvent.setup();
    const { container } = render(<NetaReportManifestProvider manifest={{ records: [
      { report_name: equipmentReport, url: "/neta-reports/eq-1.pdf", source_key: "downloaded" },
      { report_name: gcEquipmentReport, source_report_name: equipmentReport,
        url: "/neta-reports-gc/eq-1-renamed.pdf", source_key: "gc" },
      { report_name: cableReport, url: "/neta-reports-gc/cable.pdf", source_key: "gc" },
      { report_name: "FDR-IAD06-EQ-1-IAD06-EQ-FIX-1.pdf", url: "/neta-reports-gc/other.pdf", source_key: "gc" },
    ] }}><LayoutPlanPage /></NetaReportManifestProvider>);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByLabelText("Equipment test reports")).toHaveTextContent(gcEquipmentReport);
    expect(screen.getByLabelText("Equipment test reports")).not.toHaveTextContent(equipmentReport);
    expect(screen.getByRole("button", { name: "Energize today" }).compareDocumentPosition(
      screen.getByLabelText("Equipment test reports")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText("Equipment test reports").querySelector(".grid-cols-1")).toBeInTheDocument();
    expect(screen.getByLabelText("Connected cables")).toHaveTextContent("Feeder Cable ATP PDF");
    await user.click(screen.getByRole("button", { name: gcEquipmentReport }));
    expect(container.querySelector("iframe")).toHaveAttribute("src", "/neta-reports-gc/eq-1-renamed.pdf");
    await user.click(screen.getByRole("button", { name: "Close NETA report preview" }));
    await user.click(container.querySelector(`[data-cable-id="${manifest.cables![0].cable_id}"]`)!);
    expect(screen.getByLabelText("Feeder Cable ATP reports")).toHaveTextContent(atpReport);
    await user.click(screen.getByRole("button", { name: atpReport }));
    expect(container.querySelector("iframe")).toHaveAttribute("src", "/feeder-cable-atp/eq-1.pdf");
    await user.click(screen.getByRole("button", { name: /^Close Feeder Cable ATP preview$/ }));
    expect(screen.getByLabelText("Cable test reports")).toHaveTextContent(cableReport);
    expect(screen.getByLabelText("Cable test reports")).not.toHaveTextContent("FIX-1.pdf");
    await user.click(screen.getByRole("button", { name: cableReport }));
    expect(container.querySelector("iframe")).toHaveAttribute("src", "/neta-reports-gc/cable.pdf");
  });

  it("shows the same linked cable PDF only once", async () => {
    const manifest = isometricDataset();
    const report = `${manifest.cables![0].cable_id}.pdf`;
    manifest.cables![0].neta_test_report = report;
    manifest.cables![0].feeder_cable_atp_names = [report];
    manifest.cables![0].feeder_cable_atp_files = [
      { file_name: report, relative_path: `${manifest.cables![0].cable_id}/${report}`,
        url: `/feeder-cable-atp/${report}` },
    ];
    const user = userEvent.setup();
    const { container } = render(<NetaReportManifestProvider manifest={{ records: [
      { report_name: report, url: `/neta-reports-gc/${report}`, source_key: "gc" },
    ] }}><LayoutPlanPage /></NetaReportManifestProvider>);
    await user.click(await screen.findByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ }));
    expect(screen.getByLabelText("Feeder Cable ATP reports")).toHaveTextContent(report);
    expect(screen.queryByLabelText("Cable test reports")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: report }));
    expect(container.querySelector("iframe")).toHaveAttribute("src", `/feeder-cable-atp/${report}`);
  });

  it("traces a device's cables, treats partial as unconfirmed, and preserves missing-report problems", async () => {
    const manifest = isometricDataset();
    manifest.cables![0] = cable({ mv_daily_test_status: "failed", system_element_status: "L3: Pre Func Testing & Startup",
      neta_complete: true });
    manifest.cables![1].mv_daily_test_status = "partially_tested";
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    const list = screen.getByLabelText("Connected cables");
    expect(list).toHaveTextContent("Connected cables (2)");
    expect(list).toHaveTextContent("Test Failed");
    expect(list).toHaveTextContent("Testing Not Confirmed");
    expect(screen.queryByText("Partially Tested")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /↔ EQ-FIX/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("NETA complete but report is missing");
    await user.click(screen.getByRole("button", { name: /↔ EQ-2/ }));
    expect(screen.getByLabelText("Cable details")).not.toHaveTextContent("Connection is not drawn");
    expect(screen.getByRole("button", { name: "Zoom to connection" })).toBeEnabled();
  });

  it("counts tested, failed, and unconfirmed connected cables from the displayed test states", async () => {
    const manifest = isometricDataset();
    manifest.cables = [
      cable({ cable_id: "FDR-UPDATED", feeder_cable_atp_names: ["FDR-UPDATED.pdf"] }),
      cable({ cable_id: "FDR-PENDING", eps_daily_test_status: "tested" }),
      cable({ cable_id: "FDR-FAILED", mv_daily_test_status: "failed" }),
      cable({ cable_id: "FDR-PARTIAL", mv_daily_test_status: "partially_tested" }),
    ];
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    const list = screen.getByLabelText("Connected cables");
    expect(list).toHaveTextContent("Connected cables (4)");
    expect(screen.getByLabelText("Tested: 2")).toHaveClass("text-green-700");
    expect(screen.getByLabelText("Test failed: 1")).toHaveClass("text-red-700");
    expect(screen.getByLabelText("Testing not confirmed: 1")).toBeInTheDocument();
  });

  it("keeps the connected cable list in place while inspecting several cables", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    const list = screen.getByLabelText("Connected cable list");
    const sidebar = list.closest("aside")!;
    sidebar.scrollTop = 120;
    list.scrollTop = 40;

    await user.click(within(list).getByRole("button", { name: /EQ-FIX/ }));
    expect(screen.getByLabelText("Cable inspector")).toContainElement(screen.getByLabelText("Cable details"));
    expect(sidebar).not.toContainElement(screen.getByLabelText("Cable details"));
    expect(sidebar.scrollTop).toBe(120);
    expect(list.scrollTop).toBe(40);

    await user.click(within(list).getByRole("button", { name: /EQ-2/ }));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("FDR-IAD06-EQ-1-IAD06-EQ-2");
    expect(sidebar.scrollTop).toBe(120);
    expect(list.scrollTop).toBe(40);
    await user.click(screen.getByRole("button", { name: "Close cable details" }));
    expect(screen.queryByLabelText("Cable inspector")).not.toBeInTheDocument();
    expect(sidebar.scrollTop).toBe(120);
  });

  it("can hide cables, switch to the preserved plan, and clears cable selection on floor changes", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await user.click(await screen.findByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ }));
    await user.click(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    expect(container.querySelector("[data-layout-layer=cables]")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(screen.queryByLabelText("Cable details")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(container.querySelector("[data-device-kind]")).not.toBeVisible();
    expect(localStorage.getItem(LAYOUT_VIEW_KEY)).toBe("plan");
    expect(screen.getByRole("button", { name: "EQ-2: Not Energized" })).toBeInTheDocument();
  });

  it("highlights all updated cables missing reports together and dims other routes and equipment", async () => {
    const manifest = isometricDataset();
    const updated = { system_element_status: "L3: Pre Func Testing & Startup" };
    manifest.cables = [
      cable({ ...updated, cable_id: "FDR-MISSING-1" }),
      cable({ ...updated, cable_id: "FDR-MISSING-2" }),
      cable({ ...updated, cable_id: "FDR-WITH-REPORT", neta_test_report: "NETA.pdf" }),
      cable({ cable_id: "FDR-PENDING", eps_daily_test_status: "tested" }),
    ];
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const toggle = await screen.findByRole("button", { name: "Infralink updated · Report missing" });
    const route = (id: string) => container.querySelector(`[data-cable-id="${id}"]`)!;
    const unrelated = screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const camera = map.getAttribute("viewBox");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    for (const id of ["FDR-MISSING-1", "FDR-MISSING-2"]) {
      expect(route(id)).toHaveAttribute("opacity", "1");
      expect(route(id).querySelector("[data-cable-state]")).toHaveAttribute("stroke-width", "5.3");
    }
    expect(route("FDR-WITH-REPORT")).toHaveAttribute("opacity", "0.1");
    expect(route("FDR-PENDING")).toHaveAttribute("opacity", "0.1");
    expect(unrelated).toHaveAttribute("opacity", "0.2");
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toHaveAttribute("opacity", "1");
    expect(map).toHaveAttribute("viewBox", camera);
    await user.click(route("FDR-MISSING-1"));
    expect(screen.getByLabelText("Cable details")).toHaveTextContent("FDR-MISSING-1");
    expect(route("FDR-MISSING-2")).toHaveAttribute("opacity", "1");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(route("FDR-PENDING")).toHaveAttribute("opacity", "0.85");
    expect(unrelated).toHaveAttribute("opacity", "1");
  });

  it("highlights cables of one test state and equipment of one status from the legends", async () => {
    const manifest = isometricDataset();
    manifest.cables = [
      cable({ cable_id: "FDR-PENDING", eps_daily_test_status: "tested" }),
      cable({ cable_id: "FDR-OTHER" }),
    ];
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const route = (id: string) => container.querySelector(`[data-cable-id="${id}"]`)!;
    const state = await screen.findByRole("button", { name: "Tested - Infralink Update Pending" });
    await user.click(state);
    expect(state).toHaveAttribute("aria-pressed", "true");
    expect(route("FDR-PENDING")).toHaveAttribute("opacity", "1");
    expect(route("FDR-OTHER")).toHaveAttribute("opacity", "0.1");
    await user.click(state);
    expect(state).toHaveAttribute("aria-pressed", "false");
    const energized = screen.getByRole("button", { name: /^Energized \(/ });
    await user.click(energized);
    expect(energized).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toHaveAttribute("opacity", "1");
    expect(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" })).toHaveAttribute("opacity", "0.2");
    await user.click(screen.getByRole("button", { name: "Clear focus" }));
    expect(energized).toHaveAttribute("aria-pressed", "false");
  });

  it("shows hidden cables for report highlighting and exits the mode through existing view controls", async () => {
    const manifest = isometricDataset();
    manifest.cables![0].system_element_status = "L3: Pre Func Testing & Startup";
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const toggle = await screen.findByRole("button", { name: "Infralink updated · Report missing" });
    await user.click(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    await user.click(toggle);
    expect(container.querySelector("[data-cable-missing-report]")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Clear focus" }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "Global view" }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector("[data-cable-id]")).not.toBeInTheDocument();
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(screen.getByRole("button", { name: "Infralink updated · Report missing" })).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "Infralink updated · Report missing" }));
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(screen.getByRole("button", { name: "Infralink updated · Report missing" })).toBeDisabled();
  });

  it("keeps cable visibility off across global reset, floor/view changes and connection inspection", async () => {
    isometricDataset();
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await user.click(await screen.findByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    expect(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ })).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll("[data-cable-id]")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Global view" }));
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    await user.click(screen.getByRole("button", { name: /↔ EQ-FIX/ }));
    expect(screen.getByLabelText("Cable details")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-cable-id]")).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ })).toBeInTheDocument();
    expect(container.querySelectorAll("[data-cable-id]")).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText("Floor"), "first");
    await user.click(screen.getByRole("button", { name: /^Cable connections \(\d+\)$/ }));
    expect(container.querySelectorAll("[data-cable-id]")).toHaveLength(1);
  });

  it("reuses model DOM and cable paths for hover, camera changes and repeated view switches", async () => {
    isometricDataset();
    const pathSpy = vi.spyOn(isometricUtils, "layoutCablePath");
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const device = await screen.findByRole("button", { name: "EQ-FIX: Not Energized" });
    const model = device.querySelector("[data-device-model]");
    const pathCalls = pathSpy.mock.calls.length;
    expect(pathCalls).toBeGreaterThan(0);
    await user.hover(device);
    expect(screen.getByRole("tooltip")).toHaveTextContent("EQ-FIX");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(model).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    expect(model).toBeVisible();
    expect(container.querySelector('[data-equipment-key="EQ-FIX"] [data-device-model]')).toBe(model);
    expect(pathSpy.mock.calls.length).toBe(pathCalls);
    pathSpy.mockRestore();
  });

  it("moves the 2.5D inspection to the newly focused device and clears it on blur", async () => {
    isometricDataset();
    render(<LayoutPlanPage />);
    const fixed = await screen.findByRole("button", { name: "EQ-FIX: Not Energized" });
    const local = screen.getByRole("button", { name: /^EQ-1:/ });
    fireEvent.focus(fixed);
    expect(fixed).toHaveAttribute("aria-describedby", "layout-equipment-tooltip");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Shared Outdoor Equipment");
    fireEvent.focus(local);
    fireEvent.blur(fixed);
    expect(fixed).not.toHaveAttribute("aria-describedby");
    expect(local).toHaveAttribute("aria-describedby", "layout-equipment-tooltip");
    expect(screen.getByRole("tooltip")).toHaveTextContent("EQ-1");
    fireEvent.blur(local);
    expect(local).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("does not select a cable when dragging its path to pan", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const line = await screen.findByRole("button", { name: /FDR-IAD06-EQ-1-IAD06-EQ-FIX:/ });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const original = map.getAttribute("viewBox");
    await user.pointer([
      { target: line, keys: "[MouseLeft>]", coords: { clientX: 200, clientY: 150 } },
      { target: line, coords: { clientX: 250, clientY: 180 } },
    ]);
    expect(map).toHaveAttribute("viewBox", original);
    expect(map.closest("[data-layout-pan]")).toHaveStyle({ transform: "translate(50px, 30px)" });
    await user.pointer({ target: line, keys: "[/MouseLeft]", coords: { clientX: 250, clientY: 180 } });
    expect(map.getAttribute("viewBox")).not.toBe(original);
    expect(map.closest("[data-layout-pan]")).not.toHaveStyle({ transform: "translate(50px, 30px)" });
    expect(screen.queryByLabelText("Cable details")).not.toBeInTheDocument();
  });

  it("clears an uncommitted pan preview when Escape restores the global view", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: "All floors equipment layout" });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const initial = map.getAttribute("viewBox")!;
    await user.pointer([
      { target: map, keys: "[MouseLeft>]", coords: { clientX: 100, clientY: 100 } },
      { target: map, coords: { clientX: 160, clientY: 140 } },
    ]);
    const layer = map.closest("[data-layout-pan]");
    expect(layer).toHaveStyle({ transform: "translate(60px, 40px)" });
    fireEvent.keyDown(map, { key: "Escape" });
    expect(layer).not.toHaveStyle({ transform: "translate(60px, 40px)" });
    expect(screen.getByLabelText("Layout map")).not.toHaveAttribute("data-layout-gesture");
    expect(map).toHaveAttribute("viewBox", initial);
  });

  it("restores the entire scene, search and camera with Global view without changing planned statuses", async () => {
    isometricDataset();
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energizeToday" }));
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const original = map.getAttribute("viewBox");
    await user.type(screen.getByLabelText("Find equipment"), "EQ-1");
    await user.click(screen.getByRole("option", { name: /^EQ-1/ }));
    expect(map).toHaveAttribute("viewBox", original);
    await user.click(screen.getByRole("button", { name: "Zoom to device" }));
    expect(map.getAttribute("viewBox")).not.toBe(original);
    await user.click(screen.getByRole("button", { name: "Global view" }));
    expect(map).toHaveAttribute("viewBox", original);
    expect(screen.getByLabelText("Find equipment")).toHaveValue("");
    expect(screen.queryByLabelText("Connected cables")).not.toBeInTheDocument();
    expect([...container.querySelectorAll("[data-equipment-key]")].every((element) => element.getAttribute("opacity") === "1")).toBe(true);
    expect(readLayoutOverrides()).toEqual({ "EQ-FIX": "energizeToday" });
  });

  it("omits offscreen 2.5D models after zoom and restores them in the global view", async () => {
    const manifest = isometricDataset();
    manifest.floors[0].equipment.push(device("EQ-FAR", { rect: { x: 4000, y: 4000, width: 30, height: 20 } }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    expect(await screen.findByRole("button", { name: "EQ-FAR: Not Energized" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    await user.click(screen.getByRole("button", { name: "Zoom to device" }));
    expect(screen.queryByRole("button", { name: "EQ-FAR: Not Energized" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Global view" }));
    expect(screen.getByRole("button", { name: "EQ-FAR: Not Energized" })).toBeInTheDocument();
  });

  it("clears focus from empty space and restores the full camera with Escape", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const original = map.getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByLabelText("Connected cables")).toBeInTheDocument();
    await user.click(map);
    expect(screen.queryByLabelText("Connected cables")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Find equipment"), "EQ-1");
    await user.click(screen.getByRole("option", { name: /^EQ-1/ }));
    fireEvent.keyDown(map, { key: "Escape" });
    expect(map).toHaveAttribute("viewBox", original);
    expect(screen.getByLabelText("Find equipment")).toHaveValue("");
    expect(screen.queryByLabelText("Connected cables")).not.toBeInTheDocument();
  });

  it("keeps the camera and toolbar height stable while selecting equipment and its cables", async () => {
    isometricDataset();
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const clearFocusButton = screen.getByText("Clear focus").closest("button")!;
    expect(clearFocusButton).toHaveClass("invisible");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    const zoomed = map.getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "EQ-1: Energized" }));
    expect(map).toHaveAttribute("viewBox", zoomed);
    expect(clearFocusButton).not.toHaveClass("invisible");
    await user.click(screen.getByRole("button", { name: /↔ EQ-FIX/ }));
    expect(map).toHaveAttribute("viewBox", zoomed);
    await user.click(screen.getByRole("button", { name: "Clear focus" }));
    expect(map).toHaveAttribute("viewBox", zoomed);
    expect(clearFocusButton).toHaveClass("invisible");
  });
});

describe("LayoutPlanPage", () => {
  it.each(["plan", "isometric"])("pinches %s without selecting equipment or completing a selection box", async (view) => {
    localStorage.setItem(LAYOUT_VIEW_KEY, view);
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const map = screen.getByLabelText("Layout map");
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const svg = map.querySelector("svg[role=img]")!;
    const touch = (type: string, pointerId: number, clientX: number) => fireEvent(svg,
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId, pointerType: "touch", button: 0, clientX, clientY: 200 }));
    const original = svg.getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "Box select" }));
    touch("pointerdown", 1, 200); touch("pointerdown", 2, 400);
    touch("pointermove", 1, 100); touch("pointermove", 2, 500);
    if (view === "isometric") {
      const layer = map.querySelector<HTMLElement>("[data-layout-pan]")!;
      expect(Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1])).toBeCloseTo(2);
      expect(svg).toHaveAttribute("viewBox", original);
    }
    touch("pointerup", 1, 100); touch("pointerup", 2, 500);
    expect(svg.getAttribute("viewBox")).not.toBe(original);
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toHaveAttribute("aria-pressed", "false");
    expect(map.querySelector('rect[fill="#2563eb"]')).not.toBeInTheDocument();
    await user.type(screen.getByRole("combobox", { name: "Find equipment" }), "EQ-2");
    await user.click(screen.getByRole("option", { name: /EQ-2/ }));
    expect(screen.getByRole("combobox", { name: "Find equipment" })).toHaveValue("EQ-2");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("preserves repeated fixed ID placements from the source floor and avoids copies from later floors", () => {
    const manifest = dataset();
    manifest.fixed_equipment.push(
      device("EQ-FIX", { fixed: true, annotation_id: "fixed-second-position", rect: { x: 60, y: 20, width: 30, height: 20 } }),
      device("EQ-FIX", { fixed: true, annotation_id: "fixed-later-floor", source_floor_id: "second" }),
    );
    const rows = visibleLayoutEquipment(manifest, "second");
    expect(rows.filter((row) => row.fixed).map((row) => row.annotation_id)).toEqual(["EQ-FIX", "fixed-second-position"]);
  });
  it("renders only equipment with rounded rectangles and date-derived red lightning", async () => {
    const { container } = render(<LayoutPlanPage />);
    expect(await screen.findByRole("button", { name: "EQ-1: Energized" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" })).toBeInTheDocument();
    expect(container.querySelectorAll("rect")).toHaveLength(3);
    expect(container.querySelector("rect")).toHaveAttribute("rx");
    expect(screen.getByRole("img", { name: "EQ-1 Energized lightning" })).toHaveAttribute("fill", "#b91c1c");
    expect(screen.getByRole("button", { name: "EQ-1: Energized" }).querySelector("rect")).toHaveAttribute("fill", "#f87171");
    expect(screen.queryByRole("button", { name: /^(boundary|fix):/i })).not.toBeInTheDocument();
  });

  it("keeps fixed equipment coordinates and overrides across floors and resets every floor", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const fixed = await screen.findByRole("button", { name: "EQ-FIX: Not Energized" });
    const before = fixed.querySelector("rect")?.outerHTML;
    await user.click(fixed);
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    expect(screen.getByRole("img", { name: "EQ-FIX Energize today lightning" })).toHaveAttribute("fill", "#f97316");
    expect(readLayoutOverrides()["EQ-FIX"]).toBe("energizeToday");
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(screen.queryByRole("button", { name: "EQ-1: Energized" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "EQ-FIX: Energize today" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "EQ-2: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    await user.selectOptions(screen.getByLabelText("Floor"), "first");
    await user.click(screen.getByRole("button", { name: "Reset local statuses" }));
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }).querySelector("rect")?.outerHTML).toBe(before);
    expect(screen.getByRole("button", { name: "EQ-1: Energized" })).toBeInTheDocument();
    expect(localStorage.getItem(LAYOUT_OVERRIDES_KEY)).toBeNull();
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(screen.getByRole("button", { name: "EQ-2: Not Energized" })).toBeInTheDocument();
  });

  it("restores persisted manual overrides and supports keyboard selection and device reset", async () => {
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energizeToday" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const row = await screen.findByRole("button", { name: "EQ-FIX: Energize today" });
    row.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Energize today" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Equipment status")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset local override" }));
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" })).toBeInTheDocument();
  });

  it("finds equipment and zooms to selection", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const original = map.getAttribute("viewBox");
    await user.type(screen.getByLabelText("Find equipment"), "EQ-UNKNOWN");
    expect(screen.getByRole("img", { name: "EQ-1 Energized lightning" }).closest("[data-lightning-key]")).toHaveAttribute("opacity", "0.2");
    expect(screen.getByRole("listbox", { name: "Equipment suggestions" })).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /EQ-UNKNOWN/ }));
    expect(screen.getByRole("button", { name: "EQ-UNKNOWN: Unknown" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(map.getAttribute("viewBox")).not.toBe(original);
    await user.click(screen.getByRole("button", { name: "Fit layout" }));
    expect(map).toHaveAttribute("viewBox", original);
  });

  it("confirms keyboard suggestions and changes floor before zooming", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    await user.type(screen.getByLabelText("Find equipment"), "EQ-");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByLabelText("Floor")).toHaveValue("second");
    expect(screen.getByRole("button", { name: "EQ-2: Not Energized" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Find equipment")).toHaveValue("EQ-2");
    await user.click(screen.getByLabelText("Find equipment"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("keeps suggestions mounted through Safari touch activation before selecting the tapped result", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const input = screen.getByRole("combobox", { name: "Find equipment" });
    await user.type(input, "EQ-");
    const option = screen.getByRole("option", { name: /EQ-2/ });
    // Do not cancel touch pointerdown: the suggestions must remain scrollable.
    expect(fireEvent.pointerDown(option, { pointerType: "touch" })).toBe(true);
    fireEvent.pointerUp(option, { pointerType: "touch" });
    expect(input).toHaveValue("EQ-");
    expect(fireEvent.mouseDown(option)).toBe(false);
    expect(input).toHaveFocus();
    expect(option).toBeInTheDocument();
    fireEvent.mouseUp(option);
    fireEvent.click(option);
    expect(input).toHaveValue("EQ-2");
    expect(screen.getByLabelText("Floor")).toHaveValue("second");
    expect(screen.getByRole("button", { name: "EQ-2: Not Energized" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it.each(["EQ-1", "EQ-FIX"])("prevents planning Energized equipment %s", async (equipmentId) => {
    if (equipmentId === "EQ-FIX") localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-FIX": "energized" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: `${equipmentId}: Energized` }));
    const button = screen.getByRole("button", { name: "Energize today" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(screen.getByRole("img", { name: `${equipmentId} Energized lightning` })).toBeInTheDocument();
    expect(readLayoutOverrides()).toEqual(equipmentId === "EQ-FIX" ? { "EQ-FIX": "energized" } : {});
  });

  it("keeps Excel-confirmed Energized above an old planning override", async () => {
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ "EQ-1": "energizeToday" }));
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-1: Energized" }));
    expect(screen.getByRole("button", { name: "Energize today" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Energize today" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("From SystemElements Excel")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset local override" }));
    expect(readLayoutOverrides()).toEqual({});
    expect(screen.getByRole("img", { name: "EQ-1 Energized lightning" })).toBeInTheDocument();
  });

  it("toggles planning on unenergized equipment", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "EQ-FIX: Not Energized" }));
    const button = screen.getByRole("button", { name: "Energize today" });
    await user.click(button);
    expect(screen.getByRole("img", { name: "EQ-FIX Energize today lightning" })).toBeInTheDocument();
    await user.click(button);
    expect(screen.getByRole("button", { name: "EQ-FIX: Not Energized" })).toBeInTheDocument();
    expect(readLayoutOverrides()).toEqual({});
  });

  it("shows a readable full ID on hover or keyboard focus without zooming", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const device = await screen.findByRole("button", { name: "EQ-FIX: Not Energized" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    const before = map.getAttribute("viewBox");
    await user.hover(device);
    expect(screen.getByRole("tooltip")).toHaveTextContent("IAD06-EQ-FIX");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Not Energized");
    expect(device).toHaveAttribute("aria-describedby", "layout-equipment-tooltip");
    expect(map).toHaveAttribute("viewBox", before);
    await user.unhover(device);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.focus(device);
    expect(screen.getByRole("tooltip")).toHaveTextContent("IAD06-EQ-FIX");
    fireEvent.keyDown(device, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("renders PODs and room names without selectable equipment roles", async () => {
    const manifest = dataset();
    manifest.floors[0].regions = [{ annotation_id: "room-1", label: "E6-110-01", kind: "room", fixed: false,
      source_floor_id: "first", rect: { x: 90, y: 10, width: 50, height: 50 } }];
    manifest.fixed_regions = [{ annotation_id: "pod-1", label: "POD", kind: "pod", fixed: true,
      source_floor_id: "first", rect: { x: 60, y: 20, width: 20, height: 50 } }];
    fetchMock.mockResolvedValue(manifest);
    const user = userEvent.setup();
    const { container } = render(<LayoutPlanPage />);
    await expandLayoutControls();
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    expect(container.querySelector('[data-layout-region="pod"]')).toBeInTheDocument();
    expect(container.querySelector('[data-room-label="E6-110-01"] text')).toHaveTextContent("E6-110-01");
    expect(screen.queryByRole("button", { name: /POD|E6-110-01/ })).not.toBeInTheDocument();
    const planLabel = container.querySelector('[data-room-label="E6-110-01"]')!.outerHTML;
    await user.click(screen.getByRole("button", { name: "2.5D" }));
    const callout = container.querySelector('[data-room-label="E6-110-01"]')!;
    expect(callout).toHaveAttribute("data-room-label-position", "outside");
    expect(callout.querySelector("line")).toBeInTheDocument();
    const badge = callout.querySelector("rect")!;
    const left = Number(badge.getAttribute("x")), top = Number(badge.getAttribute("y"));
    const right = left + Number(badge.getAttribute("width")), bottom = top + Number(badge.getAttribute("height"));
    // Inverse ground projection: every badge corner lies beyond the room's back edge.
    for (const x of [left, right]) for (const y of [top, bottom]) expect(y - x / 2).toBeLessThan(10);
    await user.click(screen.getByRole("button", { name: "2D plan" }));
    expect(container.querySelector('[data-room-label="E6-110-01"]')!.outerHTML).toBe(planLabel);
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(container.querySelector('[data-layout-region="pod"]')).toBeInTheDocument();
    expect(container.querySelector('[data-layout-region="room"]')).not.toBeInTheDocument();
  });

  it("keeps room names behind equipment and every lightning in an overlay SVG above the scene", async () => {
    const user = userEvent.setup();
    const manifest = dataset();
    manifest.floors[0].regions = [{ annotation_id: "room-1", label: "E6-110-01", kind: "room", fixed: false,
      source_floor_id: "first", rect: { x: 0, y: 0, width: 150, height: 80 } }];
    fetchMock.mockResolvedValue(manifest);
    const { container } = render(<LayoutPlanPage />);
    await screen.findByRole("button", { name: "EQ-1: Energized" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    expect([...map.querySelector("[data-layout-scene]")!.children].map((element) => element.getAttribute("data-layout-layer"))).toEqual([
      "regions", "room-labels", "equipment", "selection",
    ]);
    const overlay = container.querySelector('[data-layout-overlay="lightning"]')!;
    expect(map.compareDocumentPosition(overlay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(overlay.getAttribute("viewBox")).toBe(map.getAttribute("viewBox"));
    const before = container.querySelector('[data-room-label="E6-110-01"]')?.outerHTML;
    await user.click(screen.getByRole("button", { name: "EQ-FIX: Not Energized" }));
    await user.click(screen.getByRole("button", { name: "Energize today" }));
    expect(container.querySelector('[data-room-label="E6-110-01"]')?.outerHTML).toBe(before);
    expect(container.querySelector('[data-layout-layer="equipment"] .animate-energisation-breathe')).not.toBeInTheDocument();
    expect(container.querySelector('[data-layout-layer="lightning"]')?.querySelectorAll('.animate-energisation-breathe')).toHaveLength(2);
  });

  it("box-selects devices without panning and batch-plans only unenergized equipment", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const before = map.getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "Box select" }));
    await user.pointer([
      { target: map, keys: "[MouseLeft>]", coords: { clientX: 0, clientY: 0 } },
      { target: map, coords: { clientX: 600, clientY: 400 } },
      { target: map, keys: "[/MouseLeft]", coords: { clientX: 600, clientY: 400 } },
    ]);
    expect(map).toHaveAttribute("viewBox", before);
    expect(screen.getByRole("status")).toHaveTextContent("3 selected");
    await user.click(screen.getByRole("button", { name: "Energize today (2)" }));
    expect(readLayoutOverrides()).toEqual({ "EQ-FIX": "energizeToday", "EQ-UNKNOWN": "energizeToday" });
    expect(screen.getByRole("img", { name: "EQ-1 Energized lightning" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Energize today (0)" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reset local statuses" }));
    expect(readLayoutOverrides()).toEqual({});
    await user.selectOptions(screen.getByLabelText("Floor"), "second");
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
  });

  it("allows click/keyboard selection, clearing and Escape cancellation in box-select mode", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await expandLayoutControls();
    const device = await screen.findByRole("button", { name: "EQ-FIX: Not Energized" });
    await user.click(screen.getByRole("button", { name: "Box select" }));
    await user.click(device);
    expect(screen.getByRole("status")).toHaveTextContent("1 selected");
    fireEvent.keyDown(device, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
    await user.click(device);
    fireEvent.keyDown(device, { key: "Escape" });
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
    await user.click(device);
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.getByRole("status")).toHaveTextContent("0 selected");
  });

  it("zooms the viewBox on wheel without scrolling the page", async () => {
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const initial = map.getAttribute("viewBox")!.split(" ").map(Number);
    const wheel = new WheelEvent("wheel", { deltaY: -100, clientX: 300, clientY: 200, bubbles: true, cancelable: true });
    fireEvent(map, wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(Number(map.getAttribute("viewBox")!.split(" ")[2])).toBeLessThan(initial[2]));
    const zoomed = map.getAttribute("viewBox")!.split(" ").map(Number);
    expect(zoomed[2]).toBeLessThan(initial[2]);
    fireEvent.wheel(map, { deltaY: 100, clientX: 300, clientY: 200 });
    await waitFor(() => expect(Number(map.getAttribute("viewBox")!.split(" ")[2])).toBeGreaterThan(zoomed[2]));
  });

  it("previews a 2D drag from equipment and commits the camera once without selecting", async () => {
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const device = await screen.findByRole("button", { name: "EQ-1: Energized" });
    const map = screen.getByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const original = map.getAttribute("viewBox")!;
    const layer = map.closest("[data-layout-pan]");
    await user.pointer([
      { target: device, keys: "[MouseLeft>]", coords: { clientX: 200, clientY: 150 } },
      { target: device, coords: { clientX: 250, clientY: 180 } },
    ]);
    expect(map).toHaveAttribute("viewBox", original);
    expect(layer).toHaveStyle({ transform: "translate(50px, 30px)" });
    await user.pointer({ target: device, keys: "[/MouseLeft]", coords: { clientX: 250, clientY: 180 } });
    const [x, y, width, height] = original.split(" ").map(Number);
    const scale = Math.min(600 * 1.8 / width, 400 * 1.8 / height);
    const moved = map.getAttribute("viewBox")!.split(" ").map(Number);
    [x - 50 / scale, y - 30 / scale, width, height].forEach((value, index) => expect(moved[index]).toBeCloseTo(value));
    expect(layer).not.toHaveStyle({ transform: "translate(50px, 30px)" });
    expect(screen.queryByRole("button", { name: "Energize today" })).not.toBeInTheDocument();
  });

  it.each(["plan", "isometric"])("keeps the camera under the pointer after a long %s drag crosses the preview margin", async (view) => {
    localStorage.setItem(LAYOUT_VIEW_KEY, view);
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    const map = await screen.findByRole("img", { name: /^(First Floor|All floors) equipment layout$/ });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 400 } as DOMRect);
    const readView = () => map.getAttribute("viewBox")!.split(" ").map(Number);
    const [x, y, width, height] = readView();
    const scale = Math.min(600 * 1.8 / width, 400 * 1.8 / height);
    await user.pointer([
      { target: map, keys: "[MouseLeft>]", coords: { clientX: 50, clientY: 100 } },
      { target: map, coords: { clientX: 300, clientY: 100 } },
    ]);
    expect(readView()[0]).toBeCloseTo(x - 250 / scale);
    await user.pointer({ target: map, coords: { clientX: 365, clientY: 100 } });
    expect(map.closest("[data-layout-pan]")).toHaveStyle({ transform: "translate(65px, 0px)" });
    await user.pointer({ target: map, keys: "[/MouseLeft]", coords: { clientX: 365, clientY: 100 } });
    [x - 315 / scale, y, width, height].forEach((value, index) => expect(readView()[index]).toBeCloseTo(value));
  });

  it("shows a retryable missing dataset error", async () => {
    fetchMock.mockResolvedValueOnce(null);
    const user = userEvent.setup();
    render(<LayoutPlanPage />);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "EQ-1: Energized" })).toBeInTheDocument();
  });

  it("ignores malformed and unsupported saved status values", () => {
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, "broken json");
    expect(readLayoutOverrides()).toEqual({});
    localStorage.setItem(LAYOUT_OVERRIDES_KEY, JSON.stringify({ valid: "energized", bad: "toString" }));
    expect(readLayoutOverrides()).toEqual({ valid: "energized" });
  });
});
