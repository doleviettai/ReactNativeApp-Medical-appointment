import { Image } from 'expo-image';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import {
  snapToGrid,
  snapToNearbyObjects,
} from '@/core/domain/indoor-measurement';
import type {
  IndoorFloor,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
  IndoorQrLocation,
  IndoorRoute,
} from '@/core/domain/indoor-types';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';
import { floorAccentColor, INDOOR_OBJECT_META } from './indoor-labels';

export interface FloorPlan2DProps {
  floor: IndoorFloor;
  objects: readonly IndoorMapObject[];
  nodes: readonly IndoorNavNode[];
  edges: readonly IndoorNavEdge[];
  qrLocations?: readonly IndoorQrLocation[];
  /** Computed route to highlight on this floor. */
  route?: IndoorRoute | null;
  /** Currently active step index (highlights active segment). */
  activeStepIndex?: number;
  /** Current user position node ID. */
  currentNodeId?: string | null;
  /** Destination room ID to highlight. */
  destinationRoomId?: string | null;
  /** Admin editor mode enables node/edge visualization, selection, and tap-to-place. */
  editorMode?: boolean;
  selectedObjectId?: string | null;
  selectedObjectIds?: ReadonlySet<string>;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  connectFromNodeId?: string | null;
  /** Grid & measurement display options */
  gridSizeMeters?: number;
  showGrid?: boolean;
  showRuler?: boolean;
  snapEnabled?: boolean;
  snapObjectsEnabled?: boolean;
  /** Allow direct dragging of objects & nodes on the canvas (true in select mode). */
  dragEnabled?: boolean;
  /** 2-point blueprint calibration mode */
  calibrationMode?: boolean;
  calibrationPoints?: readonly { xPx: number; yPx: number }[];
  onCalibrationTap?: (xPx: number, yPx: number) => void;
  onSelectObject?: (obj: IndoorMapObject) => void;
  onSelectNode?: (node: IndoorNavNode) => void;
  onSelectEdge?: (edge: IndoorNavEdge) => void;
  onMoveObject?: (obj: IndoorMapObject, nextX: number, nextY: number) => void;
  onMoveNode?: (node: IndoorNavNode, nextX: number, nextY: number) => void;
  onCanvasTap?: (xMeters: number, yMeters: number) => void;
  height?: number;
}

const MIN_ZOOM = 0.65;
const MAX_ZOOM = 2.6;

/**
 * Interactive Cross-Platform 2D Hospital Floor Plan (iOS, Android & Web).
 * Renders real meter-scaled rooms, walls, corridors, vertical connectors, amenities,
 * optional reference blueprint image, navigation graph, QR anchors, and highlighted route
 * with directional arrows, pan, and zoom.
 */
export function FloorPlan2D({
  floor,
  objects,
  nodes,
  edges,
  qrLocations = [],
  route = null,
  activeStepIndex,
  currentNodeId = null,
  destinationRoomId = null,
  editorMode = false,
  selectedObjectId = null,
  selectedObjectIds,
  selectedNodeId = null,
  selectedEdgeId = null,
  connectFromNodeId = null,
  gridSizeMeters,
  showGrid = true,
  showRuler = false,
  snapEnabled = true,
  snapObjectsEnabled = true,
  dragEnabled = false,
  calibrationMode = false,
  calibrationPoints = [],
  onCalibrationTap,
  onSelectObject,
  onSelectNode,
  onSelectEdge,
  onMoveObject,
  onMoveNode,
  onCanvasTap,
  height = 360,
}: FloorPlan2DProps) {
  const theme = useTheme();
  const canvasRef = useRef<ComponentRef<typeof View> | null>(null);
  const canvasOriginRef = useRef<{ x: number; y: number } | null>(null);
  const [viewport, setViewport] = useState({ width: 340, height });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null);
  const itemDragRef = useRef<{
    kind: 'object' | 'node';
    id: string;
    startPageX: number;
    startPageY: number;
    origX: number;
    origY: number;
    moved: boolean;
    obj?: IndoorMapObject;
    node?: IndoorNavNode;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{ kind: 'object' | 'node'; id: string; x: number; y: number } | null>(null);

  const floorObjects = useMemo(
    () => objects.filter((o) => o.floor_id === floor.id && (editorMode || (o.is_active && o.is_visible))),
    [objects, floor.id, editorMode],
  );
  const floorNodes = useMemo(
    () => nodes.filter((n) => n.floor_id === floor.id && (editorMode || n.is_active)),
    [nodes, floor.id, editorMode],
  );
  const nodeById = useMemo(() => new Map(floorNodes.map((n) => [n.id, n])), [floorNodes]);
  const qrNodeIds = useMemo(
    () => new Set(qrLocations.filter((q) => q.floor_id === floor.id && q.is_active).map((q) => q.node_id)),
    [qrLocations, floor.id],
  );

  // Base scale so the entire floor fits cleanly in viewport at zoom=1
  const pad = 16;
  const baseScale = useMemo(() => {
    const sx = (Math.max(200, viewport.width) - pad * 2) / Math.max(1, floor.width_meters);
    const sy = (Math.max(200, viewport.height) - pad * 2) / Math.max(1, floor.height_meters);
    return Math.min(sx, sy);
  }, [viewport.width, viewport.height, floor.width_meters, floor.height_meters]);

  const pxPerMeter = baseScale * zoom;
  const planWidthPx = floor.width_meters * pxPerMeter;
  const planHeightPx = floor.height_meters * pxPerMeter;
  const offsetX = (viewport.width - planWidthPx) / 2 + pan.x;
  const offsetY = (viewport.height - planHeightPx) / 2 + pan.y;

  const floorEdges = useMemo(
    () => edges.filter((e) => nodeById.has(e.from_node_id) && nodeById.has(e.to_node_id)),
    [edges, nodeById],
  );

  // Compute ordered route segments on this floor
  const routeSegments = useMemo(() => {
    if (!route || route.nodeIds.length < 2) return [];
    const segs: {
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      isActiveStep: boolean;
    }[] = [];
    const activeEdgeSet = new Set(
      activeStepIndex !== undefined ? (route.steps[activeStepIndex]?.edgeIds ?? []) : [],
    );

    for (let i = 0; i < route.nodeIds.length - 1; i++) {
      const a = nodeById.get(route.nodeIds[i]);
      const b = nodeById.get(route.nodeIds[i + 1]);
      if (!a || !b) continue;
      const eid = route.edgeIds[i];
      segs.push({
        key: `rseg-${i}-${eid}`,
        x1: a.x * pxPerMeter,
        y1: a.y * pxPerMeter,
        x2: b.x * pxPerMeter,
        y2: b.y * pxPerMeter,
        isActiveStep: activeEdgeSet.has(eid),
      });
    }
    return segs;
  }, [route, nodeById, pxPerMeter, activeStepIndex]);

  // Highlight vertical connector node on this floor if the route changes floor here
  const transferNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!route) return ids;
    for (const step of route.steps) {
      if (
        (step.action === 'take_elevator' || step.action === 'take_stairs' || step.action === 'take_escalator') &&
        (step.floorId === floor.id || step.toFloorId === floor.id)
      ) {
        if (nodeById.has(step.fromNodeId)) ids.add(step.fromNodeId);
        if (nodeById.has(step.toNodeId)) ids.add(step.toNodeId);
      }
    }
    return ids;
  }, [route, floor.id, nodeById]);

  const currentNode = currentNodeId ? nodeById.get(currentNodeId) ?? null : null;
  const destNode = route ? nodeById.get(route.destinationNodeId) ?? null : null;

  const measureCanvasOrigin = () => {
    canvasRef.current?.measureInWindow((x: number, y: number) => {
      if (Number.isFinite(x) && Number.isFinite(y)) {
        canvasOriginRef.current = { x, y };
      }
    });
  };

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) setViewport({ width, height: h });
    measureCanvasOrigin();
  };

  const handleResponderGrant = (e: GestureResponderEvent) => {
    measureCanvasOrigin();
    const { pageX, pageY } = e.nativeEvent;
    dragRef.current = { startX: pageX, startY: pageY, panX: pan.x, panY: pan.y, moved: false };
  };

  const handleResponderMove = (e: GestureResponderEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.nativeEvent.pageX - d.startX;
    const dy = e.nativeEvent.pageY - d.startY;
    if (Math.hypot(dx, dy) > 6) d.moved = true;
    if (d.moved) {
      setPan({ x: d.panX + dx, y: d.panY + dy });
    }
  };

  const handleResponderRelease = (e: GestureResponderEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved) return;

    // Compute canvas-relative coordinates via pageX/pageY + measured canvas origin
    // so tapping is NEVER offset by zoom, pan, or child event targets on web/native.
    const origin = canvasOriginRef.current;
    const canvasX = origin ? e.nativeEvent.pageX - origin.x : e.nativeEvent.locationX;
    const canvasY = origin ? e.nativeEvent.pageY - origin.y : e.nativeEvent.locationY;

    if (calibrationMode && onCalibrationTap) {
      const localX = Math.round((canvasX - offsetX) * 10) / 10;
      const localY = Math.round((canvasY - offsetY) * 10) / 10;
      onCalibrationTap(localX, localY);
      return;
    }
    if (editorMode && onCanvasTap) {
      const step = snapEnabled ? Math.max(0.25, gridSizeMeters ?? floor.grid_size_meters ?? 0.5) : 0.1;
      const rawX = (canvasX - offsetX) / pxPerMeter;
      const rawY = (canvasY - offsetY) / pxPerMeter;
      const mx = Math.round(Math.round(rawX / step) * step * 100) / 100;
      const my = Math.round(Math.round(rawY / step) * step * 100) / 100;
      if (mx >= 0 && mx <= floor.width_meters && my >= 0 && my <= floor.height_meters) {
        onCanvasTap(mx, my);
      }
    }
  };

  const computeDraggedObjectCoords = (obj: IndoorMapObject, dxPx: number, dyPx: number) => {
    const step = Math.max(0.25, gridSizeMeters ?? floor.grid_size_meters ?? 0.5);
    let nx = obj.x + dxPx / pxPerMeter;
    let ny = obj.y + dyPx / pxPerMeter;
    nx = snapToGrid(nx, step, snapEnabled);
    ny = snapToGrid(ny, step, snapEnabled);
    if (snapObjectsEnabled) {
      const snapped = snapToNearbyObjects(nx, ny, obj.width, obj.height, floorObjects, obj.id, 0.35);
      nx = snapped.x;
      ny = snapped.y;
    }
    nx = Math.max(0, Math.min(floor.width_meters - obj.width, nx));
    ny = Math.max(0, Math.min(floor.height_meters - obj.height, ny));
    return { x: Math.round(nx * 100) / 100, y: Math.round(ny * 100) / 100 };
  };

  const computeDraggedNodeCoords = (node: IndoorNavNode, dxPx: number, dyPx: number) => {
    const step = Math.max(0.25, gridSizeMeters ?? floor.grid_size_meters ?? 0.5);
    let nx = snapToGrid(node.x + dxPx / pxPerMeter, step, snapEnabled);
    let ny = snapToGrid(node.y + dyPx / pxPerMeter, step, snapEnabled);
    nx = Math.max(0, Math.min(floor.width_meters, nx));
    ny = Math.max(0, Math.min(floor.height_meters, ny));
    return { x: Math.round(nx * 100) / 100, y: Math.round(ny * 100) / 100 };
  };

  const handleRecenter = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleCenterOnUser = () => {
    if (!currentNode) {
      handleRecenter();
      return;
    }
    const targetZoom = Math.max(1.3, zoom);
    const targetPpm = baseScale * targetZoom;
    const targetPlanW = floor.width_meters * targetPpm;
    const targetPlanH = floor.height_meters * targetPpm;
    setZoom(targetZoom);
    setPan({
      x: targetPlanW / 2 - currentNode.x * targetPpm,
      y: targetPlanH / 2 - currentNode.y * targetPpm,
    });
  };

  const accent = floorAccentColor(floor.floor_number);

  // Layer order: corridors/outdoor walkways first, then rooms/amenities, then walls/restricted
  const sortedObjects = useMemo(() => {
    const order = (t: IndoorMapObject['object_type']) =>
      t === 'corridor' || t === 'outdoor_walkway' ? 0 : t === 'waiting_area' ? 1 : t === 'wall' ? 3 : 2;
    return [...floorObjects].sort((a, b) => order(a.object_type) - order(b.object_type));
  }, [floorObjects]);

  return (
    <View style={[styles.wrapper, { height, borderColor: theme.border, backgroundColor: theme.surfaceSubtle }]}>
      {/* Interactive Pan/Zoom Canvas */}
      <View
        ref={canvasRef}
        style={styles.canvas}
        onLayout={handleLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={handleResponderGrant}
        onResponderMove={handleResponderMove}
        onResponderRelease={handleResponderRelease}>
        <View
          style={[
            styles.floorSheet,
            {
              width: planWidthPx,
              height: planHeightPx,
              left: offsetX,
              top: offsetY,
              backgroundColor: theme.surface,
              borderColor: accent,
            },
          ]}>
          {/* Optional Reference Blueprint Image Layer */}
          {floor.reference_image_uri ? (
            <Image
              source={{ uri: floor.reference_image_uri }}
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity: Math.max(0.1, Math.min(1, floor.reference_image_opacity || 0.45)),
                  transform: [{ scale: floor.reference_scale || 1 }],
                },
              ]}
              contentFit="contain"
              accessibilityLabel={`Bản vẽ tham chiếu ${floor.name}`}
            />
          ) : null}

          {/* Configurable Meter Grid */}
          {showGrid ? (() => {
            const gStep = Math.max(1, gridSizeMeters ?? floor.grid_size_meters ?? 5);
            const displayStep = gStep < 2 && floor.width_meters > 30 ? 2 : gStep;
            return (
              <>
                {Array.from({ length: Math.floor(floor.width_meters / displayStep) + 1 }, (_, i) => i * displayStep).map((m) => (
                  <View
                    key={`gx-${m}`}
                    pointerEvents="none"
                    style={[
                      styles.gridV,
                      { left: m * pxPerMeter, backgroundColor: theme.borderSubtle },
                    ]}
                  />
                ))}
                {Array.from({ length: Math.floor(floor.height_meters / displayStep) + 1 }, (_, i) => i * displayStep).map((m) => (
                  <View
                    key={`gy-${m}`}
                    pointerEvents="none"
                    style={[
                      styles.gridH,
                      { top: m * pxPerMeter, backgroundColor: theme.borderSubtle },
                    ]}
                  />
                ))}
              </>
            );
          })() : null}

          {/* Optional Meter Ruler Labels */}
          {showRuler ? (
            <>
              {Array.from({ length: Math.floor(floor.width_meters / 5) + 1 }, (_, i) => i * 5).map((m) => (
                <ThemedText
                  key={`rx-${m}`}
                  type="caption"
                  style={{ position: 'absolute', left: m * pxPerMeter + 2, top: 2, fontSize: 8, color: theme.textTertiary }}>
                  {m}m
                </ThemedText>
              ))}
              {Array.from({ length: Math.floor(floor.height_meters / 5) + 1 }, (_, i) => i * 5).map((m) => (
                m > 0 ? (
                  <ThemedText
                    key={`ry-${m}`}
                    type="caption"
                    style={{ position: 'absolute', left: 2, top: m * pxPerMeter + 2, fontSize: 8, color: theme.textTertiary }}>
                    {m}m
                  </ThemedText>
                ) : null
              ))}
            </>
          ) : null}

          {/* 2-Point Calibration Markers */}
          {calibrationPoints.map((pt, idx) => (
            <View
              key={`cal-${idx}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: pt.xPx - 7,
                top: pt.yPx - 7,
                width: 14,
                height: 14,
                borderRadius: 7,
                backgroundColor: '#EF4444',
                borderWidth: 2,
                borderColor: '#FFFFFF',
                zIndex: 40,
              }}
            />
          ))}

          {/* Floor Objects (Corridors, Rooms, Walls, Elevators, Stairs, Amenities) */}
          {sortedObjects.map((obj) => {
            const meta = INDOOR_OBJECT_META[obj.object_type];
            const isDest = destinationRoomId === obj.id;
            const isSelected = selectedObjectId === obj.id || (selectedObjectIds?.has(obj.id) ?? false);
            const isDraggingThis = dragPreview?.kind === 'object' && dragPreview.id === obj.id;
            const dispX = isDraggingThis ? dragPreview.x : obj.x;
            const dispY = isDraggingThis ? dragPreview.y : obj.y;
            const left = dispX * pxPerMeter;
            const top = dispY * pxPerMeter;
            const w = Math.max(8, obj.width * pxPerMeter);
            const h = Math.max(6, obj.height * pxPerMeter);
            const isWall = obj.object_type === 'wall';
            const isCorridor = obj.object_type === 'corridor' || obj.object_type === 'outdoor_walkway';
            const rot = obj.rotation_deg ?? 0;
            const fillBg = isDest ? '#DBEAFE' : obj.color?.trim() ? obj.color.trim() : meta.fill;
            const objOpacity = isDraggingThis ? 0.88 : !obj.is_active ? 0.38 : !obj.is_visible ? 0.45 : 1;
            const canDragObj = editorMode && dragEnabled && !calibrationMode && !obj.is_locked && !!onMoveObject;

            if (canDragObj) {
              return (
                <View
                  key={obj.id}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`${meta.label} ${obj.name || obj.code}`}
                  onStartShouldSetResponder={() => true}
                  onMoveShouldSetResponder={() => true}
                  onResponderTerminationRequest={() => false}
                  onResponderGrant={(e) => {
                    e.stopPropagation?.();
                    itemDragRef.current = {
                      kind: 'object',
                      id: obj.id,
                      startPageX: e.nativeEvent.pageX,
                      startPageY: e.nativeEvent.pageY,
                      origX: obj.x,
                      origY: obj.y,
                      moved: false,
                      obj,
                    };
                  }}
                  onResponderMove={(e) => {
                    e.stopPropagation?.();
                    const d = itemDragRef.current;
                    if (!d || d.kind !== 'object' || d.id !== obj.id) return;
                    const dx = e.nativeEvent.pageX - d.startPageX;
                    const dy = e.nativeEvent.pageY - d.startPageY;
                    if (Math.hypot(dx, dy) > 4) d.moved = true;
                    if (d.moved) {
                      const next = computeDraggedObjectCoords(obj, dx, dy);
                      setDragPreview({ kind: 'object', id: obj.id, x: next.x, y: next.y });
                    }
                  }}
                  onResponderRelease={(e) => {
                    e.stopPropagation?.();
                    const d = itemDragRef.current;
                    itemDragRef.current = null;
                    setDragPreview(null);
                    if (!d) return;
                    if (d.moved) {
                      const dx = e.nativeEvent.pageX - d.startPageX;
                      const dy = e.nativeEvent.pageY - d.startPageY;
                      const next = computeDraggedObjectCoords(obj, dx, dy);
                      if (next.x !== obj.x || next.y !== obj.y) {
                        onMoveObject(obj, next.x, next.y);
                      }
                    } else {
                      onSelectObject?.(obj);
                    }
                  }}
                  onResponderTerminate={() => {
                    itemDragRef.current = null;
                    setDragPreview(null);
                  }}
                  style={[
                    styles.mapObj,
                    {
                      left,
                      top,
                      width: w,
                      height: h,
                      backgroundColor: fillBg,
                      borderColor: isDraggingThis ? '#0284C7' : isSelected ? '#F59E0B' : isDest ? '#1D4ED8' : meta.border,
                      borderWidth: isDraggingThis || isSelected || isDest ? 2.5 : isCorridor ? 1 : 1.5,
                      borderStyle: !obj.is_visible && editorMode ? 'dashed' : 'solid',
                      opacity: objOpacity,
                      zIndex: isDraggingThis ? 30 : isSelected ? 10 : undefined,
                      transform: rot !== 0 ? [{ rotate: `${rot}deg` }] : undefined,
                    },
                  ]}>
                  {!isWall && !isCorridor && w >= 24 && h >= 20 ? (
                    <View style={styles.objContent} pointerEvents="none">
                      {w >= 34 && h >= 28 ? (
                        <Icon name={meta.icon} size={Math.min(14, Math.max(10, h * 0.28))} rawColor={meta.text} />
                      ) : null}
                      <ThemedText
                        type="caption"
                        numberOfLines={1}
                        style={[styles.objCode, { color: meta.text, fontSize: Math.max(8, Math.min(11, w / 5.5)) }]}>
                        {obj.code || meta.shortLabel}
                      </ThemedText>
                      {h >= 40 && w >= 48 && obj.name ? (
                        <ThemedText
                          type="caption"
                          numberOfLines={1}
                          style={[styles.objName, { color: meta.text, fontSize: 8 }]}>
                          {obj.name}
                        </ThemedText>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              );
            }

            return (
              <Pressable
                key={obj.id}
                accessibilityRole="button"
                accessibilityLabel={`${meta.label} ${obj.name || obj.code}`}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onSelectObject?.(obj);
                }}
                style={[
                  styles.mapObj,
                  {
                    left,
                    top,
                    width: w,
                    height: h,
                    backgroundColor: fillBg,
                    borderColor: isSelected ? '#F59E0B' : isDest ? '#1D4ED8' : meta.border,
                    borderWidth: isSelected || isDest ? 2.5 : isCorridor ? 1 : 1.5,
                    borderStyle: !obj.is_visible && editorMode ? 'dashed' : 'solid',
                    opacity: objOpacity,
                    transform: rot !== 0 ? [{ rotate: `${rot}deg` }] : undefined,
                  },
                ]}>
                {editorMode && obj.is_locked && w >= 18 && h >= 16 ? (
                  <View pointerEvents="none" style={{ position: 'absolute', top: 2, right: 2 }}>
                    <Icon name="lock-closed" size={9} rawColor="#92400E" />
                  </View>
                ) : null}
                {!isWall && !isCorridor && w >= 24 && h >= 20 ? (
                  <View style={styles.objContent}>
                    {w >= 34 && h >= 28 ? (
                      <Icon name={meta.icon} size={Math.min(14, Math.max(10, h * 0.28))} rawColor={meta.text} />
                    ) : null}
                    <ThemedText
                      type="caption"
                      numberOfLines={1}
                      style={[styles.objCode, { color: meta.text, fontSize: Math.max(8, Math.min(11, w / 5.5)) }]}>
                      {obj.code || meta.shortLabel}
                    </ThemedText>
                    {h >= 40 && w >= 48 && obj.name ? (
                      <ThemedText
                        type="caption"
                        numberOfLines={1}
                        style={[styles.objName, { color: meta.text, fontSize: 8 }]}>
                        {obj.name}
                      </ThemedText>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}

          {/* Navigation Graph Edges (visible in Editor Mode, or closed edges shown as warnings) */}
          {floorEdges.map((edge) => {
            if (!editorMode && edge.is_open) return null;
            const a = nodeById.get(edge.from_node_id)!;
            const b = nodeById.get(edge.to_node_id)!;
            const x1 = a.x * pxPerMeter;
            const y1 = a.y * pxPerMeter;
            const x2 = b.x * pxPerMeter;
            const y2 = b.y * pxPerMeter;
            const len = Math.hypot(x2 - x1, y2 - y1);
            const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
            const isSelected = selectedEdgeId === edge.id;
            const color = !edge.is_open
              ? '#DC2626'
              : isSelected
                ? '#F59E0B'
                : !edge.wheelchair_accessible
                  ? '#EA580C'
                  : '#0EA5E9';

            return (
              <Pressable
                key={edge.id}
                accessibilityRole="button"
                accessibilityLabel={`Đoạn đường ${edge.id}`}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onSelectEdge?.(edge);
                }}
                style={[
                  styles.edgeLine,
                  {
                    width: Math.max(4, len),
                    height: isSelected ? 6 : !edge.is_open ? 4 : 3,
                    left: (x1 + x2) / 2 - len / 2,
                    top: (y1 + y2) / 2 - (isSelected ? 3 : 1.5),
                    backgroundColor: color,
                    transform: [{ rotate: `${angle}deg` }],
                  },
                ]}
              />
            );
          })}

          {/* Highlighted Computed Route Polyline + Directional Arrows */}
          {routeSegments.map((seg) => {
            const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
            const angle = (Math.atan2(seg.y2 - seg.y1, seg.x2 - seg.x1) * 180) / Math.PI;
            const midX = (seg.x1 + seg.x2) / 2;
            const midY = (seg.y1 + seg.y2) / 2;
            const strokeColor = seg.isActiveStep ? '#0284C7' : '#0B7A75';
            return (
              <View key={seg.key} pointerEvents="none" style={StyleSheet.absoluteFill}>
                <View
                  style={[
                    styles.routeLine,
                    {
                      width: Math.max(4, len),
                      height: seg.isActiveStep ? 6 : 4.5,
                      left: midX - len / 2,
                      top: midY - (seg.isActiveStep ? 3 : 2.25),
                      backgroundColor: strokeColor,
                      transform: [{ rotate: `${angle}deg` }],
                    },
                  ]}
                />
                {len >= 22 ? (
                  <View
                    style={[
                      styles.arrowBadge,
                      {
                        left: midX - 8,
                        top: midY - 8,
                        backgroundColor: strokeColor,
                        transform: [{ rotate: `${angle}deg` }],
                      },
                    ]}>
                    <Icon name="chevron-forward" size={11} rawColor="#FFFFFF" />
                  </View>
                ) : null}
              </View>
            );
          })}

          {/* Editor Navigation Nodes */}
          {editorMode
            ? floorNodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isConnectFrom = connectFromNodeId === node.id;
                const hasQr = qrNodeIds.has(node.id);
                const bg = isConnectFrom
                  ? '#7C3AED'
                  : isSelected
                    ? '#F59E0B'
                    : node.node_type === 'entrance'
                      ? '#16A34A'
                      : node.node_type === 'elevator'
                        ? '#7C3AED'
                        : node.node_type === 'stairs'
                          ? '#EA580C'
                          : '#0284C7';
                const isDraggingThis = dragPreview?.kind === 'node' && dragPreview.id === node.id;
                const nx = isDraggingThis ? dragPreview.x : node.x;
                const ny = isDraggingThis ? dragPreview.y : node.y;
                const canDragNode = editorMode && dragEnabled && !calibrationMode && !connectFromNodeId && !!onMoveNode;
                if (canDragNode) {
                  return (
                    <View
                      key={node.id}
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={`Điểm ${node.label || node.id}`}
                      onStartShouldSetResponder={() => true}
                      onMoveShouldSetResponder={() => true}
                      onResponderTerminationRequest={() => false}
                      onResponderGrant={(e) => {
                        e.stopPropagation?.();
                        itemDragRef.current = {
                          kind: 'node',
                          id: node.id,
                          startPageX: e.nativeEvent.pageX,
                          startPageY: e.nativeEvent.pageY,
                          origX: node.x,
                          origY: node.y,
                          moved: false,
                          node,
                        };
                      }}
                      onResponderMove={(e) => {
                        e.stopPropagation?.();
                        const d = itemDragRef.current;
                        if (!d || d.kind !== 'node' || d.id !== node.id) return;
                        const dx = e.nativeEvent.pageX - d.startPageX;
                        const dy = e.nativeEvent.pageY - d.startPageY;
                        if (Math.hypot(dx, dy) > 4) d.moved = true;
                        if (d.moved) {
                          const next = computeDraggedNodeCoords(node, dx, dy);
                          setDragPreview({ kind: 'node', id: node.id, x: next.x, y: next.y });
                        }
                      }}
                      onResponderRelease={(e) => {
                        e.stopPropagation?.();
                        const d = itemDragRef.current;
                        itemDragRef.current = null;
                        setDragPreview(null);
                        if (!d) return;
                        if (d.moved) {
                          const dx = e.nativeEvent.pageX - d.startPageX;
                          const dy = e.nativeEvent.pageY - d.startPageY;
                          const next = computeDraggedNodeCoords(node, dx, dy);
                          if (next.x !== node.x || next.y !== node.y) {
                            onMoveNode(node, next.x, next.y);
                          }
                        } else {
                          onSelectNode?.(node);
                        }
                      }}
                      onResponderTerminate={() => {
                        itemDragRef.current = null;
                        setDragPreview(null);
                      }}
                      style={[
                        styles.navNode,
                        {
                          left: nx * pxPerMeter - 8,
                          top: ny * pxPerMeter - 8,
                          backgroundColor: isDraggingThis ? '#0284C7' : bg,
                          borderColor: hasQr ? '#10B981' : '#FFFFFF',
                          borderWidth: isDraggingThis || isSelected || hasQr ? 2.5 : 1.5,
                          zIndex: isDraggingThis ? 35 : 15,
                        },
                      ]}>
                      {hasQr ? <Icon name="qr-code" size={8} rawColor="#FFFFFF" /> : null}
                    </View>
                  );
                }
                return (
                  <Pressable
                    key={node.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Điểm ${node.label || node.id}`}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      onSelectNode?.(node);
                    }}
                    style={[
                      styles.navNode,
                      {
                        left: nx * pxPerMeter - 8,
                        top: ny * pxPerMeter - 8,
                        backgroundColor: bg,
                        borderColor: hasQr ? '#10B981' : '#FFFFFF',
                        borderWidth: isSelected || hasQr ? 2.5 : 1.5,
                      },
                    ]}>
                    {hasQr ? <Icon name="qr-code" size={8} rawColor="#FFFFFF" /> : null}
                  </Pressable>
                );
              })
            : null}

          {/* Highlighted Vertical Connector (Elevator/Stairs) on Route */}
          {!editorMode
            ? Array.from(transferNodeIds).map((nid) => {
                const n = nodeById.get(nid);
                if (!n) return null;
                return (
                  <View
                    key={`tr-${nid}`}
                    pointerEvents="none"
                    style={[
                      styles.transferRing,
                      {
                        left: n.x * pxPerMeter - 14,
                        top: n.y * pxPerMeter - 14,
                      },
                    ]}>
                    <Icon
                      name={n.node_type === 'elevator' ? 'swap-vertical' : 'trending-up'}
                      size={14}
                      rawColor="#FFFFFF"
                    />
                  </View>
                );
              })
            : null}

          {/* Current User Position Pin */}
          {currentNode ? (
            <View
              pointerEvents="none"
              style={[
                styles.userPin,
                {
                  left: currentNode.x * pxPerMeter - 11,
                  top: currentNode.y * pxPerMeter - 11,
                },
              ]}>
              <View style={styles.userPinCore} />
            </View>
          ) : null}

          {/* Destination Pin */}
          {destNode ? (
            <View
              pointerEvents="none"
              style={[
                styles.destPin,
                {
                  left: destNode.x * pxPerMeter - 12,
                  top: destNode.y * pxPerMeter - 24,
                },
              ]}>
              <Icon name="location" size={24} rawColor="#DC2626" />
            </View>
          ) : null}
        </View>
      </View>

      {/* Top-Left Floor Badge */}
      <View style={[styles.floorBadge, { backgroundColor: accent }]}>
        <ThemedText type="caption" style={styles.floorBadgeText}>
          {floor.name} · {floor.width_meters}m × {floor.height_meters}m · {Math.round(zoom * 100)}% ({Math.round(pxPerMeter)} px/m)
        </ThemedText>
      </View>

      {/* Top-Right Zoom & Recenter Controls */}
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Phóng to bản đồ"
          onPress={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + 0.25) * 100) / 100))}
          style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="add" size={18} color="text" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Thu nhỏ bản đồ"
          onPress={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - 0.25) * 100) / 100))}
          style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="remove" size={18} color="text" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Xem toàn bộ tầng"
          onPress={handleRecenter}
          style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="scan-outline" size={17} color="text" />
        </Pressable>
        {currentNode ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Về vị trí hiện tại"
            onPress={handleCenterOnUser}
            style={[styles.ctrlBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}>
            <Icon name="locate" size={17} rawColor="#FFFFFF" />
          </Pressable>
        ) : null}
      </View>

      {/* Bottom Legend Bar */}
      <View style={[styles.legend, { backgroundColor: theme.surface, borderTopColor: theme.borderSubtle }]}>
        <LegendDot color="#0284C7" label="Bạn ở đây" />
        <LegendDot color="#DC2626" label="Đích đến" />
        <LegendDot color="#0B7A75" label="Tuyến đường" />
        <LegendDot color="#7C3AED" label="Thang máy" />
        <LegendDot color="#EA580C" label="Cầu thang" />
      </View>
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <ThemedText type="caption" themeColor="textSecondary" style={styles.legendText}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  canvas: {
    flex: 1,
    overflow: 'hidden',
  },
  floorSheet: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: Radius.sm,
    overflow: 'hidden',
  },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: 1, opacity: 0.45 },
  gridH: { position: 'absolute', left: 0, right: 0, height: 1, opacity: 0.45 },
  mapObj: {
    position: 'absolute',
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 2,
  },
  objContent: { alignItems: 'center', justifyContent: 'center', gap: 1, maxWidth: '100%' },
  objCode: { fontWeight: '700', textAlign: 'center' },
  objName: { textAlign: 'center', opacity: 0.85 },
  edgeLine: { position: 'absolute', borderRadius: 2 },
  routeLine: { position: 'absolute', borderRadius: 3 },
  arrowBadge: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  navNode: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transferRing: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#7C3AED',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userPin: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(2, 132, 199, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userPinCore: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#0284C7',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  destPin: {
    position: 'absolute',
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floorBadge: {
    position: 'absolute',
    top: Spacing.sm,
    left: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  floorBadgeText: { color: '#FFFFFF', fontWeight: '700', fontSize: 11 },
  controls: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    gap: 6,
  },
  ctrlBtn: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderTopWidth: 1,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  legendText: { fontSize: 11 },
});
