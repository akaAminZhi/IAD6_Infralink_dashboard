import type { PowerPlanPoint, PowerPlanRect } from "../types/data";

interface CablePaintSpan {
  bounds: PowerPlanRect;
  line?: [PowerPlanPoint, PowerPlanPoint];
}

/** The generated layout paths use absolute move, line, quadratic and cubic commands. */
export function layoutCablePaintSpans(path: string): CablePaintSpan[] {
  const tokens = path.split(/[\s,]+/);
  const spans: CablePaintSpan[] = [];
  let i = 0;
  const point = () => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) });
  i++; // Initial move command
  let start = point();
  while (i < tokens.length) {
    const command = tokens[i++];
    const controls = command === "C" ? [point(), point()] : command === "Q" ? [point()] : [];
    const end = point();
    const points = [start, ...controls, end];
    const x = Math.min(...points.map((p) => p.x));
    const y = Math.min(...points.map((p) => p.y));
    spans.push({
      bounds: { x, y, width: Math.max(...points.map((p) => p.x)) - x, height: Math.max(...points.map((p) => p.y)) - y },
      line: command === "L" ? [start, end] : undefined,
    });
    start = end;
  }
  return spans;
}

function spanTouchesViewport({ bounds, line }: CablePaintSpan, view: PowerPlanRect): boolean {
  const right = view.x + view.width, bottom = view.y + view.height;
  if (bounds.x > right || bounds.x + bounds.width < view.x || bounds.y > bottom || bounds.y + bounds.height < view.y) return false;
  // A curve stays inside the hull of its control points. Keep the whole hull near the edge.
  if (!line) return true;
  const [a, b] = line;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!dx || !dy) return true;
  const tx1 = (view.x - a.x) / dx, tx2 = (right - a.x) / dx;
  const ty1 = (view.y - a.y) / dy, ty2 = (bottom - a.y) / dy;
  return Math.max(0, Math.min(tx1, tx2), Math.min(ty1, ty2)) <= Math.min(1, Math.max(tx1, tx2), Math.max(ty1, ty2));
}

export function layoutCablePaintsInViewport(spans: CablePaintSpan[], view: PowerPlanRect, marker?: PowerPlanPoint): boolean {
  return (marker !== undefined && marker.x >= view.x && marker.x <= view.x + view.width &&
    marker.y >= view.y && marker.y <= view.y + view.height) || spans.some((span) => spanTouchesViewport(span, view));
}
