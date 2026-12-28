/**
 * Real-World Measurement, Calibration, Snap-to-Grid & Versioned Map JSON Import/Export
 * for the Hospital Indoor Map Designer (R5: pure TS, no React/RN/Expo imports).
 */
import type {
  IndoorMapBundle,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
  MeasurementUnit,
} from './indoor-types';

export const INDOOR_MAP_EXPORT_SCHEMA_VERSION = 1;
export const MAX_IMPORT_JSON_BYTES = 2 * 1024 * 1024; // 2 MB safety limit

export function metersToUnit(meters: number, unit: MeasurementUnit): number {
  if (!Number.isFinite(meters)) return 0;
  if (unit === 'cm') return Math.round(meters * 100 * 100) / 100;
  if (unit === 'mm') return Math.round(meters * 1000 * 10) / 10;
  return Math.round(meters * 1000) / 1000;
}

export function unitToMeters(value: number, unit: MeasurementUnit): number {
  if (!Number.isFinite(value)) return 0;
  if (unit === 'cm') return Math.round((value / 100) * 1000) / 1000;
  if (unit === 'mm') return Math.round((value / 1000) * 1000) / 1000;
  return Math.round(value * 1000) / 1000;
}

export function formatLength(meters: number, unit: MeasurementUnit): string {
  const val = metersToUnit(meters, unit);
  return `${val} ${unit}`;
}

export function computeAreaSqMeters(widthMeters: number, heightMeters: number): number {
  if (!Number.isFinite(widthMeters) || !Number.isFinite(heightMeters) || widthMeters <= 0 || heightMeters <= 0) {
    return 0;
  }
  return Math.round(widthMeters * heightMeters * 100) / 100;
}

export interface RotatedAABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  boundWidth: number;
  boundHeight: number;
}

/**
 * Computes the axis-aligned bounding box of a rectangle [x, x+width] × [y, y+height]
 * rotated clockwise around its center by `rotationDeg` degrees.
 */
export function computeRotatedAABB(
  x: number,
  y: number,
  width: number,
  height: number,
  rotationDeg = 0,
): RotatedAABB {
  const normDeg = ((rotationDeg % 360) + 360) % 360;
  if (normDeg === 0 || normDeg === 180) {
    return {
      minX: x,
      minY: y,
      maxX: x + width,
      maxY: y + height,
      boundWidth: width,
      boundHeight: height,
    };
  }
  const rad = (normDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const boundWidth = Math.round((width * cos + height * sin) * 1000) / 1000;
  const boundHeight = Math.round((width * sin + height * cos) * 1000) / 1000;
  const cx = x + width / 2;
  const cy = y + height / 2;
  return {
    minX: Math.round((cx - boundWidth / 2) * 1000) / 1000,
    minY: Math.round((cy - boundHeight / 2) * 1000) / 1000,
    maxX: Math.round((cx + boundWidth / 2) * 1000) / 1000,
    maxY: Math.round((cy + boundHeight / 2) * 1000) / 1000,
    boundWidth,
    boundHeight,
  };
}

export interface BoundsViolation {
  field: 'x' | 'y' | 'width' | 'height' | 'rotation_deg';
  message: string;
  maxValidValue?: number;
}

export interface ObjectBoundsCheckResult {
  valid: boolean;
  aabb: RotatedAABB;
  violations: BoundsViolation[];
  maxValidWidth: number;
  maxValidHeight: number;
  maxValidX: number;
  maxValidY: number;
}

/**
 * Strictly validates that an object (including its rotated bounding box) fits inside the floor's
 * physical dimensions [0, floorWidth] × [0, floorHeight]. Never silently mutates the input.
 */
export function validateObjectWithinFloorBounds(
  obj: { x: number; y: number; width: number; height: number; rotation_deg?: number },
  floor: { width_meters: number; height_meters: number },
  tolerance = 0.001,
): ObjectBoundsCheckResult {
  const violations: BoundsViolation[] = [];
  const fw = floor.width_meters;
  const fh = floor.height_meters;
  const rot = obj.rotation_deg ?? 0;

  if (!Number.isFinite(obj.width) || obj.width <= 0) {
    violations.push({ field: 'width', message: 'Chiều dài phải lớn hơn 0.' });
  }
  if (!Number.isFinite(obj.height) || obj.height <= 0) {
    violations.push({ field: 'height', message: 'Chiều rộng phải lớn hơn 0.' });
  }
  if (!Number.isFinite(obj.x)) {
    violations.push({ field: 'x', message: 'Tọa độ X không hợp lệ.' });
  }
  if (!Number.isFinite(obj.y)) {
    violations.push({ field: 'y', message: 'Tọa độ Y không hợp lệ.' });
  }

  const aabb = computeRotatedAABB(
    Number.isFinite(obj.x) ? obj.x : 0,
    Number.isFinite(obj.y) ? obj.y : 0,
    Number.isFinite(obj.width) && obj.width > 0 ? obj.width : 0,
    Number.isFinite(obj.height) && obj.height > 0 ? obj.height : 0,
    Number.isFinite(rot) ? rot : 0,
  );

  const maxValidWidth = Math.max(0, Math.round((fw - Math.max(0, obj.x)) * 100) / 100);
  const maxValidHeight = Math.max(0, Math.round((fh - Math.max(0, obj.y)) * 100) / 100);
  const maxValidX = Math.max(0, Math.round((fw - aabb.boundWidth) * 100) / 100);
  const maxValidY = Math.max(0, Math.round((fh - aabb.boundHeight) * 100) / 100);

  if (violations.length === 0) {
    if (aabb.minX < -tolerance) {
      violations.push({
        field: rot % 180 === 0 ? 'x' : 'rotation_deg',
        message: `Đối tượng vượt mép trái bản đồ (minX = ${aabb.minX}m < 0m).`,
        maxValidValue: 0,
      });
    }
    if (aabb.minY < -tolerance) {
      violations.push({
        field: rot % 180 === 0 ? 'y' : 'rotation_deg',
        message: `Đối tượng vượt mép trên bản đồ (minY = ${aabb.minY}m < 0m).`,
        maxValidValue: 0,
      });
    }
    if (aabb.maxX > fw + tolerance) {
      violations.push({
        field: obj.width > fw ? 'width' : aabb.maxX - obj.x > fw - obj.x ? 'width' : 'x',
        message: `Vượt chiều dài bản đồ (${aabb.maxX}m > ${fw}m). Giá trị tối đa hợp lệ: chiều dài ≤ ${maxValidWidth}m hoặc X ≤ ${maxValidX}m.`,
        maxValidValue: maxValidWidth,
      });
    }
    if (aabb.maxY > fh + tolerance) {
      violations.push({
        field: obj.height > fh ? 'height' : aabb.maxY - obj.y > fh - obj.y ? 'height' : 'y',
        message: `Vượt chiều rộng bản đồ (${aabb.maxY}m > ${fh}m). Giá trị tối đa hợp lệ: chiều rộng ≤ ${maxValidHeight}m hoặc Y ≤ ${maxValidY}m.`,
        maxValidValue: maxValidHeight,
      });
    }
  }

  return {
    valid: violations.length === 0,
    aabb,
    violations,
    maxValidWidth,
    maxValidHeight,
    maxValidX,
    maxValidY,
  };
}

export function validateNodeWithinFloorBounds(
  node: { x: number; y: number },
  floor: { width_meters: number; height_meters: number },
  tolerance = 0.001,
): { valid: boolean; message?: string } {
  if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
    return { valid: false, message: 'Tọa độ điểm định tuyến không hợp lệ.' };
  }
  if (node.x < -tolerance || node.x > floor.width_meters + tolerance) {
    return {
      valid: false,
      message: `Tọa độ X (${node.x}m) vượt phạm vi bản đồ [0, ${floor.width_meters}m].`,
    };
  }
  if (node.y < -tolerance || node.y > floor.height_meters + tolerance) {
    return {
      valid: false,
      message: `Tọa độ Y (${node.y}m) vượt phạm vi bản đồ [0, ${floor.height_meters}m].`,
    };
  }
  return { valid: true };
}

export interface FloorResizePreview {
  validDimensions: boolean;
  outOfBoundsObjects: { id: string; code: string; name: string; detail: string }[];
  outOfBoundsNodes: { id: string; label: string; detail: string }[];
}

/**
 * Previews resizing a floor to (newWidth, newHeight) without deleting or mutating any existing objects/nodes.
 * Reports every object and node that would fall outside the new floor boundaries.
 */
export function previewFloorResize(
  newWidthMeters: number,
  newHeightMeters: number,
  floorObjects: readonly Pick<IndoorMapObject, 'id' | 'code' | 'name' | 'x' | 'y' | 'width' | 'height' | 'rotation_deg' | 'is_active'>[],
  floorNodes: readonly Pick<IndoorNavNode, 'id' | 'label' | 'x' | 'y' | 'is_active'>[],
): FloorResizePreview {
  if (!Number.isFinite(newWidthMeters) || newWidthMeters <= 0 || !Number.isFinite(newHeightMeters) || newHeightMeters <= 0) {
    return { validDimensions: false, outOfBoundsObjects: [], outOfBoundsNodes: [] };
  }
  const targetFloor = { width_meters: newWidthMeters, height_meters: newHeightMeters };
  const outOfBoundsObjects: FloorResizePreview['outOfBoundsObjects'] = [];
  for (const obj of floorObjects) {
    if (!obj.is_active) continue;
    const check = validateObjectWithinFloorBounds(obj, targetFloor);
    if (!check.valid) {
      outOfBoundsObjects.push({
        id: obj.id,
        code: obj.code,
        name: obj.name || obj.code || obj.id,
        detail: check.violations.map((v) => v.message).join(' '),
      });
    }
  }
  const outOfBoundsNodes: FloorResizePreview['outOfBoundsNodes'] = [];
  for (const node of floorNodes) {
    if (!node.is_active) continue;
    const check = validateNodeWithinFloorBounds(node, targetFloor);
    if (!check.valid) {
      outOfBoundsNodes.push({
        id: node.id,
        label: node.label || node.id,
        detail: check.message ?? 'Nằm ngoài phạm vi bản đồ mới.',
      });
    }
  }
  return { validDimensions: true, outOfBoundsObjects, outOfBoundsNodes };
}

export interface CalibrationPoint {
  xPx: number;
  yPx: number;
}

export interface CalibrationResult {
  ok: true;
  pixelDistance: number;
  realDistanceMeters: number;
  pixelsPerMeter: number;
}

export type CalibrationOutcome =
  | CalibrationResult
  | { ok: false; errorCode: 'INVALID_POINTS' | 'INVALID_DISTANCE' };

/**
 * Computes pixels-per-meter scale from two points picked on a floorplan blueprint
 * and the known real-world distance between them.
 */
export function calibrateFromTwoPoints(
  p1: CalibrationPoint,
  p2: CalibrationPoint,
  realDistanceValue: number,
  unit: MeasurementUnit = 'm',
): CalibrationOutcome {
  if (
    !Number.isFinite(p1.xPx) ||
    !Number.isFinite(p1.yPx) ||
    !Number.isFinite(p2.xPx) ||
    !Number.isFinite(p2.yPx)
  ) {
    return { ok: false, errorCode: 'INVALID_POINTS' };
  }
  const pixelDistance = Math.hypot(p2.xPx - p1.xPx, p2.yPx - p1.yPx);
  if (pixelDistance < 1) {
    return { ok: false, errorCode: 'INVALID_POINTS' };
  }
  const realDistanceMeters = unitToMeters(realDistanceValue, unit);
  if (!Number.isFinite(realDistanceMeters) || realDistanceMeters <= 0) {
    return { ok: false, errorCode: 'INVALID_DISTANCE' };
  }
  const pixelsPerMeter = Math.round((pixelDistance / realDistanceMeters) * 1000) / 1000;
  return {
    ok: true,
    pixelDistance: Math.round(pixelDistance * 100) / 100,
    realDistanceMeters,
    pixelsPerMeter,
  };
}

export function pixelsToMeters(pixels: number, pixelsPerMeter: number): number {
  if (!Number.isFinite(pixels) || !Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0) return 0;
  return Math.round((pixels / pixelsPerMeter) * 1000) / 1000;
}

export function metersToPixels(meters: number, pixelsPerMeter: number): number {
  if (!Number.isFinite(meters) || !Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0) return 0;
  return Math.round(meters * pixelsPerMeter * 100) / 100;
}

export function snapToGrid(valueMeters: number, gridSizeMeters: number, enabled: boolean): number {
  if (!enabled || !Number.isFinite(gridSizeMeters) || gridSizeMeters <= 0) {
    return Math.round(valueMeters * 100) / 100;
  }
  return Math.round(Math.round(valueMeters / gridSizeMeters) * gridSizeMeters * 1000) / 1000;
}

/**
 * Snaps a candidate (x, y) to nearby object edges within `thresholdMeters` when snap-to-objects is enabled.
 */
export function snapToNearbyObjects(
  x: number,
  y: number,
  width: number,
  height: number,
  others: readonly Pick<IndoorMapObject, 'id' | 'x' | 'y' | 'width' | 'height'>[],
  excludeId: string | null,
  thresholdMeters = 0.4,
): { x: number; y: number } {
  let snappedX = x;
  let snappedY = y;
  let bestDx = thresholdMeters;
  let bestDy = thresholdMeters;

  for (const o of others) {
    if (o.id === excludeId) continue;
    const xCandidates = [o.x, o.x + o.width, o.x - width, o.x + o.width - width];
    for (const cx of xCandidates) {
      const dx = Math.abs(x - cx);
      if (dx < bestDx) {
        bestDx = dx;
        snappedX = Math.round(cx * 100) / 100;
      }
    }
    const yCandidates = [o.y, o.y + o.height, o.y - height, o.y + o.height - height];
    for (const cy of yCandidates) {
      const dy = Math.abs(y - cy);
      if (dy < bestDy) {
        bestDy = dy;
        snappedY = Math.round(cy * 100) / 100;
      }
    }
  }
  return { x: snappedX, y: snappedY };
}

/**
 * Solid architectural object types that MUST NOT overlap each other or block corridors.
 */
export const SOLID_ROOM_OBJECT_TYPES: ReadonlySet<IndoorMapObject['object_type']> = new Set([
  'room',
  'doctor_office',
  'lab',
  'ultrasound',
  'xray',
  'reception',
  'payment',
  'restroom',
  'pharmacy',
  'elevator',
  'stairs',
  'escalator',
  'emergency',
  'restricted_area',
  'utility',
]);

export interface OverlapConflict {
  otherId: string;
  otherCode: string;
  otherName: string;
  otherType: IndoorMapObject['object_type'];
  overlapWidth: number;
  overlapHeight: number;
}

/**
 * Detects unintended spatial overlap between a candidate solid object and existing active objects
 * on the same floor (including blocking a corridor). Uses rotated AABBs with a small tolerance
 * so touching edges (shared walls) are allowed while actual penetration is rejected.
 */
export function findOverlappingObjects(
  candidate: {
    object_type: IndoorMapObject['object_type'];
    x: number;
    y: number;
    width: number;
    height: number;
    rotation_deg?: number;
  },
  floorObjects: readonly Pick<
    IndoorMapObject,
    'id' | 'object_type' | 'code' | 'name' | 'x' | 'y' | 'width' | 'height' | 'rotation_deg' | 'is_active'
  >[],
  excludeId: string | null,
  tolerance = 0.12,
): OverlapConflict[] {
  const isCandidateSolid = SOLID_ROOM_OBJECT_TYPES.has(candidate.object_type);
  const isCandidateCorridor = candidate.object_type === 'corridor';
  if (!isCandidateSolid && !isCandidateCorridor) return [];

  const a = computeRotatedAABB(
    candidate.x,
    candidate.y,
    candidate.width,
    candidate.height,
    candidate.rotation_deg ?? 0,
  );
  const conflicts: OverlapConflict[] = [];

  for (const other of floorObjects) {
    if (!other.is_active || other.id === excludeId) continue;
    const isOtherSolid = SOLID_ROOM_OBJECT_TYPES.has(other.object_type);
    const isOtherCorridor = other.object_type === 'corridor';

    // Check solid-vs-solid or solid-vs-corridor (corridor-vs-corridor T-junctions are allowed)
    const shouldCheck =
      (isCandidateSolid && (isOtherSolid || isOtherCorridor)) ||
      (isCandidateCorridor && isOtherSolid);
    if (!shouldCheck) continue;

    const b = computeRotatedAABB(other.x, other.y, other.width, other.height, other.rotation_deg ?? 0);
    const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
    const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
    if (overlapX > tolerance && overlapY > tolerance) {
      conflicts.push({
        otherId: other.id,
        otherCode: other.code,
        otherName: other.name || other.code || other.id,
        otherType: other.object_type,
        overlapWidth: Math.round(overlapX * 100) / 100,
        overlapHeight: Math.round(overlapY * 100) / 100,
      });
    }
  }
  return conflicts;
}

export interface IndoorMapExportJson {
  schemaVersion: number;
  exportedAt: string;
  branchId: string;
  sourceVersionNumber: number;
  title: string;
  notes: string;
  objects: IndoorMapObject[];
  nodes: IndoorNavNode[];
  edges: IndoorNavEdge[];
}

export function serializeIndoorMapExport(bundle: IndoorMapBundle): string {
  const payload: IndoorMapExportJson = {
    schemaVersion: INDOOR_MAP_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    branchId: bundle.branchId,
    sourceVersionNumber: bundle.version.version_number,
    title: bundle.version.title,
    notes: bundle.version.notes,
    objects: bundle.objects,
    nodes: bundle.nodes,
    edges: bundle.edges,
  };
  return JSON.stringify(payload, null, 2);
}

export type MapImportValidationResult =
  | { ok: true; payload: IndoorMapExportJson }
  | { ok: false; errorCode: 'FILE_TOO_LARGE' | 'INVALID_JSON' | 'UNSUPPORTED_SCHEMA' | 'INVALID_STRUCTURE' | 'INVALID_REFERENCES'; detail: string };

export function parseAndValidateIndoorMapImport(
  rawJson: string,
  allowedFloorIds?: ReadonlySet<string>,
): MapImportValidationResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, errorCode: 'INVALID_JSON', detail: 'Dữ liệu JSON trống.' };
  }
  if (rawJson.length > MAX_IMPORT_JSON_BYTES) {
    return { ok: false, errorCode: 'FILE_TOO_LARGE', detail: 'Kích thước file vượt quá giới hạn 2 MB.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, errorCode: 'INVALID_JSON', detail: 'File không đúng định dạng JSON hợp lệ.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, errorCode: 'INVALID_STRUCTURE', detail: 'Cấu trúc JSON bản đồ không hợp lệ.' };
  }
  const obj = parsed as Partial<IndoorMapExportJson>;
  if (obj.schemaVersion !== INDOOR_MAP_EXPORT_SCHEMA_VERSION) {
    return { ok: false, errorCode: 'UNSUPPORTED_SCHEMA', detail: `Phiên bản schema không được hỗ trợ (${String(obj.schemaVersion)}).` };
  }
  if (!Array.isArray(obj.objects) || !Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) {
    return { ok: false, errorCode: 'INVALID_STRUCTURE', detail: 'Thiếu danh sách objects, nodes hoặc edges.' };
  }

  const nodeIds = new Set<string>();
  for (const n of obj.nodes) {
    if (!n || typeof n.id !== 'string' || !Number.isFinite(n.x) || !Number.isFinite(n.y) || n.x < 0 || n.y < 0) {
      return { ok: false, errorCode: 'INVALID_STRUCTURE', detail: 'Điểm định tuyến (node) có tọa độ không hợp lệ.' };
    }
    if (allowedFloorIds && !allowedFloorIds.has(n.floor_id)) {
      return { ok: false, errorCode: 'INVALID_REFERENCES', detail: `Điểm định tuyến "${n.id}" trỏ tới tầng "${n.floor_id}" không tồn tại trong chi nhánh.` };
    }
    nodeIds.add(n.id);
  }

  for (const o of obj.objects) {
    if (
      !o ||
      typeof o.id !== 'string' ||
      !Number.isFinite(o.x) ||
      !Number.isFinite(o.y) ||
      !Number.isFinite(o.width) ||
      !Number.isFinite(o.height) ||
      o.width <= 0 ||
      o.height <= 0
    ) {
      return { ok: false, errorCode: 'INVALID_STRUCTURE', detail: 'Đối tượng bản đồ có tọa độ hoặc kích thước không hợp lệ.' };
    }
    if (allowedFloorIds && !allowedFloorIds.has(o.floor_id)) {
      return { ok: false, errorCode: 'INVALID_REFERENCES', detail: `Đối tượng "${o.name || o.id}" trỏ tới tầng "${o.floor_id}" không tồn tại.` };
    }
  }

  for (const e of obj.edges) {
    if (!e || typeof e.id !== 'string' || !nodeIds.has(e.from_node_id) || !nodeIds.has(e.to_node_id)) {
      return { ok: false, errorCode: 'INVALID_REFERENCES', detail: `Đoạn đường "${e?.id ?? ''}" trỏ tới node không tồn tại.` };
    }
    if (!Number.isFinite(e.distance_meters) || e.distance_meters <= 0) {
      return { ok: false, errorCode: 'INVALID_STRUCTURE', detail: `Đoạn đường "${e.id}" có khoảng cách không hợp lệ.` };
    }
  }

  return {
    ok: true,
    payload: {
      schemaVersion: INDOOR_MAP_EXPORT_SCHEMA_VERSION,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      branchId: typeof obj.branchId === 'string' ? obj.branchId : '',
      sourceVersionNumber: typeof obj.sourceVersionNumber === 'number' ? obj.sourceVersionNumber : 1,
      title: typeof obj.title === 'string' ? obj.title : 'Bản đồ nhập từ JSON',
      notes: typeof obj.notes === 'string' ? obj.notes : '',
      objects: obj.objects,
      nodes: obj.nodes,
      edges: obj.edges,
    },
  };
}
