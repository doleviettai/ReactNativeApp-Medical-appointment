import { useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import type {
  IndoorBuilding,
  IndoorFloor,
  IndoorMapBundle,
  IndoorMapObject,
  IndoorRoute,
} from '@/core/domain/indoor-types';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';
import { floorAccentColor, INDOOR_OBJECT_META } from './indoor-labels';

export interface FloorPlan3DProps {
  bundle: IndoorMapBundle;
  buildingId: string;
  route?: IndoorRoute | null;
  currentFloorId?: string | null;
  destinationFloorId?: string | null;
  destinationRoomId?: string | null;
  onSelectRoom?: (room: IndoorMapObject, building: IndoorBuilding, floor: IndoorFloor) => void;
  height?: number;
}

/**
 * Real Data-Driven 3D Isometric Multi-Floor Hospital Viewer (iOS, Android & Web).
 * Projects actual `IndoorFloor`, `IndoorMapObject`, `IndoorNavNode`, vertical shafts,
 * and computed `IndoorRoute` coordinates into 3D space with rotation, tilt, zoom,
 * per-floor show/hide toggles, and room tap selection.
 */
export function FloorPlan3D({
  bundle,
  buildingId,
  route = null,
  currentFloorId = null,
  destinationFloorId = null,
  destinationRoomId = null,
  onSelectRoom,
  height = 380,
}: FloorPlan3DProps) {
  const theme = useTheme();
  const [viewport, setViewport] = useState({ width: 340, height });
  const [yawDeg, setYawDeg] = useState(-32);
  const [pitchDeg, setPitchDeg] = useState(52);
  const [zoom, setZoom] = useState(1);
  const [explodeFactor, setExplodeFactor] = useState(1);
  const [camOffset, setCamOffset] = useState({ x: 0, y: 0 });
  const [hiddenFloorIds, setHiddenFloorIds] = useState<string[]>([]);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  const building = useMemo(
    () => bundle.buildings.find((b) => b.id === buildingId) ?? bundle.buildings[0] ?? null,
    [bundle.buildings, buildingId],
  );

  const buildingFloors = useMemo(
    () =>
      bundle.floors
        .filter((f) => f.building_id === building?.id && f.is_active)
        .sort((a, b) => a.floor_number - b.floor_number),
    [bundle.floors, building?.id],
  );

  const visibleFloors = useMemo(
    () => buildingFloors.filter((f) => !hiddenFloorIds.includes(f.id)),
    [buildingFloors, hiddenFloorIds],
  );

  const nodeById = useMemo(() => new Map(bundle.nodes.map((n) => [n.id, n])), [bundle.nodes]);
  const floorIndexById = useMemo(() => {
    const m = new Map<string, number>();
    buildingFloors.forEach((f, idx) => m.set(f.id, idx));
    return m;
  }, [buildingFloors]);

  const maxW = useMemo(() => Math.max(20, ...buildingFloors.map((f) => f.width_meters)), [buildingFloors]);
  const maxH = useMemo(() => Math.max(16, ...buildingFloors.map((f) => f.height_meters)), [buildingFloors]);

  const project3D = useMemo(() => {
    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const floorCount = Math.max(1, buildingFloors.length);
    const avgCeiling =
      buildingFloors.reduce((acc, f) => acc + (f.ceiling_height_meters && f.ceiling_height_meters > 0 ? f.ceiling_height_meters : 3.5), 0) /
      floorCount;
    const floorElevationMeters = Math.max(8, avgCeiling * 3) * explodeFactor;
    const baseScale =
      Math.min(
        viewport.width / (maxW * 1.45),
        (viewport.height - 60) / (maxH * 1.3 + floorCount * (floorElevationMeters * 0.85)),
      ) * zoom;
    const cx = viewport.width / 2 + camOffset.x;
    const cy = viewport.height * 0.62 + (floorCount - 1) * 14 * explodeFactor + camOffset.y;

    return (mx: number, my: number, floorIdx: number) => {
      const lx = mx - maxW / 2;
      const ly = my - maxH / 2;
      const lz = floorIdx * floorElevationMeters;
      // Rotate around vertical Z axis (yaw), then tilt by pitch
      const rx = lx * cosY - ly * sinY;
      const ry = lx * sinY + ly * cosY;
      const sx = cx + rx * baseScale;
      const sy = cy + ry * cosP * baseScale - lz * sinP * baseScale;
      return { x: sx, y: sy, scale: baseScale };
    };
  }, [yawDeg, pitchDeg, zoom, explodeFactor, camOffset.x, camOffset.y, viewport.width, viewport.height, maxW, maxH, buildingFloors]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) setViewport({ width, height: h });
  };

  const toggleFloor = (floorId: string) => {
    setHiddenFloorIds((prev) =>
      prev.includes(floorId) ? prev.filter((id) => id !== floorId) : [...prev, floorId],
    );
  };

  const handleGrant = (e: GestureResponderEvent) => {
    dragRef.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, yaw: yawDeg, pitch: pitchDeg };
  };

  const handleMove = (e: GestureResponderEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.nativeEvent.pageX - d.x;
    const dy = e.nativeEvent.pageY - d.y;
    setYawDeg(d.yaw + dx * 0.45);
    setPitchDeg(Math.max(25, Math.min(78, d.pitch + dy * 0.25)));
  };

  const handleRelease = () => {
    dragRef.current = null;
  };

  // Vertical elevator/stairs shaft lines connecting floors
  const verticalShaftSegments = useMemo(() => {
    const segs: { key: string; x1: number; y1: number; x2: number; y2: number; color: string }[] = [];
    for (const edge of bundle.edges) {
      if (edge.edge_type !== 'elevator' && edge.edge_type !== 'stairs' && edge.edge_type !== 'escalator') continue;
      const a = nodeById.get(edge.from_node_id);
      const b = nodeById.get(edge.to_node_id);
      if (!a || !b || a.building_id !== building?.id || b.building_id !== building?.id) continue;
      const fa = floorIndexById.get(a.floor_id);
      const fb = floorIndexById.get(b.floor_id);
      if (fa === undefined || fb === undefined) continue;
      const p1 = project3D(a.x, a.y, fa);
      const p2 = project3D(b.x, b.y, fb);
      segs.push({
        key: `shaft-${edge.id}`,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        color: edge.edge_type === 'elevator' ? '#7C3AED' : '#EA580C',
      });
    }
    return segs;
  }, [bundle.edges, nodeById, building?.id, floorIndexById, project3D]);

  // 3D Route segments (horizontal + vertical across floors!)
  const route3DSegments = useMemo(() => {
    if (!route || route.nodeIds.length < 2) return [];
    const segs: { key: string; x1: number; y1: number; x2: number; y2: number; isVertical: boolean }[] = [];
    for (let i = 0; i < route.nodeIds.length - 1; i++) {
      const a = nodeById.get(route.nodeIds[i]);
      const b = nodeById.get(route.nodeIds[i + 1]);
      if (!a || !b || a.building_id !== building?.id || b.building_id !== building?.id) continue;
      const fa = floorIndexById.get(a.floor_id);
      const fb = floorIndexById.get(b.floor_id);
      if (fa === undefined || fb === undefined) continue;
      const p1 = project3D(a.x, a.y, fa);
      const p2 = project3D(b.x, b.y, fb);
      segs.push({
        key: `r3d-${i}`,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        isVertical: fa !== fb,
      });
    }
    return segs;
  }, [route, nodeById, building?.id, floorIndexById, project3D]);

  if (!building || buildingFloors.length === 0) return null;

  return (
    <View style={[styles.wrapper, { borderColor: theme.border, backgroundColor: theme.surfaceSubtle }]}>
      {/* Floor Visibility Toggles */}
      <View style={[styles.floorToggleBar, { backgroundColor: theme.surface, borderBottomColor: theme.borderSubtle }]}>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.toggleLabel}>
          Chế độ 3D ({building.name}) · Ẩn/hiện tầng:
        </ThemedText>
        <View style={styles.toggleChips}>
          {buildingFloors.map((fl) => {
            const visible = !hiddenFloorIds.includes(fl.id);
            const accent = floorAccentColor(fl.floor_number);
            const isCurr = fl.id === currentFloorId;
            const isDest = fl.id === destinationFloorId;
            return (
              <Pressable
                key={fl.id}
                accessibilityRole="button"
                onPress={() => toggleFloor(fl.id)}
                style={[
                  styles.floorChip,
                  {
                    backgroundColor: visible ? accent : theme.backgroundElement,
                    borderColor: isDest ? '#DC2626' : isCurr ? '#0284C7' : accent,
                  },
                ]}>
                <ThemedText type="caption" style={{ color: visible ? '#FFFFFF' : theme.textSecondary, fontWeight: '700', fontSize: 11 }}>
                  {fl.name}{isCurr ? ' (Hiện tại)' : ''}{isDest ? ' (Đích)' : ''}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 3D Interactive Projection Canvas */}
      <View
        style={[styles.canvas, { height }]}
        onLayout={handleLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        onResponderRelease={handleRelease}>
        {/* Render floors from bottom to top */}
        {visibleFloors.map((fl) => {
          const fIdx = floorIndexById.get(fl.id) ?? 0;
          const accent = floorAccentColor(fl.floor_number);
          const isCurr = fl.id === currentFloorId;
          const isDest = fl.id === destinationFloorId;
          const c0 = project3D(0, 0, fIdx);
          const c1 = project3D(fl.width_meters, 0, fIdx);
          const c2 = project3D(fl.width_meters, fl.height_meters, fIdx);
          const c3 = project3D(0, fl.height_meters, fIdx);

          const edges4 = [
            [c0, c1],
            [c1, c2],
            [c2, c3],
            [c3, c0],
          ] as const;

          const floorObjects = bundle.objects.filter(
            (o) =>
              o.floor_id === fl.id &&
              o.is_active &&
              o.is_visible &&
              o.object_type !== 'corridor' &&
              o.object_type !== 'wall',
          );

          return (
            <View key={fl.id} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              {/* Floor Perimeter Frame */}
              {edges4.map(([pA, pB], idx) => {
                const len = Math.hypot(pB.x - pA.x, pB.y - pA.y);
                const ang = (Math.atan2(pB.y - pA.y, pB.x - pA.x) * 180) / Math.PI;
                return (
                  <View
                    key={`fe-${fl.id}-${idx}`}
                    pointerEvents="none"
                    style={[
                      styles.line3d,
                      {
                        width: Math.max(2, len),
                        height: isCurr || isDest ? 3 : 2,
                        left: (pA.x + pB.x) / 2 - len / 2,
                        top: (pA.y + pB.y) / 2 - 1,
                        backgroundColor: isDest ? '#DC2626' : isCurr ? '#0284C7' : accent,
                        transform: [{ rotate: `${ang}deg` }],
                      },
                    ]}
                  />
                );
              })}

              {/* Floor Elevation Label */}
              <View
                pointerEvents="none"
                style={[styles.floorTag, { left: c3.x - 10, top: c3.y - 10, backgroundColor: accent }]}>
                <ThemedText type="caption" style={styles.floorTagText}>
                  {fl.name}
                </ThemedText>
              </View>

              {/* Projected Rooms & Facilities */}
              {floorObjects.map((obj) => {
                const cx = obj.x + obj.width / 2;
                const cy = obj.y + obj.height / 2;
                const p = project3D(cx, cy, fIdx);
                const meta = INDOOR_OBJECT_META[obj.object_type];
                const isRoomDest = destinationRoomId === obj.id;
                const bw = Math.max(28, Math.min(64, obj.width * p.scale * 0.85));
                const bh = Math.max(18, Math.min(34, obj.height * p.scale * 0.6));

                return (
                  <Pressable
                    key={obj.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${obj.name} - ${fl.name}`}
                    onPress={() => onSelectRoom?.(obj, building, fl)}
                    style={[
                      styles.roomBlock3d,
                      {
                        left: p.x - bw / 2,
                        top: p.y - bh / 2,
                        width: bw,
                        height: bh,
                        backgroundColor: isRoomDest ? '#DBEAFE' : obj.color || meta.fill,
                        borderColor: isRoomDest ? '#DC2626' : meta.border,
                        borderBottomWidth: 3.5,
                      },
                    ]}>
                    <ThemedText type="caption" numberOfLines={1} style={[styles.roomBlockText, { color: meta.text }]}>
                      {obj.code || meta.shortLabel}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>
          );
        })}

        {/* Vertical Elevator & Stairs Shafts */}
        {verticalShaftSegments.map((s) => {
          const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
          const ang = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
          return (
            <View
              key={s.key}
              pointerEvents="none"
              style={[
                styles.line3d,
                {
                  width: Math.max(2, len),
                  height: 2.5,
                  left: (s.x1 + s.x2) / 2 - len / 2,
                  top: (s.y1 + s.y2) / 2 - 1.25,
                  backgroundColor: s.color,
                  opacity: 0.55,
                  transform: [{ rotate: `${ang}deg` }],
                },
              ]}
            />
          );
        })}

        {/* 3D Multi-Floor Route Path */}
        {route3DSegments.map((s) => {
          const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
          const ang = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
          return (
            <View
              key={s.key}
              pointerEvents="none"
              style={[
                styles.line3d,
                {
                  width: Math.max(3, len),
                  height: s.isVertical ? 5 : 4,
                  left: (s.x1 + s.x2) / 2 - len / 2,
                  top: (s.y1 + s.y2) / 2 - 2,
                  backgroundColor: s.isVertical ? '#7C3AED' : '#0B7A75',
                  transform: [{ rotate: `${ang}deg` }],
                },
              ]}
            />
          );
        })}

        {/* 3D Camera Controls */}
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Xoay trái 3D"
            onPress={() => setYawDeg((y) => y - 20)}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="arrow-undo-outline" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Xoay phải 3D"
            onPress={() => setYawDeg((y) => y + 20)}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="arrow-redo-outline" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Phóng to 3D"
            onPress={() => setZoom((z) => Math.min(1.8, Math.round((z + 0.15) * 100) / 100))}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="add" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Thu nhỏ 3D"
            onPress={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="remove" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tách tầng 3D"
            onPress={() => setExplodeFactor((e) => (e >= 1.8 ? 1 : Math.round((e + 0.4) * 10) / 10))}
            style={[
              styles.ctrlBtn,
              {
                backgroundColor: explodeFactor > 1 ? theme.primary : theme.surface,
                borderColor: explodeFactor > 1 ? theme.primary : theme.border,
              },
            ]}>
            <Icon name="layers-outline" size={17} rawColor={explodeFactor > 1 ? '#FFFFFF' : theme.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dịch camera lên"
            onPress={() => setCamOffset((c) => ({ ...c, y: c.y - 24 }))}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="chevron-up" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dịch camera xuống"
            onPress={() => setCamOffset((c) => ({ ...c, y: c.y + 24 }))}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="chevron-down" size={17} color="text" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Đặt lại góc nhìn 3D"
            onPress={() => {
              setYawDeg(-32);
              setPitchDeg(52);
              setZoom(1);
              setExplodeFactor(1);
              setCamOffset({ x: 0, y: 0 });
            }}
            style={[styles.ctrlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="refresh-outline" size={17} color="text" />
          </Pressable>
        </View>
      </View>

      <View style={[styles.hintBar, { backgroundColor: theme.surface, borderTopColor: theme.borderSubtle }]}>
        <ThemedText type="caption" themeColor="textSecondary">
          Kéo ngang/dọc để xoay 3D · Dùng nút Tách tầng ({explodeFactor.toFixed(1)}×) & Camera để quan sát chi tiết · Dùng chung dữ liệu tọa độ 2D{bundle.version.title.includes('MẪU') ? ' (Chiều cao trần mặc định 3.5m — cấu hình mẫu)' : ''}.
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  floorToggleBar: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    gap: Spacing.xs,
  },
  toggleLabel: { fontWeight: '600' },
  toggleChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  floorChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.full,
    borderWidth: 1.5,
  },
  canvas: {
    position: 'relative',
    overflow: 'hidden',
  },
  line3d: {
    position: 'absolute',
    borderRadius: 2,
  },
  floorTag: {
    position: 'absolute',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  floorTagText: { color: '#FFFFFF', fontWeight: '700', fontSize: 10 },
  roomBlock3d: {
    position: 'absolute',
    borderWidth: 1.5,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  roomBlockText: { fontSize: 9, fontWeight: '700' },
  controls: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    gap: 6,
  },
  ctrlBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBar: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderTopWidth: 1,
  },
});
