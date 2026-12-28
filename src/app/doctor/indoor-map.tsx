import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { IndoorMapObject, IndoorRoute } from '@/core/domain/indoor-types';
import {
  useCalculateIndoorRoute,
  useDoctorIndoorWorkspace,
  usePublishedMapRoomDoctors,
} from '@/features/indoor/hooks/use-indoor';
import { DoctorRoomQrCard } from '@/features/indoor/ui/doctor-room-qr-card';
import { FloorPlan2D } from '@/features/indoor/ui/floor-plan-2d';
import { FloorPlan3D } from '@/features/indoor/ui/floor-plan-3d';
import { RoomInfoCard } from '@/features/indoor/ui/room-info-card';
import { floorAccentColor, INDOOR_OBJECT_META } from '@/features/indoor/ui/indoor-labels';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Doctor Portal — Read-only Hospital Indoor Map View.
 * Shows the doctor's assigned work room, notifies if their room moved in a new published version,
 * and allows viewing walking routes to related departments/labs/pharmacies.
 */
export default function DoctorIndoorMapScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const { data: workspace, loading, error, reload } = useDoctorIndoorWorkspace(user?.id);
  const routeMut = useCalculateIndoorRoute();

  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('');
  const [selectedFloorId, setSelectedFloorId] = useState<string>('');
  const [route, setRoute] = useState<IndoorRoute | null>(null);
  const [targetRoom, setTargetRoom] = useState<IndoorMapObject | null>(null);
  const [inspectedRoom, setInspectedRoom] = useState<IndoorMapObject | null>(null);

  const bundle = workspace?.bundle ?? null;
  const { data: roomDoctorsMap } = usePublishedMapRoomDoctors(bundle?.branchId);

  const effectiveBuildingId = useMemo(() => {
    if (!bundle) return '';
    if (selectedBuildingId && bundle.buildings.some((b) => b.id === selectedBuildingId)) {
      return selectedBuildingId;
    }
    return workspace?.assignedRoom?.building_id ?? bundle.buildings[0]?.id ?? '';
  }, [bundle, selectedBuildingId, workspace?.assignedRoom?.building_id]);

  const floors = useMemo(
    () => (bundle ? bundle.floors.filter((f) => f.building_id === effectiveBuildingId) : []),
    [bundle, effectiveBuildingId],
  );

  const assignedFloorId = workspace?.assignedRoom?.floor_id ?? null;
  const effectiveFloorId = useMemo(() => {
    if (!bundle) return '';
    if (selectedFloorId && floors.some((f) => f.id === selectedFloorId)) {
      return selectedFloorId;
    }
    if (assignedFloorId && floors.some((f) => f.id === assignedFloorId)) {
      return assignedFloorId;
    }
    return floors[0]?.id ?? '';
  }, [bundle, selectedFloorId, floors, assignedFloorId]);

  const currentFloor = useMemo(
    () => bundle?.floors.find((f) => f.id === effectiveFloorId) ?? floors[0] ?? null,
    [bundle, effectiveFloorId, floors],
  );

  const relatedDestinations = useMemo(() => {
    if (!bundle) return [];
    return bundle.objects.filter(
      (o) =>
        o.is_active &&
        o.is_visible &&
        o.entry_node_id &&
        o.id !== workspace?.assignedRoom?.id &&
        (o.object_type === 'lab' ||
          o.object_type === 'pharmacy' ||
          o.object_type === 'reception' ||
          o.object_type === 'emergency' ||
          o.object_type === 'room'),
    );
  }, [bundle, workspace?.assignedRoom?.id]);

  const handleRouteFromWorkRoom = async (dest: IndoorMapObject) => {
    if (!bundle || !workspace?.assignedRoom?.entry_node_id) return;
    setTargetRoom(dest);
    const res = await routeMut.run({
      branchId: bundle.branchId,
      startNodeId: workspace.assignedRoom.entry_node_id,
      destinationRoomId: dest.id,
      criteria: 'shortest',
    });
    if (res.ok && res.value.ok) {
      setRoute(res.value.route);
    }
  };

  if (!bundle) {
    return (
      <Screen scroll>
        <PageHeader title="Sơ đồ bệnh viện" subtitle="Vị trí phòng làm việc và các khu chức năng" />
        {user ? <DoctorRoomQrCard userId={user.id} /> : null}
        {error ? (
          <ErrorState onRetry={reload} />
        ) : loading ? (
          <SkeletonList count={2} height={160} />
        ) : (
          <EmptyState
            icon="map-outline"
            title="Chưa có sơ đồ nội viện được xuất bản"
            description="Quản trị viên chưa xuất bản sơ đồ cho chi nhánh bạn đang công tác."
          />
        )}
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <PageHeader
        title="Sơ đồ nội viện & Phòng làm việc"
        subtitle={`Phiên bản chính thức v${bundle.version.version_number} (chế độ chỉ xem)`}
        action={
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { id: '2d', label: '2D' },
              { id: '3d', label: '3D' },
            ]}
          />
        }
      />

      {workspace?.roomChangedNotice ? <Notice tone="warning">{workspace.roomChangedNotice}</Notice> : null}

      {user ? <DoctorRoomQrCard userId={user.id} /> : null}

      {workspace?.assignedRoom ? (
        <Card accent={theme.primary} style={styles.card}>
          <ThemedText type="caption" themeColor="primary" style={{ fontWeight: '700' }}>
            PHÒNG LÀM VIỆC CỦA BẠN
          </ThemedText>
          <ThemedText type="heading">
            {workspace.assignedRoom.name} ({workspace.assignedRoom.code})
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {workspace.building?.name} · {workspace.floor?.name}
          </ThemedText>
        </Card>
      ) : null}

      {/* Building & Floor Selector */}
      <Card style={styles.card}>
        <View style={styles.chipRow}>
          {bundle.buildings.map((b) => (
            <Pressable
              key={b.id}
              accessibilityRole="button"
              onPress={() => {
                setSelectedBuildingId(b.id);
                const first = bundle.floors.find((f) => f.building_id === b.id);
                if (first) setSelectedFloorId(first.id);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: b.id === effectiveBuildingId ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: b.id === effectiveBuildingId ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                {b.name}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        <View style={styles.chipRow}>
          {floors.map((fl) => {
            const accent = floorAccentColor(fl.floor_number);
            const active = fl.id === currentFloor?.id;
            return (
              <Pressable
                key={fl.id}
                accessibilityRole="button"
                onPress={() => setSelectedFloorId(fl.id)}
                style={[styles.chip, { backgroundColor: active ? accent : theme.backgroundElement, borderColor: accent }]}>
                <ThemedText type="caption" style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                  {fl.name}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>

        {viewMode === '2d' && currentFloor ? (
          <FloorPlan2D
            floor={currentFloor}
            objects={bundle.objects}
            nodes={bundle.nodes}
            edges={bundle.edges}
            qrLocations={bundle.qrLocations}
            route={route}
            currentNodeId={workspace?.assignedRoom?.entry_node_id ?? null}
            destinationRoomId={targetRoom?.id ?? workspace?.assignedRoom?.id ?? null}
            selectedObjectId={inspectedRoom?.id ?? null}
            onSelectObject={(obj) => setInspectedRoom(obj)}
            height={380}
          />
        ) : (
          <FloorPlan3D
            bundle={bundle}
            buildingId={effectiveBuildingId}
            route={route}
            currentFloorId={workspace?.assignedRoom?.floor_id ?? null}
            destinationFloorId={targetRoom?.floor_id ?? null}
            destinationRoomId={targetRoom?.id ?? workspace?.assignedRoom?.id ?? null}
            onSelectRoom={(room) => setInspectedRoom(room)}
            height={380}
          />
        )}

        {inspectedRoom && inspectedRoom.object_type !== 'wall' && inspectedRoom.object_type !== 'corridor' ? (
          <RoomInfoCard
            room={inspectedRoom}
            building={bundle.buildings.find((b) => b.id === inspectedRoom.building_id) ?? null}
            floor={bundle.floors.find((f) => f.id === inspectedRoom.floor_id) ?? null}
            doctors={roomDoctorsMap?.[inspectedRoom.id] ?? []}
            onClose={() => setInspectedRoom(null)}
            onNavigate={
              workspace?.assignedRoom?.entry_node_id && inspectedRoom.entry_node_id && inspectedRoom.id !== workspace.assignedRoom.id
                ? (rm) => void handleRouteFromWorkRoom(rm)
                : undefined
            }
            navigateLabel="Xem đường từ phòng của tôi"
          />
        ) : null}
      </Card>

      {/* Quick Route to Related Rooms */}
      <Card style={styles.card}>
        <ThemedText type="heading">Xem đường đến phòng / khu chức năng liên quan</ThemedText>
        <View style={styles.chipRow}>
          {relatedDestinations.slice(0, 10).map((obj) => (
            <Pressable
              key={obj.id}
              accessibilityRole="button"
              onPress={() => void handleRouteFromWorkRoom(obj)}
              style={[
                styles.chip,
                {
                  backgroundColor: targetRoom?.id === obj.id ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: targetRoom?.id === obj.id ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                {obj.code ? `${obj.code} · ` : ''}
                {obj.name || INDOOR_OBJECT_META[obj.object_type].label}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        {route ? (
          <View style={styles.stepsBox}>
            <View style={styles.rowBetween}>
              <ThemedText type="smallBold" themeColor="primary">
                Tuyến tới {route.destinationLabel}: {route.totalDistanceMeters} m (~
                {Math.max(1, Math.ceil(route.estimatedWalkSeconds / 60))} phút)
              </ThemedText>
              <Button title="Xóa tuyến" size="sm" variant="ghost" onPress={() => { setRoute(null); setTargetRoom(null); }} />
            </View>
            {route.steps.map((s) => (
              <ThemedText key={s.index} type="small">
                {s.index + 1}. {s.instructionVi}
              </ThemedText>
            ))}
          </View>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  stepsBox: { gap: Spacing.xs },
});
