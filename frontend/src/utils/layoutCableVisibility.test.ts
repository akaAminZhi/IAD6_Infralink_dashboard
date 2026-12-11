import { describe, expect, it } from "vitest";

import { layoutCablePaintSpans, layoutCablePaintsInViewport } from "./layoutCableVisibility";

describe("Layout cable paint culling", () => {
  it("omits a diagonal whose bounding box overlaps an empty corner of the viewport", () => {
    const spans = layoutCablePaintSpans("M 0 0 L 100 100 L 100 150");
    expect(layoutCablePaintsInViewport(spans, { x: 0, y: 80, width: 20, height: 20 })).toBe(false);
    expect(layoutCablePaintsInViewport(spans, { x: 0, y: 80, width: 20, height: 20 }, { x: 10, y: 90 })).toBe(true);
    expect(layoutCablePaintsInViewport(spans, { x: 45, y: 45, width: 10, height: 10 })).toBe(true);
    expect(layoutCablePaintsInViewport(spans, { x: 100, y: 130, width: 10, height: 10 })).toBe(true);
  });

  it("keeps rounded corners and arcs when their control hull reaches the viewport", () => {
    const spans = layoutCablePaintSpans("M 0 0 Q 25 -30 50 0 C 60 0, 65 40, 100 40");
    expect(layoutCablePaintsInViewport(spans, { x: 15, y: -16, width: 20, height: 4 })).toBe(true);
    expect(layoutCablePaintsInViewport(spans, { x: 65, y: 19, width: 12, height: 5 })).toBe(true);
    expect(layoutCablePaintsInViewport(spans, { x: -20, y: 20, width: 8, height: 8 })).toBe(false);
  });
});
