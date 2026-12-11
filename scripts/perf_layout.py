"""Benchmark Layout with eight tiled copies of the local ETL dataset.

Start the dashboard preview first, then run ``python scripts/perf_layout.py``.
The expanded manifest is served only to this browser session; no data is written.
"""

from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
import statistics
import time
from typing import Any

from playwright.sync_api import Browser, Page, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "frontend/public/data/layout_plan.json"


def synthetic_manifest(factor: int) -> dict[str, Any]:
    source = json.loads(SOURCE.read_text(encoding="utf-8"))
    if factor == 1:
        return source
    result = copy.deepcopy(source)
    base_rows = [*source["fixed_equipment"], *(row for floor in source["floors"] for row in floor["equipment"])]
    min_x = min(row["rect"]["x"] for row in base_rows)
    min_y = min(row["rect"]["y"] for row in base_rows)
    span_x = max(row["rect"]["x"] + row["rect"]["width"] for row in base_rows) - min_x + 35
    span_y = max(row["rect"]["y"] + row["rect"]["height"] for row in base_rows) - min_y + 35

    def clone_record(record: dict[str, Any], index: int) -> dict[str, Any]:
        row = copy.deepcopy(record)
        suffix = f"-SIM{index}"
        for field in ("annotation_id", "equipment_key", "label", "matched_equipment_id"):
            if row.get(field):
                row[field] += suffix
        row["rect"]["x"] += (index % 4) * span_x
        row["rect"]["y"] += (index // 4) * span_y
        return row

    for index in range(1, factor):
        result["fixed_equipment"].extend(clone_record(row, index) for row in source["fixed_equipment"])
        if "fixed_regions" in source:
            result["fixed_regions"].extend(clone_record(row, index) for row in source["fixed_regions"])
        for floor, original in zip(result["floors"], source["floors"]):
            floor["equipment"].extend(clone_record(row, index) for row in original["equipment"])
            if "regions" in original:
                floor["regions"].extend(clone_record(row, index) for row in original["regions"])
        for cable in source["cables"]:
            clone = copy.deepcopy(cable)
            clone["cable_id"] += f"-SIM{index}"
            for field in ("source_equipment_key", "target_equipment_key"):
                if clone.get(field):
                    clone[field] += f"-SIM{index}"
            result["cables"].append(clone)
    return result


def measure_wheel(page: Page, x: float, y: float, delta: int) -> dict[str, float]:
    page.evaluate("""() => {
      const map = document.querySelector('[aria-label="Layout map"]');
      const svg = map.querySelector('svg[aria-label$="equipment layout"]');
      const layer = map.querySelector('[data-layout-pan]');
      const initial = svg.getAttribute('viewBox');
      const cameraWidth = () => Number(svg.getAttribute('data-layout-camera-width') ?? svg.getAttribute('viewBox').split(' ')[2]);
      const initialWidth = cameraWidth();
      window.layoutWheelSample = new Promise(resolve => {
        map.addEventListener('wheel', () => {
          const start = performance.now();
          const previews = [];
          const frames = [];
          let complete = false;
          function sample(now) {
            if (complete) return;
            const transform = getComputedStyle(layer).transform;
            const transformScale = transform === 'none' ? 1 : new DOMMatrix(transform).a;
            frames.push({time: now, scale: initialWidth / cameraWidth() * transformScale});
            requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
          const observer = new MutationObserver(() => {
            const elapsed = performance.now() - start;
            if (layer.style.transform) {
              previews.push({elapsed, scale: new DOMMatrix(layer.style.transform).a});
              return;
            }
            const current = svg.getAttribute('viewBox');
            if (current === initial) return;
            observer.disconnect();
            const targetScale = initialWidth / cameraWidth();
            const target = previews.find(sample => Math.abs(sample.scale - targetScale) < 0.00001);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              complete = true;
              const scales = [1, ...frames.map(frame => frame.scale), targetScale];
              const span = Math.abs(Math.log(targetScale));
              const jumps = scales.slice(1).map((scale, i) => Math.abs(Math.log(scale / scales[i])) / span);
              const intervals = frames.slice(1).map((frame, i) => frame.time - frames[i].time);
              const previewIntervals = frames.slice(1).filter(frame => frame.time < start + elapsed)
                .map((frame, i) => frame.time - frames[i].time);
              resolve({
                response_ms: Math.round((previews[0]?.elapsed ?? elapsed) * 10) / 10,
                target_preview_ms: Math.round((target?.elapsed ?? elapsed) * 10) / 10,
                commit_ms: Math.round(elapsed),
                presented_ms: Math.round(performance.now() - start),
                redraw_ms: Math.round(performance.now() - start - elapsed),
                largest_step_pct: Math.round(100 * Math.max(...jumps)),
                preview_frame_max_ms: Math.round(Math.max(0, ...previewIntervals)),
                zoom_frame_max_ms: Math.round(Math.max(0, ...intervals)),
              });
            }));
          });
          observer.observe(layer, {attributes: true, attributeFilter: ['style']});
          observer.observe(svg, {attributes: true, attributeFilter: ['viewBox']});
        }, {capture: true, once: true});
      });
    }""")
    page.mouse.move(x, y)
    page.mouse.wheel(0, delta)
    return page.evaluate("Promise.race([window.layoutWheelSample, new Promise((_, reject) => "
                         "setTimeout(() => reject(new Error('Wheel zoom did not settle')), 8000))])")


def measure_wheel_burst(page: Page, x: float, y: float) -> dict[str, Any]:
    page.mouse.move(x, y)
    page.evaluate("""() => {
      const map = document.querySelector('[aria-label="Layout map"]');
      const svg = map.querySelector('svg[data-layout-map-svg]');
      const result = {inputs: [], commits: [], frames: [], active: true};
      window.layoutWheelBurstState = result;
      const record = () => result.inputs.push(performance.now());
      map.addEventListener('wheel', record, {capture: true});
      const observer = new MutationObserver(() => result.commits.push(performance.now()));
      observer.observe(svg, {attributes: true, attributeFilter: ['viewBox']});
      function frame(now) {
        if (!result.active) return;
        result.frames.push(now);
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
      window.layoutWheelBurst = () => {
        result.active = false;
        observer.disconnect();
        map.removeEventListener('wheel', record, {capture: true});
        return result;
      };
    }""")
    start = time.perf_counter()
    for i in range(6):
        time.sleep(max(0, start + i * 0.120 - time.perf_counter()))
        page.mouse.wheel(0, -100)
    page.wait_for_function("window.layoutWheelBurstState.inputs.length >= 6 && "
                           "!document.querySelector('[aria-label=\"Layout map\"]').hasAttribute('data-layout-gesture')")
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    raw = page.evaluate("window.layoutWheelBurst()")
    first, last = raw["inputs"][0], raw["inputs"][-1]
    intervals = [b - a for a, b in zip(raw["frames"], raw["frames"][1:]) if first <= a <= last]
    return {
        "inputs": len(raw["inputs"]), "commits": len(raw["commits"]),
        "commits_during_input": sum(at < last for at in raw["commits"]),
        "input_span_ms": round(last - first),
        "max_frame_during_input_ms": round(max(intervals, default=0)),
        "last_input_to_commit_ms": round(raw["commits"][-1] - last) if raw["commits"] else None,
    }


def run_case(browser: Browser, factor: int, mode: str, dpr: int = 1, zoom_clicks: int = 0, drag_step: int = 3,
             hide_cables: bool = False,
             url: str = "http://127.0.0.1:5173/layout", screenshot: str | None = None,
             mid_drag_screenshot: str | None = None, wheel: bool = False, wheel_burst: bool = False) -> dict[str, Any]:
    payload = json.dumps(synthetic_manifest(factor), separators=(",", ":"))
    page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=dpr)
    page.add_init_script(f"localStorage.setItem('iad6-layout-view-v1', '{mode}');")
    page.route("**/data/layout_plan.json", lambda route: route.fulfill(status=200, content_type="application/json", body=payload))
    start = time.perf_counter()
    page.goto(url, wait_until="domcontentloaded")
    page.locator('[data-layout-layer="equipment"] [data-annotation-id]').first.wait_for(timeout=90000)
    first_scene_seconds = time.perf_counter() - start
    page.wait_for_timeout(500)
    hide_connections = hide_cables and mode == "isometric"
    if zoom_clicks or hide_connections:
        controls = page.get_by_role("button", name="Layout controls")
        controls.click()
        for _ in range(zoom_clicks):
            page.get_by_role("button", name="Zoom in").click()
        if hide_connections:
            page.get_by_role("button", name="Cable connections").click()
        controls.click()
    if zoom_clicks:
        page.wait_for_function("!document.querySelector('[aria-label=\"Layout map\"]').hasAttribute('data-layout-gesture')")
    box = page.get_by_label("Layout map", exact=True).bounding_box()
    assert box is not None
    x, y = box["x"] + box["width"] * 0.45, box["y"] + box["height"] * 0.5
    load_seconds = time.perf_counter() - start
    wheel_samples = {}
    if wheel:
        wheel_samples = {"wheel_in": measure_wheel(page, x, y, -100),
                         "wheel_out": measure_wheel(page, x, y, 100)}
    if wheel_burst:
        wheel_samples["wheel_burst"] = measure_wheel_burst(page, x, y)
    if screenshot:
        page.screenshot(path=screenshot)
    equipment_count = page.locator('[data-layout-layer="equipment"] [data-annotation-id]').count()
    onscreen_equipment = page.locator('svg[aria-label$="equipment layout"]').evaluate("""svg => {
      const map = svg.closest('[aria-label="Layout map"]').getBoundingClientRect();
      return [...svg.querySelectorAll('[data-layout-layer="equipment"] [data-annotation-id]')].filter(node => {
        const box = node.getBoundingClientRect();
        return box.right >= map.left && box.left <= map.right && box.bottom >= map.top && box.top <= map.bottom;
      }).length;
    }""")
    full_detail_count = page.locator('[data-device-detail="full"]').count()
    cable_count = page.locator('[data-cable-id]').count()
    svg_nodes = page.locator('svg[aria-label$="equipment layout"]').evaluate("el => el.querySelectorAll('*').length")
    surface_pixels = page.locator('svg[aria-label$="equipment layout"]').evaluate("""el => {
      const box = el.getBoundingClientRect();
      return Math.round(box.width * box.height * devicePixelRatio ** 2);
    }""")
    widths = page.locator('[data-device-model]').evaluate_all("nodes => nodes.map(node => node.getBoundingClientRect().width).sort((a,b) => a-b)")
    page.evaluate("""() => {
      const svg = document.querySelector('svg[aria-label$="equipment layout"]');
      const metrics = window.__panMetrics = {active:false, frames:[], tasks:[], viewBoxChanges:0};
      new MutationObserver((changes) => { if (metrics.active) metrics.viewBoxChanges += changes.length; })
        .observe(svg, {attributes:true, attributeFilter:['viewBox']});
      new PerformanceObserver((list) => { if (metrics.active) for (const entry of list.getEntries()) metrics.tasks.push(entry.duration); })
        .observe({entryTypes:['longtask']});
      function frame(now) { if (metrics.active) metrics.frames.push(now); requestAnimationFrame(frame); }
      requestAnimationFrame(frame);
    }""")
    page.mouse.move(x, y)
    page.evaluate("window.__panMetrics.active = true")
    page.mouse.down()
    drag_start = time.perf_counter()
    for index in range(1, 46):
        page.mouse.move(x + index * drag_step, y + index)
        if mid_drag_screenshot and index == 35:
            page.screenshot(path=mid_drag_screenshot)
        time.sleep(0.016)
    page.mouse.up()
    drag_seconds = time.perf_counter() - drag_start
    page.wait_for_timeout(150)
    raw = page.evaluate("""() => { window.__panMetrics.active = false; return window.__panMetrics; }""")
    intervals = [b - a for a, b in zip(raw["frames"], raw["frames"][1:])]
    result = {
        "factor": factor, "mode": mode, "dpr": dpr, "zoom_clicks": zoom_clicks, "drag_step": drag_step,
        "hide_cables": hide_cables,
        "equipment": equipment_count, "onscreen_equipment": onscreen_equipment,
        "full_detail": full_detail_count, "cables": cable_count,
        "svg_nodes": svg_nodes, "svg_surface_pixels": surface_pixels, "first_scene_s": round(first_scene_seconds, 2),
        "ready_s": round(load_seconds, 2), "drag_s": round(drag_seconds, 2),
        "device_width_p50_px": round(widths[len(widths)//2], 1) if widths else None,
        "device_width_p90_px": round(widths[int(0.9*(len(widths)-1))], 1) if widths else None,
        "frames": len(intervals), "frame_p50_ms": round(statistics.median(intervals), 1) if intervals else None,
        "frame_p95_ms": round(sorted(intervals)[int(0.95 * (len(intervals)-1))], 1) if intervals else None,
        "frame_max_ms": round(max(intervals), 1) if intervals else None,
        "long_tasks": len(raw["tasks"]), "long_task_ms": round(sum(raw["tasks"])),
        "view_box_changes": raw["viewBoxChanges"],
        **wheel_samples,
    }
    page.close()
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--factor", type=int, default=8, help="Copies per floor, including the original")
    parser.add_argument("--dpr", type=int, default=1, help="Browser device pixel ratio")
    parser.add_argument("--zoom-clicks", type=int, default=0, help="Zoom-in clicks before dragging")
    parser.add_argument("--drag-step", type=int, default=3, help="Horizontal pixels per pointer step")
    parser.add_argument("--mode", choices=("plan", "isometric", "both"), default="both")
    parser.add_argument("--skip-control", action="store_true", help="Skip the one-copy control case")
    parser.add_argument("--hide-cables", action="store_true", help="Hide cables before dragging")
    parser.add_argument("--wheel", action="store_true", help="Measure one wheel notch in and out before dragging")
    parser.add_argument("--wheel-burst", action="store_true", help="Measure six wheel notches at 120 ms intervals before dragging")
    parser.add_argument("--url", default="http://127.0.0.1:5173/layout")
    parser.add_argument("--screenshot", help="Optional screenshot path for a single case")
    parser.add_argument("--mid-drag-screenshot", help="Visual QA only; changes timing results")
    args = parser.parse_args()
    if args.factor < 1 or args.dpr < 1 or args.zoom_clicks < 0 or args.drag_step < 1:
        parser.error("factor, dpr, and drag-step must be positive; zoom-clicks cannot be negative")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        factors = [args.factor] if args.skip_control else sorted({1, args.factor})
        modes = ("plan", "isometric") if args.mode == "both" else (args.mode,)
        if (args.screenshot or args.mid_drag_screenshot) and len(factors) * len(modes) != 1:
            parser.error("screenshots require --skip-control and one --mode")
        for factor in factors:
            for mode in modes:
                print(json.dumps(run_case(browser, factor, mode, args.dpr, args.zoom_clicks, args.drag_step,
                                          args.hide_cables, args.url, args.screenshot, args.mid_drag_screenshot, args.wheel,
                                          args.wheel_burst)), flush=True)
        browser.close()
