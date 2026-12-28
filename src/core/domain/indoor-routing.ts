/**
 * Multi-Building, Multi-Floor Hospital Indoor Routing Engine (A* / Dijkstra)
 * & Geometric Vietnamese Turn-by-Turn Instruction Generator (R5: pure TS).
 *
 * Guarantees:
 * - Never draws a straight line across walls or rooms; strictly traverses valid open NavigationEdges.
 * - Supports shortest, fewest_floor_changes, prefer_elevator, and strict wheelchair mode.
 * - Generates real turn-by-turn Vietnamese instructions purely from graph coordinates,
 *   vector cross-products (left/right/straight), floor transitions, and nearby landmarks.
 */
import type {
  IndoorBuilding,
  IndoorFloor,
  IndoorMapBundle,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
  IndoorRoute,
  IndoorRouteCriteria,
  IndoorRouteResult,
  IndoorRouteStep,
  IndoorStepAction,
  ResolvedIndoorPosition,
} from './indoor-types';

const WALK_SPEED_M_PER_SEC = 1.1; // Calm hospital walking speed (~4 km/h)
const ELEVATOR_WAIT_SECONDS = 25;
const STAIRS_FLOOR_SECONDS = 18;

interface AdjEntry {
  edge: IndoorNavEdge;
  toNodeId: string;
}

function euclidean(a: IndoorNavNode, b: IndoorNavNode): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

function isEdgeAllowed(edge: IndoorNavEdge, criteria: IndoorRouteCriteria): boolean {
  if (!edge.is_open || edge.is_restricted) return false;
  if (criteria === 'wheelchair') {
    if (!edge.wheelchair_accessible) return false;
    if (edge.edge_type === 'stairs' || edge.edge_type === 'escalator') return false;
  }
  return true;
}

function edgeWeight(edge: IndoorNavEdge, from: IndoorNavNode, to: IndoorNavNode, criteria: IndoorRouteCriteria): number {
  const base = Math.max(0.5, edge.distance_meters || euclidean(from, to));
  const isFloorChange = from.floor_id !== to.floor_id;

  if (criteria === 'fewest_floor_changes' && isFloorChange) {
    return base + 120;
  }
  if (criteria === 'prefer_elevator') {
    if (edge.edge_type === 'stairs') return base + 80;
    if (edge.edge_type === 'escalator') return base + 30;
    if (edge.edge_type === 'elevator') return base + 5;
  }
  if (criteria === 'wheelchair') {
    if (edge.edge_type === 'elevator') return base + 4;
  }
  return base;
}

/**
 * Admissible A* heuristic: same-floor Euclidean distance; cross-floor minimum vertical effort.
 */
function heuristic(node: IndoorNavNode, goal: IndoorNavNode): number {
  if (node.floor_id === goal.floor_id) {
    return euclidean(node, goal);
  }
  return 4;
}

/** Computes a signed turn angle in degrees in [-180, 180] from vector (prev→curr) to (curr→next). */
function computeTurnAngleDeg(prev: IndoorNavNode, curr: IndoorNavNode, next: IndoorNavNode): number {
  const v1x = curr.x - prev.x;
  const v1y = curr.y - prev.y;
  const v2x = next.x - curr.x;
  const v2y = next.y - curr.y;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 0.01 || len2 < 0.01) return 0;

  const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
  // Note: floor coordinate system has +X right, +Y down (screen/plan coordinates).
  // In +Y-down coordinates, cross = v1x*v2y - v1y*v2x > 0 means clockwise = RIGHT turn; < 0 means LEFT turn.
  const cross = (v1x * v2y - v1y * v2x) / (len1 * len2);
  const rad = Math.atan2(cross, Math.max(-1, Math.min(1, dot)));
  return (rad * 180) / Math.PI;
}

function angleToTurnAction(angleDeg: number): IndoorStepAction {
  const abs = Math.abs(angleDeg);
  if (abs < 28) return 'straight';
  if (abs > 145) return 'u_turn';
  if (angleDeg > 0) {
    return abs < 60 ? 'slight_right' : 'turn_right';
  }
  return abs < 60 ? 'slight_left' : 'turn_left';
}

function determineRoomSide(
  approachFrom: IndoorNavNode | null,
  doorNode: IndoorNavNode,
  room: IndoorMapObject | null,
): 'trái' | 'phải' | 'trước mặt' {
  if (!approachFrom || !room) return 'trước mặt';
  const roomCx = room.x + room.width / 2;
  const roomCy = room.y + room.height / 2;
  const v1x = doorNode.x - approachFrom.x;
  const v1y = doorNode.y - approachFrom.y;
  const v2x = roomCx - doorNode.x;
  const v2y = roomCy - doorNode.y;
  const cross = v1x * v2y - v1y * v2x;
  if (Math.abs(cross) < 0.15) return 'trước mặt';
  return cross > 0 ? 'phải' : 'trái';
}

function findNearestLandmarkLabel(
  node: IndoorNavNode,
  objects: readonly IndoorMapObject[],
  excludeRoomId: string | null,
): string {
  if (node.label.trim()) return node.label.trim();
  let best: IndoorMapObject | null = null;
  let bestDist = 8; // within 8 meters
  for (const obj of objects) {
    if (!obj.is_active || obj.floor_id !== node.floor_id || obj.id === excludeRoomId) continue;
    if (obj.object_type === 'wall' || obj.object_type === 'corridor') continue;
    const cx = obj.x + obj.width / 2;
    const cy = obj.y + obj.height / 2;
    const d = Math.hypot(cx - node.x, cy - node.y);
    if (d < bestDist && obj.name.trim()) {
      bestDist = d;
      best = obj;
    }
  }
  return best ? best.name : '';
}

function roundMeters(m: number): number {
  return Math.max(1, Math.round(m));
}

function runShortestPath(
  bundle: IndoorMapBundle,
  startNodeId: string,
  goalNodeId: string,
  criteria: IndoorRouteCriteria,
  penalizedEdgeIds?: ReadonlySet<string>,
): { nodeIds: string[]; edgeIds: string[]; totalDistance: number } | null {
  const activeBuildingIds = new Set(
    bundle.buildings.filter((b) => (b.status ? b.status === 'active' : b.is_active)).map((b) => b.id),
  );
  const activeFloorIds = new Set(
    bundle.floors
      .filter((f) => (f.status ? f.status === 'active' : f.is_active) && activeBuildingIds.has(f.building_id))
      .map((f) => f.id),
  );
  const activeNodes = bundle.nodes.filter(
    (n) => n.is_active && activeBuildingIds.has(n.building_id) && activeFloorIds.has(n.floor_id),
  );
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const startNode = nodeById.get(startNodeId);
  const goalNode = nodeById.get(goalNodeId);
  if (!startNode || !goalNode) return null;

  if (startNodeId === goalNodeId) {
    return { nodeIds: [startNodeId], edgeIds: [], totalDistance: 0 };
  }

  const adj = new Map<string, AdjEntry[]>();
  for (const n of activeNodes) adj.set(n.id, []);

  for (const edge of bundle.edges) {
    if (!isEdgeAllowed(edge, criteria)) continue;
    if (!nodeById.has(edge.from_node_id) || !nodeById.has(edge.to_node_id)) continue;
    adj.get(edge.from_node_id)!.push({ edge, toNodeId: edge.to_node_id });
    if (edge.is_bidirectional) {
      adj.get(edge.to_node_id)!.push({ edge, toNodeId: edge.from_node_id });
    }
  }

  const gScore = new Map<string, number>([[startNodeId, 0]]);
  const fScore = new Map<string, number>([[startNodeId, heuristic(startNode, goalNode)]]);
  const cameFrom = new Map<string, { prevNodeId: string; edge: IndoorNavEdge }>();
  const openSet = new Set<string>([startNodeId]);
  const closedSet = new Set<string>();

  while (openSet.size > 0) {
    let currentId: string | null = null;
    let bestF = Infinity;
    for (const candidate of openSet) {
      const f = fScore.get(candidate) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        currentId = candidate;
      }
    }
    if (!currentId) break;
    if (currentId === goalNodeId) {
      // Reconstruct path
      const nodeIds: string[] = [currentId];
      const edgeIds: string[] = [];
      let totalDistance = 0;
      let cursor = currentId;
      while (cameFrom.has(cursor)) {
        const prev = cameFrom.get(cursor)!;
        edgeIds.unshift(prev.edge.id);
        nodeIds.unshift(prev.prevNodeId);
        totalDistance += prev.edge.distance_meters;
        cursor = prev.prevNodeId;
      }
      return { nodeIds, edgeIds, totalDistance: Math.round(totalDistance * 10) / 10 };
    }

    openSet.delete(currentId);
    closedSet.add(currentId);
    const currNode = nodeById.get(currentId)!;
    const currG = gScore.get(currentId) ?? Infinity;

    for (const { edge, toNodeId } of adj.get(currentId) ?? []) {
      if (closedSet.has(toNodeId)) continue;
      const nbNode = nodeById.get(toNodeId)!;
      const penalty = penalizedEdgeIds?.has(edge.id) ? 35 : 0;
      const tentativeG = currG + edgeWeight(edge, currNode, nbNode, criteria) + penalty;
      if (tentativeG < (gScore.get(toNodeId) ?? Infinity)) {
        cameFrom.set(toNodeId, { prevNodeId: currentId, edge });
        gScore.set(toNodeId, tentativeG);
        fScore.set(toNodeId, tentativeG + heuristic(nbNode, goalNode));
        openSet.add(toNodeId);
      }
    }
  }

  return null;
}

function buildRouteSteps(
  bundle: IndoorMapBundle,
  nodeIds: string[],
  edgeIds: string[],
  destinationRoom: IndoorMapObject | null,
  destinationLabel: string,
): IndoorRouteStep[] {
  const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(bundle.edges.map((e) => [e.id, e]));
  const floorById = new Map<string, IndoorFloor>(bundle.floors.map((f) => [f.id, f]));
  const buildingById = new Map<string, IndoorBuilding>(bundle.buildings.map((b) => [b.id, b]));

  const steps: IndoorRouteStep[] = [];
  const startNode = nodeById.get(nodeIds[0]);
  if (!startNode) return steps;

  const startFloor = floorById.get(startNode.floor_id);
  const startBuilding = buildingById.get(startNode.building_id);
  const startLandmark = findNearestLandmarkLabel(startNode, bundle.objects, destinationRoom?.id ?? null) || 'điểm xuất phát';

  steps.push({
    index: 0,
    action: 'start',
    distanceMeters: 0,
    buildingId: startNode.building_id,
    buildingName: startBuilding?.name ?? '',
    floorId: startNode.floor_id,
    floorNumber: startFloor?.floor_number ?? 1,
    floorName: startFloor?.name ?? '',
    fromNodeId: startNode.id,
    toNodeId: startNode.id,
    landmarkHint: startLandmark,
    instructionVi: `Bạn đang ở ${startLandmark}, ${startFloor?.name ?? ''}, ${startBuilding?.name ?? ''}.`,
    voiceTextVi: `Bắt đầu từ ${startLandmark}, ${startFloor?.name ?? ''}, ${startBuilding?.name ?? ''}.`,
    edgeIds: [],
    nodeIds: [startNode.id],
  });

  if (nodeIds.length === 1) {
    steps.push({
      index: 1,
      action: 'arrive',
      distanceMeters: 0,
      buildingId: startNode.building_id,
      buildingName: startBuilding?.name ?? '',
      floorId: startNode.floor_id,
      floorNumber: startFloor?.floor_number ?? 1,
      floorName: startFloor?.name ?? '',
      fromNodeId: startNode.id,
      toNodeId: startNode.id,
      landmarkHint: destinationLabel,
      instructionVi: `Bạn đã ở ngay tại ${destinationLabel}.`,
      voiceTextVi: `Bạn đã đến ${destinationLabel}.`,
      edgeIds: [],
      nodeIds: [startNode.id],
    });
    return steps;
  }

  let i = 0;
  while (i < edgeIds.length) {
    const edge = edgeById.get(edgeIds[i])!;
    const fromNode = nodeById.get(nodeIds[i])!;
    const toNode = nodeById.get(nodeIds[i + 1])!;
    const fromFloor = floorById.get(fromNode.floor_id);
    const toFloor = floorById.get(toNode.floor_id);
    const fromBuilding = buildingById.get(fromNode.building_id);
    const toBuilding = buildingById.get(toNode.building_id);

    // Case 1: Vertical connector (elevator / stairs / escalator) — merge consecutive vertical hops in same shaft
    if (fromNode.floor_id !== toNode.floor_id && (edge.edge_type === 'elevator' || edge.edge_type === 'stairs' || edge.edge_type === 'escalator')) {
      const startVerticalIdx = i;
      const vEdgeIds = [edge.id];
      const vNodeIds = [fromNode.id, toNode.id];
      let vDist = edge.distance_meters;
      let endNode = toNode;
      while (
        i + 1 < edgeIds.length &&
        edgeById.get(edgeIds[i + 1])?.edge_type === edge.edge_type &&
        nodeById.get(nodeIds[i + 1])!.floor_id !== nodeById.get(nodeIds[i + 2])!.floor_id
      ) {
        i++;
        const nextEdge = edgeById.get(edgeIds[i])!;
        endNode = nodeById.get(nodeIds[i + 1])!;
        vEdgeIds.push(nextEdge.id);
        vNodeIds.push(endNode.id);
        vDist += nextEdge.distance_meters;
      }
      const endFloor = floorById.get(endNode.floor_id);
      const goingUp = (endFloor?.floor_number ?? 0) > (fromFloor?.floor_number ?? 0);
      const dirWord = goingUp ? 'lên' : 'xuống';
      const action: IndoorStepAction =
        edge.edge_type === 'elevator'
          ? 'take_elevator'
          : edge.edge_type === 'stairs'
            ? 'take_stairs'
            : 'take_escalator';
      const mediumLabel =
        edge.edge_type === 'elevator' ? 'thang máy' : edge.edge_type === 'stairs' ? 'cầu thang bộ' : 'thang cuốn';
      const connectorName = fromNode.label || mediumLabel;

      steps.push({
        index: steps.length,
        action,
        distanceMeters: roundMeters(vDist),
        buildingId: fromNode.building_id,
        buildingName: fromBuilding?.name ?? '',
        floorId: fromNode.floor_id,
        floorNumber: fromFloor?.floor_number ?? 1,
        floorName: fromFloor?.name ?? '',
        toFloorId: endNode.floor_id,
        toFloorNumber: endFloor?.floor_number ?? 1,
        toFloorName: endFloor?.name ?? '',
        fromNodeId: nodeIds[startVerticalIdx],
        toNodeId: endNode.id,
        landmarkHint: connectorName,
        instructionVi: `Đi ${mediumLabel} (${connectorName}) ${dirWord} ${endFloor?.name ?? ''}.`,
        voiceTextVi: `Đi ${mediumLabel} ${dirWord} ${endFloor?.name ?? ''}.`,
        edgeIds: vEdgeIds,
        nodeIds: vNodeIds,
      });
      i++;
      continue;
    }

    // Case 2: Building bridge / outdoor connector between two buildings
    if (fromNode.building_id !== toNode.building_id) {
      const dist = roundMeters(edge.distance_meters);
      steps.push({
        index: steps.length,
        action: 'change_building',
        distanceMeters: dist,
        buildingId: fromNode.building_id,
        buildingName: fromBuilding?.name ?? '',
        floorId: fromNode.floor_id,
        floorNumber: fromFloor?.floor_number ?? 1,
        floorName: fromFloor?.name ?? '',
        toFloorId: toNode.floor_id,
        toFloorNumber: toFloor?.floor_number ?? 1,
        toFloorName: toFloor?.name ?? '',
        fromNodeId: fromNode.id,
        toNodeId: toNode.id,
        landmarkHint: toBuilding?.name ?? 'tòa nhà kế tiếp',
        instructionVi: `Đi qua lối nối sang ${toBuilding?.name ?? ''} (${toFloor?.name ?? ''}) khoảng ${dist} m.`,
        voiceTextVi: `Sang ${toBuilding?.name ?? ''}, khoảng ${dist} mét.`,
        edgeIds: [edge.id],
        nodeIds: [fromNode.id, toNode.id],
      });
      i++;
      continue;
    }

    // Case 3: Horizontal walking segment — determine turn action relative to previous horizontal segment
    let action: IndoorStepAction = 'straight';
    if (i > 0) {
      const prevNode = nodeById.get(nodeIds[i - 1])!;
      if (prevNode.floor_id === fromNode.floor_id && prevNode.building_id === fromNode.building_id) {
        const angle = computeTurnAngleDeg(prevNode, fromNode, toNode);
        action = angleToTurnAction(angle);
      }
    }

    // Merge consecutive straight horizontal edges on the same floor into one clean walking instruction
    const segEdgeIds = [edge.id];
    const segNodeIds = [fromNode.id, toNode.id];
    let segDist = edge.distance_meters;
    let endNode = toNode;

    while (i + 1 < edgeIds.length) {
      const nextEdge = edgeById.get(edgeIds[i + 1])!;
      const nextTo = nodeById.get(nodeIds[i + 2])!;
      if (
        nextTo.floor_id !== endNode.floor_id ||
        nextTo.building_id !== endNode.building_id ||
        nextEdge.edge_type === 'elevator' ||
        nextEdge.edge_type === 'stairs' ||
        nextEdge.edge_type === 'escalator'
      ) {
        break;
      }
      const prevForAngle = nodeById.get(segNodeIds[segNodeIds.length - 2])!;
      const nextAngle = computeTurnAngleDeg(prevForAngle, endNode, nextTo);
      if (angleToTurnAction(nextAngle) !== 'straight') {
        break;
      }
      i++;
      segEdgeIds.push(nextEdge.id);
      segNodeIds.push(nextTo.id);
      segDist += nextEdge.distance_meters;
      endNode = nextTo;
    }

    const roundedDist = roundMeters(segDist);
    const landmarkAtStart = findNearestLandmarkLabel(fromNode, bundle.objects, destinationRoom?.id ?? null);
    const landmarkAtEnd = findNearestLandmarkLabel(endNode, bundle.objects, destinationRoom?.id ?? null);

    let verb = 'Đi thẳng theo hành lang';
    if (action === 'turn_left') verb = landmarkAtStart ? `Rẽ trái tại ${landmarkAtStart}` : 'Rẽ trái';
    else if (action === 'turn_right') verb = landmarkAtStart ? `Rẽ phải tại ${landmarkAtStart}` : 'Rẽ phải';
    else if (action === 'slight_left') verb = 'Chếch sang trái';
    else if (action === 'slight_right') verb = 'Chếch sang phải';
    else if (action === 'u_turn') verb = 'Quay đầu lại';

    const targetSuffix =
      landmarkAtEnd && landmarkAtEnd !== landmarkAtStart && endNode.id !== nodeIds[nodeIds.length - 1]
        ? ` hướng về ${landmarkAtEnd}`
        : '';

    const instructionVi = `${verb}${targetSuffix} khoảng ${roundedDist} m.`;
    const voiceTextVi = `${verb}, khoảng ${roundedDist} mét.`;

    steps.push({
      index: steps.length,
      action,
      distanceMeters: roundedDist,
      buildingId: fromNode.building_id,
      buildingName: fromBuilding?.name ?? '',
      floorId: fromNode.floor_id,
      floorNumber: fromFloor?.floor_number ?? 1,
      floorName: fromFloor?.name ?? '',
      fromNodeId: fromNode.id,
      toNodeId: endNode.id,
      landmarkHint: landmarkAtEnd || landmarkAtStart || fromFloor?.name || '',
      instructionVi,
      voiceTextVi,
      edgeIds: segEdgeIds,
      nodeIds: segNodeIds,
    });
    i++;
  }

  // Final arrival step with geometric left/right side detection
  const lastNode = nodeById.get(nodeIds[nodeIds.length - 1])!;
  const prevLastNode = nodeIds.length >= 2 ? nodeById.get(nodeIds[nodeIds.length - 2]) ?? null : null;
  const lastFloor = floorById.get(lastNode.floor_id);
  const lastBuilding = buildingById.get(lastNode.building_id);
  const side =
    prevLastNode && prevLastNode.floor_id === lastNode.floor_id
      ? determineRoomSide(prevLastNode, lastNode, destinationRoom)
      : 'trước mặt';

  const sidePhrase =
    side === 'trái' ? 'nằm bên trái' : side === 'phải' ? 'nằm bên phải' : 'ở ngay phía trước';

  steps.push({
    index: steps.length,
    action: 'arrive',
    distanceMeters: 0,
    buildingId: lastNode.building_id,
    buildingName: lastBuilding?.name ?? '',
    floorId: lastNode.floor_id,
    floorNumber: lastFloor?.floor_number ?? 1,
    floorName: lastFloor?.name ?? '',
    fromNodeId: lastNode.id,
    toNodeId: lastNode.id,
    landmarkHint: destinationLabel,
    instructionVi: `${destinationLabel} ${sidePhrase} (${lastFloor?.name ?? ''}, ${lastBuilding?.name ?? ''}).`,
    voiceTextVi: `Đã đến nơi. ${destinationLabel} ${sidePhrase}.`,
    edgeIds: [],
    nodeIds: [lastNode.id],
  });

  return steps;
}

export function computeIndoorRoute(
  bundle: IndoorMapBundle,
  params: {
    startNodeId: string;
    destinationRoomId?: string | null;
    destinationNodeId?: string | null;
    criteria?: IndoorRouteCriteria;
  },
): IndoorRouteResult {
  const criteria: IndoorRouteCriteria = params.criteria ?? 'shortest';
  const activeBuildingIds = new Set(
    bundle.buildings.filter((b) => (b.status ? b.status === 'active' : b.is_active)).map((b) => b.id),
  );
  const activeFloorIds = new Set(
    bundle.floors
      .filter((f) => (f.status ? f.status === 'active' : f.is_active) && activeBuildingIds.has(f.building_id))
      .map((f) => f.id),
  );
  const suggestedStarts = bundle.nodes
    .filter(
      (n) =>
        n.is_active &&
        (n.node_type === 'entrance' || n.is_public_start) &&
        activeBuildingIds.has(n.building_id) &&
        activeFloorIds.has(n.floor_id) &&
        n.id !== params.startNodeId,
    )
    .slice(0, 3)
    .map((n) => ({ id: n.id, label: n.label || n.id }));

  const startNode = bundle.nodes.find(
    (n) => n.id === params.startNodeId && n.is_active && activeBuildingIds.has(n.building_id) && activeFloorIds.has(n.floor_id),
  );
  if (!startNode) {
    return {
      ok: false,
      errorCode: 'START_NODE_NOT_FOUND',
      detail: 'Không tìm thấy điểm xuất phát hợp lệ (hoặc tòa nhà/tầng đang tạm ngưng).',
      suggestedStarts,
    };
  }

  let destinationRoom: IndoorMapObject | null = null;
  let destinationNodeId = params.destinationNodeId ?? null;
  let destinationLabel = '';

  if (params.destinationRoomId) {
    const rawRoom = bundle.objects.find((o) => o.id === params.destinationRoomId);
    if (!rawRoom) {
      return { ok: false, errorCode: 'DESTINATION_NOT_FOUND', detail: 'Không tìm thấy phòng khám đích trên bản đồ.' };
    }
    if (!activeBuildingIds.has(rawRoom.building_id) || !activeFloorIds.has(rawRoom.floor_id)) {
      return { ok: false, errorCode: 'ROOM_INACTIVE', detail: 'Tòa nhà hoặc tầng chứa phòng khám này đang tạm ngưng hoạt động.' };
    }
    if (!rawRoom.is_active || !rawRoom.is_visible || rawRoom.is_restricted) {
      return {
        ok: false,
        errorCode: 'ROOM_INACTIVE',
        detail: rawRoom.is_restricted
          ? 'Phòng thuộc khu vực hạn chế, không cho phép dẫn đường công cộng.'
          : 'Phòng khám hiện đang đóng cửa hoặc ngừng hoạt động.',
      };
    }
    destinationRoom = rawRoom;
    destinationNodeId = rawRoom.entry_node_id;
    destinationLabel = rawRoom.code ? `${rawRoom.name} (${rawRoom.code})` : rawRoom.name;
  }

  const destNode = destinationNodeId
    ? bundle.nodes.find(
        (n) => n.id === destinationNodeId && n.is_active && activeBuildingIds.has(n.building_id) && activeFloorIds.has(n.floor_id),
      )
    : null;
  if (!destNode) {
    return {
      ok: false,
      errorCode: 'DESTINATION_NOT_FOUND',
      detail: 'Phòng đích chưa có điểm định tuyến hợp lệ trên bản đồ.',
    };
  }
  if (!destinationLabel) {
    destinationLabel = destNode.label || 'Điểm đích';
  }

  const path = runShortestPath(bundle, startNode.id, destNode.id, criteria);
  if (!path) {
    if (criteria === 'wheelchair') {
      const standardPath = runShortestPath(bundle, startNode.id, destNode.id, 'shortest');
      return {
        ok: false,
        errorCode: 'NO_WHEELCHAIR_ROUTE',
        fallbackAvailable: !!standardPath,
        detail: standardPath
          ? 'Không tìm thấy tuyến đường phù hợp xe lăn (thang máy đang tạm ngừng hoặc lối đi bị giới hạn). Có tuyến đường qua cầu thang bộ.'
          : 'Không có tuyến đường khả dụng tới điểm đích (lối đi đang bị đóng hoặc bảo trì).',
      };
    }
    const hasClosedEdge = bundle.edges.some((e) => !e.is_open);
    return {
      ok: false,
      errorCode: hasClosedEdge ? 'ALL_PATHS_BLOCKED' : 'NO_ROUTE_FOUND',
      detail: hasClosedEdge
        ? 'Các lối đi đến phòng đích hiện đang bị đóng hoặc sửa chữa. Vui lòng liên hệ nhân viên y tế hoặc chọn điểm xuất phát khác.'
        : 'Không tìm thấy tuyến đường nối từ vị trí hiện tại tới phòng đích.',
      suggestedStarts,
    };
  }

  const edgeById = new Map(bundle.edges.map((e) => [e.id, e]));
  const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));

  let floorChanges = 0;
  let usesElevator = false;
  let usesStairs = false;
  let wheelchairAccessible = true;
  let extraSeconds = 0;
  const floorIdsVisited: string[] = [];

  for (let i = 0; i < path.nodeIds.length; i++) {
    const n = nodeById.get(path.nodeIds[i]);
    if (n && floorIdsVisited[floorIdsVisited.length - 1] !== n.floor_id) {
      floorIdsVisited.push(n.floor_id);
    }
  }

  for (let i = 0; i < path.edgeIds.length; i++) {
    const e = edgeById.get(path.edgeIds[i]);
    const a = nodeById.get(path.nodeIds[i]);
    const b = nodeById.get(path.nodeIds[i + 1]);
    if (!e || !a || !b) continue;
    if (a.floor_id !== b.floor_id) floorChanges++;
    if (e.edge_type === 'elevator') {
      usesElevator = true;
      extraSeconds += ELEVATOR_WAIT_SECONDS;
    }
    if (e.edge_type === 'stairs') {
      usesStairs = true;
      wheelchairAccessible = false;
      extraSeconds += STAIRS_FLOOR_SECONDS;
    }
    if (!e.wheelchair_accessible) wheelchairAccessible = false;
  }

  const steps = buildRouteSteps(bundle, path.nodeIds, path.edgeIds, destinationRoom, destinationLabel);
  const estimatedWalkSeconds = Math.max(10, Math.round(path.totalDistance / WALK_SPEED_M_PER_SEC + extraSeconds));

  return {
    ok: true,
    route: {
      branchId: bundle.branchId,
      mapVersionId: bundle.version.id,
      mapVersionNumber: bundle.version.version_number,
      criteria,
      startNodeId: startNode.id,
      destinationRoomId: destinationRoom?.id ?? null,
      destinationNodeId: destNode.id,
      destinationLabel,
      totalDistanceMeters: path.totalDistance,
      estimatedWalkSeconds,
      floorChanges,
      wheelchairAccessible,
      usesElevator,
      usesStairs,
      nodeIds: path.nodeIds,
      edgeIds: path.edgeIds,
      floorIdsVisited,
      steps,
      computedAtIso: new Date().toISOString(),
    },
  };
}

/**
 * Computes an alternative indoor route by penalizing edges already used in the primary route.
 * Returns null if no distinct alternative path exists.
 */
export function computeAlternativeIndoorRoute(
  bundle: IndoorMapBundle,
  primaryRoute: IndoorRoute,
): IndoorRoute | null {
  if (primaryRoute.edgeIds.length === 0) return null;
  const penalized = new Set(primaryRoute.edgeIds);
  const alt = runShortestPath(
    bundle,
    primaryRoute.startNodeId,
    primaryRoute.destinationNodeId,
    primaryRoute.criteria,
    penalized,
  );
  if (!alt) return null;
  // Must differ in at least one edge from the primary route
  const same = alt.edgeIds.length === primaryRoute.edgeIds.length && alt.edgeIds.every((id, i) => id === primaryRoute.edgeIds[i]);
  if (same) return null;

  const destinationRoom = primaryRoute.destinationRoomId
    ? bundle.objects.find((o) => o.id === primaryRoute.destinationRoomId) ?? null
    : null;
  const edgeById = new Map(bundle.edges.map((e) => [e.id, e]));
  const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));
  let floorChanges = 0;
  let usesElevator = false;
  let usesStairs = false;
  let wheelchairAccessible = true;
  let extraSeconds = 0;
  const floorIdsVisited: string[] = [];

  for (const nid of alt.nodeIds) {
    const n = nodeById.get(nid);
    if (n && floorIdsVisited[floorIdsVisited.length - 1] !== n.floor_id) floorIdsVisited.push(n.floor_id);
  }
  for (let i = 0; i < alt.edgeIds.length; i++) {
    const e = edgeById.get(alt.edgeIds[i]);
    const a = nodeById.get(alt.nodeIds[i]);
    const b = nodeById.get(alt.nodeIds[i + 1]);
    if (!e || !a || !b) continue;
    if (a.floor_id !== b.floor_id) floorChanges++;
    if (e.edge_type === 'elevator') {
      usesElevator = true;
      extraSeconds += ELEVATOR_WAIT_SECONDS;
    }
    if (e.edge_type === 'stairs') {
      usesStairs = true;
      wheelchairAccessible = false;
      extraSeconds += STAIRS_FLOOR_SECONDS;
    }
    if (!e.wheelchair_accessible) wheelchairAccessible = false;
  }

  return {
    ...primaryRoute,
    totalDistanceMeters: alt.totalDistance,
    estimatedWalkSeconds: Math.max(10, Math.round(alt.totalDistance / WALK_SPEED_M_PER_SEC + extraSeconds)),
    floorChanges,
    wheelchairAccessible,
    usesElevator,
    usesStairs,
    nodeIds: alt.nodeIds,
    edgeIds: alt.edgeIds,
    floorIdsVisited,
    steps: buildRouteSteps(bundle, alt.nodeIds, alt.edgeIds, destinationRoom, primaryRoute.destinationLabel),
    computedAtIso: new Date().toISOString(),
  };
}

/**
 * Checks whether an active route is invalidated by a newly published map version,
 * a closed corridor/elevator edge, or a moved/deactivated destination room.
 */
export function checkActiveRouteValidity(
  activeRoute: IndoorRoute,
  latestBundle: IndoorMapBundle,
): { valid: boolean; reason: 'ok' | 'map_updated' | 'edge_closed' | 'room_changed' | 'room_inactive' } {
  if (latestBundle.version.id !== activeRoute.mapVersionId) {
    return { valid: false, reason: 'map_updated' };
  }
  const activeBuildingIds = new Set(
    latestBundle.buildings.filter((b) => (b.status ? b.status === 'active' : b.is_active)).map((b) => b.id),
  );
  const activeFloorIds = new Set(
    latestBundle.floors
      .filter((f) => (f.status ? f.status === 'active' : f.is_active) && activeBuildingIds.has(f.building_id))
      .map((f) => f.id),
  );
  for (const fid of activeRoute.floorIdsVisited) {
    if (!activeFloorIds.has(fid)) {
      return { valid: false, reason: 'edge_closed' };
    }
  }
  const edgeById = new Map(latestBundle.edges.map((e) => [e.id, e]));
  for (const eid of activeRoute.edgeIds) {
    const e = edgeById.get(eid);
    if (!e || !e.is_open || e.is_restricted) {
      return { valid: false, reason: 'edge_closed' };
    }
  }
  if (activeRoute.destinationRoomId) {
    const room = latestBundle.objects.find((o) => o.id === activeRoute.destinationRoomId);
    if (!room || !room.is_active) {
      return { valid: false, reason: 'room_inactive' };
    }
    if (room.entry_node_id !== activeRoute.destinationNodeId) {
      return { valid: false, reason: 'room_changed' };
    }
  }
  return { valid: true, reason: 'ok' };
}

/**
 * Finds where the user stands on the latest map. A new version gives its nodes new ids, so an unchanged
 * place is recognised by its QR code, or by its name on the same floor. Null when the place is gone.
 */
export function relocateIndoorPosition(position: ResolvedIndoorPosition, bundle: IndoorMapBundle): ResolvedIndoorPosition | null {
  if (position.mapVersionId === bundle.version.id) return position;
  if (position.branchId !== bundle.branchId) return null;
  const qr = position.qrId ? bundle.qrLocations.find((q) => q.id === position.qrId && q.is_active) : undefined;
  const node = bundle.nodes.find((n) =>
    n.is_active && (qr ? n.id === qr.node_id : !position.qrId && n.floor_id === position.floorId && n.label === position.label),
  );
  if (!node) return null;
  return { ...position, buildingId: node.building_id, floorId: node.floor_id, nodeId: node.id, mapVersionId: bundle.version.id };
}

/**
 * Generates a deterministic checksummed QR code string for an indoor QR location.
 * Prevents clients from forging arbitrary coordinates.
 */
export function buildIndoorQrCode(branchId: string, qrId: string): string {
  const payload = `${branchId}:${qrId}`;
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const checksum = ((hash >>> 0) % 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return `CC-INDOOR:${branchId}:${qrId}:${checksum}`;
}

export function verifyIndoorQrFormat(qrCode: string): { valid: boolean; branchId?: string; qrId?: string } {
  const trimmed = qrCode.trim();
  const parts = trimmed.split(':');
  if (parts.length !== 4 || parts[0] !== 'CC-INDOOR') return { valid: false };
  const [, branchId, qrId] = parts;
  if (!branchId || !qrId) return { valid: false };
  const expected = buildIndoorQrCode(branchId, qrId);
  return expected === trimmed ? { valid: true, branchId, qrId } : { valid: false };
}
