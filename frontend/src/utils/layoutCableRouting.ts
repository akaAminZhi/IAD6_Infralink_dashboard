import type { LayoutEquipmentRecord, LayoutRegionRecord, PowerPlanPoint, PowerPlanRect } from "../types/data";
import { isUndergroundCable, layoutCableLanes, layoutCablePath, layoutDeviceHeight, projectLayoutPoint, type PlacedLayoutCable } from "./layoutIsometricUtils";

const center = (row: LayoutEquipmentRecord) => ({ x: row.rect.x + row.rect.width / 2, y: row.rect.y + row.rect.height / 2 });
const roof = (row: LayoutEquipmentRecord) => { const p = center(row); return projectLayoutPoint(p.x, p.y, layoutDeviceHeight(row)); };

function containingRoom(row: LayoutEquipmentRecord, rooms: LayoutRegionRecord[]) {
  const p = center(row);
  return rooms.find((room) => !row.fixed && room.source_floor_id === row.source_floor_id &&
    p.x >= room.rect.x && p.x <= room.rect.x + room.rect.width && p.y >= room.rect.y && p.y <= room.rect.y + room.rect.height);
}

interface Segment {
  a: PowerPlanPoint;
  b: PowerPlanPoint;
  left: number;
  right: number;
  top: number;
  bottom: number;
  index: number;
  lastProbe: number;
}

function pathSegments(points: PowerPlanPoint[], index: number): Segment[] {
  return points.slice(1).map((b, i) => {
    const a = points[i];
    return { a, b, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y),
      bottom: Math.max(a.y, b.y), index, lastProbe: 0 };
  });
}

const cross = (a: PowerPlanPoint, b: PowerPlanPoint, c: PowerPlanPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function intersects(first: Segment, second: Segment) {
  if (!(first.left <= second.right && second.left <= first.right && first.top <= second.bottom && second.top <= first.bottom)) return false;
  return cross(first.a, first.b, second.a) * cross(first.a, first.b, second.b) < -1e-7 &&
    cross(second.a, second.b, first.a) * cross(second.a, second.b, first.b) < -1e-7;
}

function selfCrosses(segments: Segment[]) {
  for (let i = 0; i < segments.length; i++) for (let j = i + 2; j < segments.length; j++)
    if (intersects(segments[i], segments[j])) return true;
  return false;
}

/** Sample the actual path commands, including the rounded elbows used by the renderer. */
function pathPoints(path: string): PowerPlanPoint[] {
  const tokens = path.match(/[MLQC]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? [];
  const points: PowerPlanPoint[] = [];
  let i = 0;
  const point = () => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) });
  while (i < tokens.length) {
    const command = tokens[i++];
    if (command === "M" || command === "L") points.push(point());
    else {
      const start = points[points.length - 1], a = point(), b = point(), c = command === "C" ? point() : b;
      const steps = command === "C" ? 12 : 2;
      for (let j = 1; j <= steps; j++) {
        const t = j / steps, s = 1 - t;
        points.push(command === "C" ? { x: s ** 3 * start.x + 3 * s * s * t * a.x + 3 * s * t * t * b.x + t ** 3 * c.x,
          y: s ** 3 * start.y + 3 * s * s * t * a.y + 3 * s * t * t * b.y + t ** 3 * c.y }
          : { x: s * s * start.x + 2 * s * t * a.x + t * t * b.x, y: s * s * start.y + 2 * s * t * a.y + t * t * b.y });
      }
    }
  }
  return points;
}

/** Deterministic crossing reduction with fixed ports and a bounded set of aisle choices. */
function chooseRoutes(connections: PlacedLayoutCable[], candidates: ReadonlyMap<string, PlacedLayoutCable[]>): PlacedLayoutCable[] {
  if (!candidates.size) return connections;
  const lanes = layoutCableLanes(connections);
  const grid = new Map<string, Set<Segment>>();
  const inserted: { key: string; segment: Segment }[][] = connections.map(() => []);
  const prepare = (connection: PlacedLayoutCable, index: number) => {
    const segments = pathSegments(pathPoints(layoutCablePath(connection, lanes[index])), index);
    const length = segments.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
    return { connection, segments, length };
  };
  const current = connections.map(prepare);
  const cells = (a: PowerPlanPoint, b: PowerPlanPoint) => {
    const keys: string[] = [];
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return keys;
    let x = Math.floor(a.x / 32), y = Math.floor(a.y / 32);
    const endX = Math.floor(b.x / 32), endY = Math.floor(b.y / 32);
    const dx = b.x - a.x, dy = b.y - a.y, stepX = Math.sign(dx), stepY = Math.sign(dy);
    const deltaX = dx ? 32 / Math.abs(dx) : Number.POSITIVE_INFINITY, deltaY = dy ? 32 / Math.abs(dy) : Number.POSITIVE_INFINITY;
    let nextX = dx ? ((stepX > 0 ? x + 1 : x) * 32 - a.x) / dx : Number.POSITIVE_INFINITY;
    let nextY = dy ? ((stepY > 0 ? y + 1 : y) * 32 - a.y) / dy : Number.POSITIVE_INFINITY;
    keys.push(`${x},${y}`);
    while (x !== endX || y !== endY) {
      if (y === endY || x !== endX && nextX < nextY) { x += stepX; nextX += deltaX; }
      else { y += stepY; nextY += deltaY; }
      keys.push(`${x},${y}`);
    }
    return keys;
  };
  const insert = (index: number) => {
    const { connection, segments } = current[index];
    if (isUndergroundCable(connection.cable)) return;
    for (const segment of segments) {
      for (const key of cells(segment.a, segment.b)) {
        const bucket = grid.get(key) ?? new Set<Segment>(); bucket.add(segment); grid.set(key, bucket); inserted[index].push({ key, segment });
      }
    }
  };
  current.forEach((_, index) => insert(index));
  // One stamp per route being scored and one per leg avoid allocating sets in the grid scan.
  const crossed = new Uint32Array(connections.length);
  let routeProbe = 0, segmentProbe = 0;
  const routeScore = (route: ReturnType<typeof prepare>, index: number, limit = Number.POSITIVE_INFINITY) => {
    routeProbe += 1;
    let crossings = 0;
    for (const leg of route.segments) {
      segmentProbe += 1;
      for (const key of cells(leg.a, leg.b)) {
        const bucket = grid.get(key);
        if (!bucket) continue;
        for (const segment of bucket) {
          if (segment.index === index || crossed[segment.index] === routeProbe || segment.lastProbe === segmentProbe) continue;
          segment.lastProbe = segmentProbe;
          if (intersects(leg, segment)) {
            crossed[segment.index] = routeProbe;
            crossings += 1;
            // Every further crossing increases the score. Stop once this route cannot win.
            if (crossings * 1e6 + route.length >= limit - 1e-6) return Number.POSITIVE_INFINITY;
          }
        }
      }
    }
    return crossings * 1e6 + route.length;
  };
  const indexes = new Map(connections.map((c, index) => [c.cable.cable_id, index]));
  const choices = [...candidates].map(([id, variants]) => {
    const index = indexes.get(id)!;
    return { index, variants: variants.map((connection) => prepare(connection, index)).filter(({ segments }) => !selfCrosses(segments)) };
  }).sort((a, b) => connections[a.index].cable.cable_id.localeCompare(connections[b.index].cable.cable_id));
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (const { index, variants } of choices) {
      let best = current[index];
      let bestScore = variants.includes(best) ? routeScore(best, index) : Number.POSITIVE_INFINITY;
      for (const variant of variants) {
        if (variant === current[index]) continue;
        const score = routeScore(variant, index, bestScore);
        if (score < bestScore - 1e-6) { best = variant; bestScore = score; }
      }
      if (best !== current[index]) {
        for (const { key, segment } of inserted[index]) grid.get(key)!.delete(segment);
        inserted[index] = [];
        current[index] = best; insert(index); changed = true;
      }
    }
    if (!changed) break;
  }
  return current.map(({ connection }) => connection);
}

/** Keep equipment pinned; fan related feeders along ordered, parallel aisle tracks. */
function roomRouteCandidates(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[]) {
  const rooms = regions.filter((region) => region.kind === "room" && !region.fixed);
  const candidates = connections.filter((c) => !c.corridorRoute && !isUndergroundCable(c.cable) && !c.externalKind &&
    !c.source.fixed && !c.target.fixed && !c.roomToOverhead &&
    c.source.source_floor_id === c.target.source_floor_id && containingRoom(c.source, rooms) && containingRoom(c.target, rooms));
  const degree = new Map<string, number>();
  const roomHeights = new Map<string, number>();
  for (const c of candidates) for (const row of [c.source, c.target]) {
    degree.set(row.equipment_key, (degree.get(row.equipment_key) ?? 0) + 1);
    const key = containingRoom(row, rooms)!.annotation_id;
    roomHeights.set(key, Math.max(roomHeights.get(key) ?? 0, layoutDeviceHeight(row)));
  }
  const groups = new Map<string, { hub: LayoutEquipmentRecord; room: LayoutRegionRecord; entries: PlacedLayoutCable[] }>();
  for (const c of candidates) {
    const [hub, leaf] = [c.source, c.target].sort((a, b) => (degree.get(b.equipment_key) ?? 0) - (degree.get(a.equipment_key) ?? 0) || a.equipment_key.localeCompare(b.equipment_key));
    const room = containingRoom(leaf, rooms)!;
    const key = `${hub.annotation_id}\0${room.annotation_id}`;
    const group = groups.get(key) ?? { hub, room, entries: [] };
    group.entries.push(c); groups.set(key, group);
  }
  const routes = new Map<string, PlacedLayoutCable[]>();
  for (const { hub, room, entries } of groups.values()) {
    const leafFor = (c: PlacedLayoutCable) => c.source.equipment_key === hub.equipment_key ? c.target : c.source;
    const hubRoom = containingRoom(hub, rooms)!;
    if (entries.length < 2 && hubRoom.annotation_id === room.annotation_id) continue;
    const hp = center(hub);
    const columns: PlacedLayoutCable[][] = [];
    for (const entry of [...entries].sort((a, b) => center(leafFor(a)).x - center(leafFor(b)).x || a.cable.cable_id.localeCompare(b.cable.cable_id))) {
      const column = columns[columns.length - 1];
      if (column && Math.abs(center(leafFor(column[0])).x - center(leafFor(entry)).x) <= 8) column.push(entry);
      else columns.push([entry]);
    }
    for (const column of columns) {
      const leaves = column.map(leafFor);
      const middleX = leaves.reduce((sum, row) => sum + center(row).x, 0) / leaves.length;
      const height = Math.max(roomHeights.get(hubRoom.annotation_id) ?? 0, roomHeights.get(room.annotation_id) ?? 0) + 9;
      // Near branches are inside the farther branches, so their drops do not cut the trunk.
      column.sort((a, b) => Math.abs(center(leafFor(a)).y - hp.y) - Math.abs(center(leafFor(b)).y - hp.y) || a.cable.cable_id.localeCompare(b.cable.cable_id));
      column.forEach((c, index) => {
        const leaf = leafFor(c), lp = center(leaf);
        const variants: PlacedLayoutCable[] = [];
        const preferredSide = hp.x <= middleX ? -1 : 1;
        for (const side of [preferredSide, -preferredSide]) for (const lift of [-5, 2, 12]) {
          const aisleX = side < 0 ? Math.min(...leaves.map((row) => row.rect.x)) - 2 : Math.max(...leaves.map((row) => row.rect.x + row.rect.width)) + 2;
          const trackX = aisleX + side * index * 0.7;
          const p = (x: number, y: number) => projectLayoutPoint(x, y, height + lift);
          const edges = hubRoom.annotation_id === room.annotation_id ? [null] : [Math.min(hubRoom.rect.y, room.rect.y) - 8 - index * 0.7,
            Math.max(hubRoom.rect.y + hubRoom.rect.height, room.rect.y + room.rect.height) + 8 + index * 0.7];
          for (const edge of edges) {
            const tray = edge === null ? [p(hp.x, hp.y), p(trackX, hp.y), p(trackX, lp.y), p(lp.x, lp.y)]
              : [p(hp.x, hp.y), p(hp.x, edge), p(trackX, edge), p(trackX, lp.y), p(lp.x, lp.y)];
            const points = [roof(hub), ...tray, roof(leaf)];
            variants.push({ ...c, corridorRoute: hub.equipment_key.localeCompare(leaf.equipment_key) <= 0 ? points : points.reverse() });
          }
          if (hubRoom.annotation_id === room.annotation_id) {
            const trackY = lp.y + side * (2 + index * 0.7);
            const points = [roof(hub), p(hp.x, hp.y), p(hp.x, trackY), p(lp.x, trackY), p(lp.x, lp.y), roof(leaf)];
            variants.push({ ...c, corridorRoute: hub.equipment_key.localeCompare(leaf.equipment_key) <= 0 ? points : points.reverse() });
          }
        }
        routes.set(c.cable.cable_id, variants);
      });
    }
  }
  return routes;
}

export function routeLayoutRoomCables(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[]): PlacedLayoutCable[] {
  return chooseRoutes(connections, roomRouteCandidates(connections, regions));
}

/** Plan outdoor riser banks against both front/back room approaches and both sides. */
function outdoorRouteCandidates(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[], floorOffsets: ReadonlyMap<string, number>) {
  const rooms = regions.filter((region) => region.kind === "room" && !region.fixed);
  const groups = new Map<string, { hub: LayoutEquipmentRecord; room: LayoutRegionRecord; entries: PlacedLayoutCable[] }>();
  for (const c of connections) {
    if (c.externalKind !== "shared-feed" || c.externalRoute || isUndergroundCable(c.cable)) continue;
    const hub = c.source.fixed ? c.source : c.target, leaf = c.source.fixed ? c.target : c.source;
    const room = containingRoom(leaf, rooms);
    if (!room) continue;
    const key = `${hub.annotation_id}\0${room.annotation_id}`;
    const group = groups.get(key) ?? { hub, room, entries: [] };
    group.entries.push(c); groups.set(key, group);
  }
  const routes = new Map<string, PlacedLayoutCable[]>();
  for (const { hub, room, entries } of groups.values()) {
    const hp = center(hub), offset = floorOffsets.get(room.source_floor_id) ?? 0;
    const leafFor = (c: PlacedLayoutCable) => c.source.fixed ? c.target : c.source;
    entries.sort((a, b) => center(leafFor(a)).x - center(leafFor(b)).x || center(leafFor(a)).y - center(leafFor(b)).y || a.cable.cable_id.localeCompare(b.cable.cable_id));
    const leaves = entries.map(leafFor);
    const height = Math.max(layoutDeviceHeight(hub), ...leaves.map(layoutDeviceHeight)) + 12;
    entries.forEach((c, index) => {
      const leaf = leafFor(c), lp = center(leaf), lane = index * 1.2;
      const variants: PlacedLayoutCable[] = [];
      for (const entryX of [room.rect.x - offset - 6, room.rect.x - offset + room.rect.width + 6, hp.x])
        for (const edgeY of [room.rect.y - offset + room.rect.height + 9, room.rect.y - offset - 9])
          for (const extraHeight of [0, 16, 36, 60]) {
            const project = (x: number, y: number, lift = 0) => { const point = projectLayoutPoint(x, y, height + extraHeight); return { x: point.x, y: point.y + lift }; };
            const x = entryX - lane, y = edgeY + lane;
            const trunk = [roof(hub), project(entryX, hp.y), project(entryX, edgeY), project(entryX, edgeY, offset)];
            const points = [roof(hub), project(hp.x, hp.y), project(x, hp.y), project(x, y), project(x, y, offset),
              project(lp.x - offset, y, offset), project(lp.x - offset, lp.y - offset, offset), roof(leaf)];
            variants.push({ ...c, externalRoute: { points: hub.equipment_key.localeCompare(leaf.equipment_key) <= 0 ? points : points.reverse(),
              trunk, bundleLane: lane, hubEquipmentKey: hub.equipment_key } });
          }
      routes.set(c.cable.cable_id, variants);
    });
  }
  return routes;
}

/** Clear plan distance between two equipment footprints (0 when they touch or overlap). */
function footprintGap(a: LayoutEquipmentRecord, b: LayoutEquipmentRecord) {
  const dx = Math.max(0, Math.max(a.rect.x, b.rect.x) - Math.min(a.rect.x + a.rect.width, b.rect.x + b.rect.width));
  const dy = Math.max(0, Math.max(a.rect.y, b.rect.y) - Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height));
  return Math.hypot(dx, dy);
}

/** Devices closer than this are "side by side" and keep a short direct arc. */
const ADJACENT_GAP = 6;

interface BusLine { at: number; min: number; max: number }

/** One overhead height per scene for every horizontal run, so cables never step up or down mid-route. */
export function layoutTrayHeight(connections: PlacedLayoutCable[]): number {
  return Math.max(0, ...connections.flatMap(({ source, target }) => [source, target]).filter((row) => !row.fixed).map(layoutDeviceHeight)) + 18;
}

/** Cluster values that lie within `tolerance` of a cluster's first value. */
function clusterLines(values: number[], tolerance = 4): BusLine[] {
  const clusters: number[][] = [];
  for (const value of [...values].sort((p, q) => p - q)) {
    const cluster = clusters[clusters.length - 1];
    if (cluster && value - cluster[0] <= tolerance) cluster.push(value); else clusters.push([value]);
  }
  return clusters.map((cluster) => ({ min: cluster[0], max: cluster[cluster.length - 1], at: cluster.reduce((sum, v) => sum + v, 0) / cluster.length }));
}

/**
 * Column bus trays per room (display plan x): any other room device standing on a bus's line rides
 * that same bus tray instead of drawing its own parallel run.
 */
function busColumnTrays(plans: ReadonlyMap<string, RoomBusPlan>, rooms: LayoutRegionRecord[]) {
  const trays = new Map<string, BusLine[]>();
  for (const { hub, byColumn, lines } of plans.values()) {
    const room = containingRoom(hub, rooms);
    if (room && byColumn) trays.set(room.annotation_id, [...trays.get(room.annotation_id) ?? [], ...lines]);
  }
  /** The bus tray x a device stands under (display coordinates), or its own x. */
  return (row: LayoutEquipmentRecord) => {
    const room = containingRoom(row, rooms), x = center(row).x;
    return (room && trays.get(room.annotation_id)?.find((line) => x >= line.min - 1 && x <= line.max + 1)?.at) ?? x;
  };
}

/** A hub's in-room bus layout, in display plan coordinates (floor offsets already applied). */
export interface RoomBusPlan {
  hub: LayoutEquipmentRecord;
  /** Bus height above the floor: clears every device in the room. */
  z: number;
  /** true: buses run along plan y at fixed x (device columns); false: along plan x (device rows). */
  byColumn: boolean;
  lines: BusLine[];
  entries: { connection: PlacedLayoutCable; index: number; leaf: LayoutEquipmentRecord }[];
}

/**
 * Inside one room, a hub device's feeders merge when it fans out: 2+ cables from the same hub, at
 * least one reaching a device that is not side by side, run on buses. Devices standing in one line
 * (a column or a row) share one bus directly above them, fed straight from the hub. Single links
 * (e.g. an ATS to the PDU beside it) get no plan and keep their short direct arc or existing aisle.
 * Keyed by the hub's annotation_id.
 */
export function roomBusPlans(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[], trayHeight = layoutTrayHeight(connections)): Map<string, RoomBusPlan> {
  const plans = new Map<string, RoomBusPlan>();
  const rooms = regions.filter((region) => region.kind === "room" && !region.fixed);
  if (!rooms.length) return plans;
  const inRoom = connections.flatMap((connection, index) => {
    const { cable, source, target } = connection;
    if (connection.corridorRoute || connection.externalRoute || connection.externalKind || isUndergroundCable(cable)) return [];
    const room = containingRoom(source, rooms);
    return room && containingRoom(target, rooms)?.annotation_id === room.annotation_id ? [{ connection, index, room }] : [];
  });
  const degree = new Map<string, number>();
  for (const { connection: { source, target } } of inRoom) for (const row of [source, target]) degree.set(row.annotation_id, (degree.get(row.annotation_id) ?? 0) + 1);
  const groups = new Map<string, { hub: LayoutEquipmentRecord; room: LayoutRegionRecord; entries: RoomBusPlan["entries"] }>();
  for (const { connection, index, room } of inRoom) {
    const [hub, leaf] = [connection.source, connection.target].sort((p, q) => (degree.get(q.annotation_id) ?? 0) - (degree.get(p.annotation_id) ?? 0) ||
      p.equipment_key.localeCompare(q.equipment_key));
    const group = groups.get(hub.annotation_id) ?? { hub, room, entries: [] };
    group.entries.push({ connection, index, leaf }); groups.set(hub.annotation_id, group);
  }
  for (const { hub, entries } of [...groups.values()].sort((p, q) => p.hub.equipment_key.localeCompare(q.hub.equipment_key))) {
    if (entries.length < 2 || entries.every(({ leaf }) => footprintGap(hub, leaf) <= ADJACENT_GAP)) continue;
    // Devices standing in one line share a bus right above them. Group by column (same x) or by row
    // (same y), whichever gives fewer buses.
    const columns = clusterLines(entries.map(({ leaf }) => center(leaf).x)), rows = clusterLines(entries.map(({ leaf }) => center(leaf).y));
    const byColumn = columns.length <= rows.length;
    plans.set(hub.annotation_id, { hub, z: trayHeight, byColumn, lines: byColumn ? columns : rows, entries });
  }
  return plans;
}

/** Each bus runs directly above its devices and drops straight onto each one. */
export function routeRoomTrunks(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[], plans = roomBusPlans(connections, regions)): PlacedLayoutCable[] {
  if (!plans.size) return connections;
  const routed = [...connections];
  for (const { hub, z, byColumn, lines, entries } of plans.values()) {
    const h = center(hub);
    const busOf = (value: number) => lines.find((line) => value >= line.min && value <= line.max)!.at;
    const at = (x: number, y: number) => projectLayoutPoint(x, y, z);
    for (const { connection, index, leaf } of entries) {
      const l = center(leaf);
      // A sub-unit jog off the bus would fold over its own drop in projection; drop straight instead.
      const fromHub = byColumn
        ? [roof(hub), at(h.x, h.y), at(busOf(l.x), h.y), at(busOf(l.x), l.y), ...Math.abs(l.x - busOf(l.x)) > 1 ? [at(l.x, l.y)] : [], roof(leaf)]
        : [roof(hub), at(h.x, h.y), at(h.x, busOf(l.y)), at(l.x, busOf(l.y)), ...Math.abs(l.y - busOf(l.y)) > 1 ? [at(l.x, l.y)] : [], roof(leaf)];
      routed[index] = { ...connection, corridorRoute: hub.equipment_key.localeCompare(leaf.equipment_key) <= 0 ? fromHub : fromHub.reverse() };
    }
  }
  return routed;
}

interface TrayEnd { row: LayoutEquipmentRecord; offset: number; x: number; y: number; inRoom: boolean }

/**
 * One overhead tray network for room feeders, so related cables merge instead of fanning out:
 * - a back-edge run behind the rooms with one trunk per aligned panel column (room-to-panel feeders);
 * - a front-edge run in front of the rooms (feeders between rooms);
 * Each cable leaves its device straight up, follows the shared runs, and drops onto the far device.
 * A hub that has in-room buses (`plans`) sends its other cables out along the bus nearest their
 * target: they share the hub feeder and that bus to the room's edge run, rise to tray height there,
 * and only then split toward their own targets.
 * Cross-floor feeders merge only per source device: each hub device gets its own lane and riser in
 * front of it, so the devices with cross-floor connections stay easy to spot.
 * Outdoor feeds to an upper floor all share one tray: each leaves its outdoor device into the blank
 * strip between the building and the outdoor equipment, runs along it to the nearer screen side
 * (left or right end of the floor deck), climbs one shared side riser, then on the upper floor runs
 * back along the same strip and drops into its device.
 * Plan coordinates are floor-local; `floorOffsets` restores each floor's exploded screen position.
 * `footprint` is the floor deck (floor-local) whose left/right ends hold the outdoor side risers.
 */
export function routeLayoutTrays(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[], floorOffsets: ReadonlyMap<string, number>,
  plans: ReadonlyMap<string, RoomBusPlan> = new Map(), trayHeight?: number, footprint?: PowerPlanRect): PlacedLayoutCable[] {
  const rooms = regions.filter((region) => region.kind === "room" && !region.fixed);
  const offsetOf = (floor: string) => floorOffsets.get(floor) ?? 0;
  const end = (row: LayoutEquipmentRecord): TrayEnd => {
    const offset = offsetOf(row.source_floor_id), p = center(row);
    return { row, offset, x: p.x - offset, y: p.y - offset, inRoom: Boolean(containingRoom(row, rooms)) };
  };
  const entries = connections.flatMap((connection, index) => {
    const { cable, source, target } = connection;
    if (isUndergroundCable(cable)) return [];
    const a = end(source), b = end(target);
    if (source.fixed || target.fixed) {
      // Outdoor feeds into a room on an exploded upper floor get their own riser.
      const outdoorRiser = connection.externalKind === "shared-feed" && source.fixed !== target.fixed && a.offset !== b.offset && (a.inRoom || b.inRoom);
      return outdoorRiser ? [{ connection, index, a, b, crossFloor: true }] : [];
    }
    const crossFloor = source.source_floor_id !== target.source_floor_id;
    const betweenRooms = a.inRoom && b.inRoom && containingRoom(source, rooms)!.annotation_id !== containingRoom(target, rooms)!.annotation_id;
    const keep = crossFloor ? connection.externalKind === "cross-floor"
      : !connection.externalKind && (Boolean(connection.roomToOverhead && connection.overheadRoom) || betweenRooms);
    return keep ? [{ connection, index, a, b, crossFloor }] : [];
  });
  if (!entries.length) return connections;
  // Without room outlines, the tray runs bound the routed devices themselves.
  const extents = rooms.length ? rooms.map(({ rect, source_floor_id }) => { const o = offsetOf(source_floor_id);
    return { x: rect.x - o, right: rect.x + rect.width - o, y: rect.y - o, bottom: rect.y + rect.height - o }; })
    : entries.flatMap(({ a, b }) => [a, b]).filter((e) => !e.row.fixed).map((e) => ({ x: e.x, right: e.x, y: e.y, bottom: e.y }));
  const roomTop = Math.min(...extents.map((room) => room.y));
  const backY = roomTop - 12, frontY = Math.max(...extents.map((room) => room.bottom)) + 12;
  const behind = (e: TrayEnd) => !e.row.fixed && !e.inRoom && e.y < roomTop;
  const height = trayHeight ?? Math.max(...entries.flatMap(({ a, b }) => [a, b]).filter((e) => !e.row.fixed).map((e) => layoutDeviceHeight(e.row))) + 18;
  const columnTray = busColumnTrays(plans, rooms);
  // Panels standing in one line on a floor share a single column trunk.
  const columns = new Map<string, number[][]>();
  for (const e of entries.flatMap(({ a, b }) => [a, b]).filter(behind).sort((p, q) => p.x - q.x)) {
    const floor = columns.get(e.row.source_floor_id) ?? [], column = floor[floor.length - 1];
    if (column && e.x - column[0] <= 8) { if (!column.includes(e.x)) column.push(e.x); } else floor.push([e.x]);
    columns.set(e.row.source_floor_id, floor);
  }
  const trunkX = (e: TrayEnd) => {
    const column = columns.get(e.row.source_floor_id)!.find((values) => e.x >= values[0] && e.x <= values[values.length - 1])!;
    return column.reduce((sum, value) => sum + value, 0) / column.length;
  };
  const at = (e: TrayEnd, x: number, y: number, z = height) => { const p = projectLayoutPoint(x, y, z); return { x: p.x, y: p.y + e.offset }; };
  /**
   * Leave a bus hub along its in-room bus nearest `towardX` and reach the run at `lineY`:
   * points run from above the device to (x, lineY). Undefined without buses.
   */
  const viaBus = (e: TrayEnd, lineY: number, towardX: number): { points: PowerPlanPoint[]; x: number } | undefined => {
    const plan = plans.get(e.row.annotation_id);
    if (!plan || behind(e) || lineY < e.y) return undefined;
    const { z, byColumn, lines } = plan, local = (v: number) => v - e.offset;
    const step = z === height ? [] : [height];
    if (byColumn) {
      const x = local([...lines].sort((p, q) => Math.abs(local(p.at) - towardX) - Math.abs(local(q.at) - towardX))[0].at);
      return { x, points: [at(e, e.x, e.y, z), at(e, x, e.y, z), at(e, x, lineY, z), ...step.map((h) => at(e, x, lineY, h))] };
    }
    // Row buses: take the row nearest the run, ride it to its end facing the target, then head out.
    const bus = [...lines].sort((p, q) => Math.abs(local(p.at) - lineY) - Math.abs(local(q.at) - lineY))[0], y = local(bus.at);
    const xs = [e.x, ...plan.entries.filter(({ leaf }) => center(leaf).y >= bus.min && center(leaf).y <= bus.max).map(({ leaf }) => local(center(leaf).x))];
    const x = Math.min(Math.max(towardX, Math.min(...xs)), Math.max(...xs));
    return { x, points: [at(e, e.x, e.y, z), at(e, e.x, y, z), at(e, x, y, z), at(e, x, lineY, z), ...step.map((h) => at(e, x, lineY, h))] };
  };
  /**
   * How a device joins the run at `lineY`: points from (x, lineY) to the point above the device.
   * Bus hubs ride their nearest bus; room devices standing under a bus ride that bus tray; panels ride
   * their panel column trunk; anything else goes straight.
   */
  const approach = (e: TrayEnd, lineY: number, towardX = e.x): { points: PowerPlanPoint[]; x: number } => {
    const bus = viaBus(e, lineY, towardX);
    if (bus) return { x: bus.x, points: bus.points.reverse() };
    const x = behind(e) ? trunkX(e) : e.inRoom ? columnTray(e.row) - e.offset : e.x;
    // A sub-unit jog off the tray would fold over its own drop in projection; drop straight instead.
    return { x, points: [at(e, x, lineY), at(e, x, e.y), ...Math.abs(e.x - x) > 1 ? [at(e, e.x, e.y)] : []] };
  };
  const degree = new Map<string, number>();
  const crossEntries = entries.filter(({ crossFloor }) => crossFloor);
  for (const { connection, a, b } of crossEntries) if (connection.externalKind === "cross-floor")
    for (const e of [a, b]) degree.set(e.row.equipment_key, (degree.get(e.row.equipment_key) ?? 0) + 1);
  // Outdoor equipment is always the hub of its feed; otherwise the shared endpoint is,
  // with ties going to the upper floor, then the equipment ID.
  const hubOf = (a: TrayEnd, b: TrayEnd) => [a, b].sort((p, q) => Number(q.row.fixed) - Number(p.row.fixed) ||
    (degree.get(q.row.equipment_key) ?? 0) - (degree.get(p.row.equipment_key) ?? 0) ||
    p.offset - q.offset || p.row.equipment_key.localeCompare(q.row.equipment_key));
  // One lane per hub device (outdoor and indoor hubs counted separately): cables leaving the same
  // device share its riser/run and split only at their destinations; different devices never merge.
  const hubKeys = [...new Set(crossEntries.map(({ a, b }) => hubOf(a, b)[0]))].sort((p, q) => p.row.equipment_key.localeCompare(q.row.equipment_key));
  const lanes = new Map<string, number>();
  let deviceLanes = 0, outdoorLanes = 0;
  for (const hub of hubKeys) if (!lanes.has(hub.row.equipment_key)) lanes.set(hub.row.equipment_key, (hub.row.fixed ? outdoorLanes++ : deviceLanes++) * 2);
  // Outdoor feeds to upper floors: one shared strip (plan y) between the building front and the
  // outdoor equipment, one outdoor tray height, and side risers just beyond the deck's x extent.
  const outdoorHubs = crossEntries.map(({ a, b }) => hubOf(a, b)).filter(([hub]) => hub.row.fixed);
  const outdoorFront = Math.min(...outdoorHubs.map(([hub]) => hub.row.rect.y - hub.offset));
  const outdoorY = Number.isFinite(outdoorFront) ? Math.max(frontY + 8, (frontY + 8 + outdoorFront) / 2) : frontY + 8;
  const outdoorZ = Math.max(height, ...outdoorHubs.map(([hub]) => layoutDeviceHeight(hub.row) + 6));
  const sideXs = [...extents.flatMap((room) => [room.x, room.right]), ...outdoorHubs.flatMap((pair) => pair.map((e) => e.x)),
    ...footprint ? [footprint.x, footprint.x + footprint.width] : []];
  const outdoorSides = { left: Math.min(...sideXs) - 12, right: Math.max(...sideXs) + 12 };  const routed = [...connections];
  for (const { connection, index, a, b, crossFloor } of entries) {
    const lineY = behind(a) || behind(b) ? backY : frontY;
    if (!crossFloor) {
      const forward = [roof(a.row), ...approach(a, lineY, b.x).points.reverse(), ...approach(b, lineY, a.x).points, roof(b.row)];
      routed[index] = { ...connection, corridorRoute: a.row.equipment_key.localeCompare(b.row.equipment_key) <= 0 ? forward : forward.reverse() };
      continue;
    }
    const [hub, other] = hubOf(a, b), lane = lanes.get(hub.row.equipment_key) ?? 0;
    let fromHub: PowerPlanPoint[], riser = 3, bundleLane = lane;
    if (hub.row.fixed) {
      // Outdoor feed: into the shared strip, along it to the nearer deck end, up the side riser, then
      // back along the upper floor's strip and in through the device's tray (bus or room column).
      // Risers stand on the strip just outside the deck's left or right end.
      const mid = (hub.x + other.x) / 2, side = mid - outdoorSides.left <= outdoorSides.right - mid ? "left" : "right";
      const x = outdoorSides[side], into = approach(other, outdoorY, x);
      fromHub = [roof(hub.row), at(hub, hub.x, hub.y, outdoorZ), at(hub, hub.x, outdoorY, outdoorZ), at(hub, x, outdoorY, outdoorZ),
        at(other, x, outdoorY), ...into.points, roof(other.row)];
      bundleLane = side === "left" ? 0 : 1;
    } else {
      // Device-to-device: climb in front of (or, for a panel, beside the back run of) the hub device,
      // riding the hub's nearest in-room bus out first when it has one.
      const y = behind(hub) ? backY - 4 - lane : frontY + 4 + lane;
      const out = approach(hub, y, other.x), into = approach(other, y, out.x);
      fromHub = [roof(hub.row), ...out.points.reverse(), at(other, out.x, y), ...into.points, roof(other.row)];
      riser = out.points.length;
    }
    const points = hub.row.equipment_key.localeCompare(other.row.equipment_key) <= 0 ? fromHub : [...fromHub].reverse();
    // [hub roof, above hub, riser foot, riser top]: the riser is the vertical step between floors.
    const trunk = [fromHub[0], fromHub[1], fromHub[riser], fromHub[riser + 1]];
    routed[index] = { ...connection, externalRoute: { points, trunk, bundleLane, hubEquipmentKey: hub.row.equipment_key } };
  }
  return routed;
}

/** Optimize indoor aisles and outdoor riser banks together, once per scene change. */
export function routeLayoutCables(connections: PlacedLayoutCable[], regions: LayoutRegionRecord[], floorOffsets: ReadonlyMap<string, number>,
  footprint?: PowerPlanRect): PlacedLayoutCable[] {
  const height = layoutTrayHeight(connections), plans = roomBusPlans(connections, regions, height);
  const trays = routeRoomTrunks(routeLayoutTrays(connections, regions, floorOffsets, plans, height, footprint), regions, plans);
  return chooseRoutes(trays, new Map([...roomRouteCandidates(trays, regions), ...outdoorRouteCandidates(trays, regions, floorOffsets)]));
}
