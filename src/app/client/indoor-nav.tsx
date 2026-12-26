import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { INDOOR_HARDWARE_ADAPTERS } from '@/core/data/indoor-repository';
import { checkActiveRouteValidity } from '@/core/domain/indoor-routing';
import type {
  IndoorMapObject,
  IndoorObjectType,
  IndoorRoute,
  IndoorRouteCriteria,
  ResolvedIndoorPosition,
} from '@/core/domain/indoor-types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import { useBranches } from '@/features/branches/hooks/use-branches';
import {
  useAppointmentIndoorTarget,
  useCalculateIndoorRoute,
  useIndoorRoomSearch,
  usePublishedIndoorMap,
  useResolveIndoorQr,
} from '@/features/indoor/hooks/use-indoor';
import { FloorPlan2D } from '@/features/indoor/ui/floor-plan-2d';
import { FloorPlan3D } from '@/features/indoor/ui/floor-plan-3d';
import {
  floorAccentColor,
  INDOOR_CRITERIA_OPTIONS,
  INDOOR_OBJECT_META,
  INDOOR_STEP_ICON,
  POSITION_SOURCE_META,
  QUICK_AMENITY_FILTERS,
} from '@/features/indoor/ui/indoor-labels';
import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { INDOOR_GPS_DISCLAIMER } from '@/shared/i18n/location-vi';
import { useOffline } from '@/shared/offline/offline-context';
import { getIndoorOfflineSyncedAt } from '@/shared/platform/indoor-sync';
import {
  isVoiceGuidanceSupported,
  speakVietnamese,
  stopVoiceGuidance,
} from '@/shared/platform/voice-guidance';
import { useSession } from '@/shared/session/session';
import { useTextScale, type TextScale } from '@/shared/theme/text-scale';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type DisplayMode = '2d' | '3d' | 'steps_only';

export default function PatientIndoorNavScreen() {
  const params = useLocalSearchParams<{ branchId?: string; appointmentId?: string; roomId?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();
  const { scale, setScale } = useTextScale();

  const { data: liveBranches } = useBranches();
  const { data: liveAppointments } = usePatientAppointments(user?.id);

  const branches = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.branches : (liveBranches ?? [])),
    [isOnline, patientBundle, liveBranches],
  );
  const appointments = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.upcomingAppointments : (liveAppointments ?? [])),
    [isOnline, patientBundle, liveAppointments],
  );

  const linkedAppointment = useMemo(() => {
    if (params.appointmentId) {
      return appointments.find((a) => a.appointment.id === params.appointmentId) ?? null;
    }
    return nextAppointment(appointments);
  }, [appointments, params.appointmentId]);

  const { data: apptTarget } = useAppointmentIndoorTarget(linkedAppointment?.appointment.id);

  const [manualBranchId, setManualBranchId] = useState<string | null>(null);
  const selectedBranchId =
    manualBranchId ||
    params.branchId ||
    apptTarget?.branchId ||
    linkedAppointment?.appointment.branch_id ||
    linkedAppointment?.doctor.doctor.branch_id ||
    'b1';

  const { data: bundle, loading: mapLoading } = usePublishedIndoorMap(selectedBranchId);

  // Search & Amenity filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [amenityFilter, setAmenityFilter] = useState<IndoorObjectType | 'all'>('all');
  const { data: searchResults } = useIndoorRoomSearch(selectedBranchId, {
    query: searchQuery,
    objectType: amenityFilter,
  });

  // Positioning state (QR verified or manual landmark — never guessed!)
  const [position, setPosition] = useState<ResolvedIndoorPosition | null>(null);
  const [qrInput, setQrInput] = useState('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [showQrPanel, setShowQrPanel] = useState(false);

  // Navigation state
  const [criteria, setCriteria] = useState<IndoorRouteCriteria>('shortest');
  const [selectedDestRoom, setSelectedDestRoom] = useState<IndoorMapObject | null>(null);
  const [route, setRoute] = useState<IndoorRoute | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeAlert, setRouteAlert] = useState<string | null>(null);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('2d');
  const [voiceEnabled, setVoiceEnabled] = useState(false);

  // Floor & building viewer state
  const [viewingBuildingId, setViewingBuildingId] = useState<string>('');
  const [viewingFloorId, setViewingFloorId] = useState<string>('');
  const [inspectedRoom, setInspectedRoom] = useState<IndoorMapObject | null>(null);

  const resolveQrMut = useResolveIndoorQr();
  const routeMut = useCalculateIndoorRoute();

  const effectiveBuildingId = useMemo(() => {
    if (!bundle) return '';
    if (viewingBuildingId && bundle.buildings.some((b) => b.id === viewingBuildingId)) {
      return viewingBuildingId;
    }
    return bundle.buildings[0]?.id ?? '';
  }, [bundle, viewingBuildingId]);

  const effectiveFloorId = useMemo(() => {
    if (!bundle) return '';
    if (viewingFloorId && bundle.floors.some((f) => f.id === viewingFloorId)) {
      return viewingFloorId;
    }
    return bundle.floors.find((f) => f.building_id === effectiveBuildingId)?.id ?? bundle.floors[0]?.id ?? '';
  }, [bundle, viewingFloorId, effectiveBuildingId]);

  useEffect(() => {
    return () => stopVoiceGuidance();
  }, []);

  const [manualStartBuildingId, setManualStartBuildingId] = useState<string>('');
  const [manualStartFloorId, setManualStartFloorId] = useState<string>('');

  const publicStartNodes = useMemo(
    () => (bundle ? bundle.nodes.filter((n) => n.is_active && (n.is_public_start || n.node_type === 'entrance')) : []),
    [bundle],
  );

  const effectiveManualBuildingId = useMemo(() => {
    if (!bundle) return '';
    if (manualStartBuildingId && bundle.buildings.some((b) => b.id === manualStartBuildingId)) {
      return manualStartBuildingId;
    }
    return bundle.buildings[0]?.id ?? '';
  }, [bundle, manualStartBuildingId]);

  const manualBuildingFloors = useMemo(
    () => (bundle ? bundle.floors.filter((f) => f.building_id === effectiveManualBuildingId) : []),
    [bundle, effectiveManualBuildingId],
  );

  const effectiveManualFloorId = useMemo(() => {
    if (!bundle) return '';
    if (manualStartFloorId && manualBuildingFloors.some((f) => f.id === manualStartFloorId)) {
      return manualStartFloorId;
    }
    return manualBuildingFloors[0]?.id ?? '';
  }, [bundle, manualStartFloorId, manualBuildingFloors]);

  const filteredManualStartNodes = useMemo(
    () =>
      publicStartNodes.filter(
        (n) =>
          (!effectiveManualBuildingId || n.building_id === effectiveManualBuildingId) &&
          (!effectiveManualFloorId || n.floor_id === effectiveManualFloorId),
      ),
    [publicStartNodes, effectiveManualBuildingId, effectiveManualFloorId],
  );

  const computeAndApplyRoute = useCallback(
    async (startNodeId: string, destRoom: IndoorMapObject, nextCriteria: IndoorRouteCriteria) => {
      setRouteError(null);
      setRouteAlert(null);
      const res = await routeMut.run({
        branchId: selectedBranchId,
        startNodeId,
        destinationRoomId: destRoom.id,
        criteria: nextCriteria,
      });
      if (!res.ok) {
        setRouteError('Không thể tính toán tuyến đường. Vui lòng thử lại.');
        return;
      }
      if (!res.value.ok) {
        setRoute(null);
        setRouteError(res.value.detail ?? 'Không tìm thấy tuyến đường phù hợp.');
        return;
      }
      const computed = res.value.route;
      setRoute(computed);
      setActiveStepIdx(0);
      const firstStep = computed.steps[0];
      if (firstStep) {
        setViewingBuildingId(firstStep.buildingId);
        setViewingFloorId(firstStep.floorId);
        if (voiceEnabled) speakVietnamese(firstStep.voiceTextVi);
      }
    },
    [routeMut, selectedBranchId, voiceEnabled],
  );

  // Automatically check active route validity if Admin publishes a new version or closes a corridor!
  useEffect(() => {
    if (!route || !bundle || !selectedDestRoom) return;
    const check = checkActiveRouteValidity(route, bundle);
    if (check.valid) return;

    let cancelled = false;
    const msg =
      check.reason === 'edge_closed'
        ? 'Một đoạn hành lang hoặc thang máy trên tuyến vừa bị tạm đóng. Hệ thống đã tự động tìm tuyến đường thay thế.'
        : check.reason === 'map_updated'
          ? 'Sơ đồ bệnh viện vừa được cập nhật phiên bản mới. Tuyến đường đang được tính lại theo sơ đồ mới nhất.'
          : check.reason === 'room_changed'
            ? 'Vị trí phòng khám vừa thay đổi. Hệ thống đang cập nhật đường đi mới.'
            : 'Phòng khám đích hiện tạm ngừng hoạt động.';

    const timer = setTimeout(() => {
      if (cancelled) return;
      setRouteAlert(msg);

      if (check.reason === 'room_inactive') {
        setRoute(null);
        return;
      }

      const refreshedRoom =
        bundle.objects.find((o) => o.id === selectedDestRoom.id && o.is_active) ??
        bundle.objects.find((o) => o.code === selectedDestRoom.code && o.is_active);
      const startNodeId = position?.nodeId ?? publicStartNodes[0]?.id;
      if (refreshedRoom && startNodeId) {
        setSelectedDestRoom(refreshedRoom);
        void computeAndApplyRoute(startNodeId, refreshedRoom, criteria);
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bundle, route, selectedDestRoom, position, publicStartNodes, criteria, computeAndApplyRoute]);

  const handleSelectManualStart = (nodeId: string) => {
    if (!bundle) return;
    const node = bundle.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const nextPos: ResolvedIndoorPosition = {
      source: 'manual_landmark',
      branchId: bundle.branchId,
      buildingId: node.building_id,
      floorId: node.floor_id,
      nodeId: node.id,
      label: node.label || 'Điểm xuất phát',
      mapVersionId: bundle.version.id,
      resolvedAtIso: new Date().toISOString(),
    };
    setPosition(nextPos);
    setViewingBuildingId(node.building_id);
    setViewingFloorId(node.floor_id);
    setQrError(null);
    if (selectedDestRoom) {
      void computeAndApplyRoute(node.id, selectedDestRoom, criteria);
    }
  };

  const handleVerifyQr = async (codeToVerify?: string) => {
    const raw = (codeToVerify ?? qrInput).trim();
    if (!raw) {
      setQrError('Vui lòng nhập hoặc quét mã QR nội viện.');
      return;
    }
    setQrError(null);
    const res = await resolveQrMut.run(raw, selectedBranchId);
    if (!res.ok) {
      setQrError('Không thể xác thực mã QR. Vui lòng thử lại.');
      return;
    }
    if (!res.value.ok) {
      const msg =
        res.value.errorCode === 'WRONG_BRANCH'
          ? 'Mã QR này thuộc một chi nhánh bệnh viện khác. Vui lòng chọn đúng chi nhánh hoặc quét mã QR tại nơi bạn đang đứng.'
          : res.value.errorCode === 'QR_OUTDATED_VERSION'
            ? 'Mã QR này thuộc phiên bản bản đồ cũ đã hết hiệu lực. Vui lòng quét mã QR mới nhất hoặc chọn vị trí thủ công.'
            : res.value.errorCode === 'INVALID_QR_FORMAT'
              ? 'Mã QR không hợp lệ hoặc bị sai định dạng xác thực.'
              : res.value.errorCode === 'QR_INACTIVE'
                ? 'Mã QR này đã bị vô hiệu hóa.'
                : 'Không tìm thấy vị trí tương ứng với mã QR này trên bản đồ hiện hành.';
      setQrError(msg);
      return;
    }
    const pos = res.value.position;
    setPosition(pos);
    setViewingBuildingId(pos.buildingId);
    setViewingFloorId(pos.floorId);
    setShowQrPanel(false);
    setQrInput(raw);
    toast({ tone: 'success', title: 'Đã xác định vị trí từ QR', description: pos.label });
    if (selectedDestRoom) {
      void computeAndApplyRoute(pos.nodeId, selectedDestRoom, criteria);
    }
  };

  const handleStartToRoom = async (room: IndoorMapObject) => {
    setSelectedDestRoom(room);
    setInspectedRoom(room);
    if (!position) {
      setShowQrPanel(true);
      toast({
        tone: 'info',
        title: 'Chọn vị trí xuất phát của bạn',
        description: 'Quét mã QR gần nhất hoặc chọn sảnh / khu vực bạn đang đứng để bắt đầu chỉ đường.',
      });
      return;
    }
    await computeAndApplyRoute(position.nodeId, room, criteria);
  };

  const handleStepChange = (nextIdx: number) => {
    if (!route) return;
    const clamped = Math.max(0, Math.min(route.steps.length - 1, nextIdx));
    setActiveStepIdx(clamped);
    const step = route.steps[clamped];
    if (step) {
      // Automatically switch floor/building when step transitions floor!
      setViewingBuildingId(step.buildingId);
      setViewingFloorId(step.toFloorId ?? step.floorId);
      if (voiceEnabled) speakVietnamese(step.voiceTextVi);
    }
  };

  const toggleVoice = () => {
    if (!isVoiceGuidanceSupported()) {
      toast({
        tone: 'info',
        title: 'Thiết bị chưa hỗ trợ đọc giọng nói',
        description: 'Bạn vẫn có thể xem đầy đủ hướng dẫn từng bước bằng chữ lớn trên màn hình.',
      });
      return;
    }
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (!next) {
      stopVoiceGuidance();
    } else if (route?.steps[activeStepIdx]) {
      speakVietnamese(route.steps[activeStepIdx].voiceTextVi);
    }
  };

  const cycleTextScale = () => {
    const next: TextScale = scale === 1 ? 1.15 : scale === 1.15 ? 1.3 : 1;
    setScale(next);
  };

  const activeStep = route?.steps[activeStepIdx] ?? null;
  const viewingFloors = useMemo(
    () => (bundle ? bundle.floors.filter((f) => f.building_id === effectiveBuildingId) : []),
    [bundle, effectiveBuildingId],
  );
  const currentFloor = useMemo(
    () => bundle?.floors.find((f) => f.id === effectiveFloorId) ?? viewingFloors[0] ?? null,
    [bundle, effectiveFloorId, viewingFloors],
  );

  const destBuilding = useMemo(
    () => (bundle && selectedDestRoom ? bundle.buildings.find((b) => b.id === selectedDestRoom.building_id) ?? null : null),
    [bundle, selectedDestRoom],
  );
  const destFloor = useMemo(
    () => (bundle && selectedDestRoom ? bundle.floors.find((f) => f.id === selectedDestRoom.floor_id) ?? null : null),
    [bundle, selectedDestRoom],
  );

  const syncedAt = getIndoorOfflineSyncedAt();

  return (
    <Screen scroll>
      <PageHeader
        title="Tìm phòng & Chỉ đường nội viện"
        subtitle="Bản đồ 2D/3D, định vị QR và hướng dẫn từng bước dễ hiểu cho mọi lứa tuổi"
        action={
          <View style={styles.chipRow}>
            <Button
              title={scale >= 1.3 ? 'Chữ: Rất lớn' : scale >= 1.15 ? 'Chữ: Lớn' : 'Chữ: Chuẩn'}
              icon="text-outline"
              size="sm"
              variant="secondary"
              onPress={cycleTextScale}
            />
            <Button
              title={voiceEnabled ? 'Tắt giọng nói' : 'Đọc chỉ dẫn'}
              icon={voiceEnabled ? 'volume-high' : 'volume-mute-outline'}
              size="sm"
              variant={voiceEnabled ? 'primary' : 'secondary'}
              onPress={toggleVoice}
            />
          </View>
        }
      />

      {/* Offline Mode Warning */}
      {!isOnline ? (
        <Notice tone="warning">
          Đang ở chế độ ngoại tuyến. Bạn đang xem sơ đồ nội viện đã lưu trên thiết bị
          {syncedAt ? ` (đồng bộ lúc ${syncedAt.slice(11, 16)})` : ''} — dữ liệu có thể đã cũ nếu bệnh viện vừa cập nhật sơ đồ.
        </Notice>
      ) : null}

      {/* Branch Selector */}
      <View style={styles.chipRow}>
        {branches.map((b) => {
          const active = b.id === selectedBranchId;
          return (
            <Pressable
              key={b.id}
              accessibilityRole="button"
              onPress={() => {
                setManualBranchId(b.id);
                setPosition(null);
                setRoute(null);
                setSelectedDestRoom(null);
                setRouteError(null);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.primary : theme.backgroundElement,
                  borderColor: active ? theme.primary : theme.border,
                },
              ]}>
              <ThemedText type="small" style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                {b.name}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>

      {/* Quick Appointment Navigation Banner */}
      {linkedAppointment && apptTarget ? (
        <Card accent={theme.primary} style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.flex}>
              <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                LỊCH HẸN SẮP TỚI CỦA BẠN
              </ThemedText>
              <ThemedText type="heading">
                {apptTarget.doctorName} · {apptTarget.specialtyName}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {timeLabel(linkedAppointment.slot.start_time)} · {fmtDate(linkedAppointment.slot.slot_date)}
              </ThemedText>
              {apptTarget.room ? (
                <ThemedText type="smallBold" themeColor="primary">
                  {apptTarget.room.name} ({apptTarget.room.code}) · {apptTarget.floor?.name} · {apptTarget.building?.name}
                </ThemedText>
              ) : (
                <ThemedText type="small" themeColor="textSecondary">
                  Phòng {apptTarget.doctorRoomCode || 'chưa gắn trên sơ đồ'}
                </ThemedText>
              )}
            </View>
          </View>
          {apptTarget.roomChangedNotice ? <Notice tone="warning">{apptTarget.roomChangedNotice}</Notice> : null}
          {apptTarget.room ? (
            <Button
              title="Tìm đường đến phòng khám"
              icon="navigate"
              fullWidth
              onPress={() => void handleStartToRoom(apptTarget.room!)}
            />
          ) : null}
        </Card>
      ) : null}

      {mapLoading && !bundle ? (
        <Card style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.primary} />
          <ThemedText type="small" themeColor="textSecondary">
            Đang tải sơ đồ bệnh viện…
          </ThemedText>
        </Card>
      ) : !bundle ? (
        <EmptyState
          icon="map-outline"
          title="Chi nhánh chưa có sơ đồ nội viện"
          description="Quản trị viên chưa xuất bản sơ đồ hướng dẫn bên trong cho chi nhánh này."
          action={<Button title="Quay lại" onPress={() => router.back()} />}
        />
      ) : (
        <>
          {/* ================================================================= */}
          {/* POSITIONING PANEL (QR VERIFIED OR MANUAL START — NEVER GUESSED)   */}
          {/* ================================================================= */}
          <Card style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.flex}>
                <ThemedText type="heading">1. Vị trí hiện tại của bạn</ThemedText>
                {position ? (
                  <View style={styles.posRow}>
                    <Icon name="location" size={18} color="primary" />
                    <ThemedText type="smallBold" themeColor="primary" style={styles.flex}>
                      {position.label}
                    </ThemedText>
                  </View>
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    Chưa xác định vị trí. Hãy quét mã QR tại sảnh/hành lang hoặc chọn vị trí bạn đang đứng bên dưới (không dùng GPS ngoài trời để đoán tầng).
                  </ThemedText>
                )}
              </View>
              <Button
                title={showQrPanel ? 'Ẩn quét QR' : 'Quét mã QR'}
                icon="qr-code-outline"
                size="sm"
                variant={position?.source === 'qr_verified' ? 'secondary' : 'primary'}
                onPress={() => setShowQrPanel((v) => !v)}
              />
            </View>

            {position ? (
              <View
                style={[
                  styles.sourcePill,
                  {
                    backgroundColor:
                      POSITION_SOURCE_META[position.source].tone === 'success' ? theme.successSoft : theme.primarySoft,
                  },
                ]}>
                <ThemedText
                  type="caption"
                  style={{
                    fontWeight: '700',
                    color: POSITION_SOURCE_META[position.source].tone === 'success' ? theme.success : theme.primary,
                  }}>
                  {POSITION_SOURCE_META[position.source].label}
                </ThemedText>
              </View>
            ) : null}

            {/* QR Verification Panel */}
            {showQrPanel ? (
              <View style={[styles.subPanel, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
                <ThemedText type="smallBold">Quét hoặc nhập mã QR dán tại bệnh viện</ThemedText>
                <View style={styles.qrInputRow}>
                  <View style={styles.flex}>
                    <TextField
                      label="Mã QR định vị"
                      value={qrInput}
                      onChangeText={setQrInput}
                      placeholder="VD: CC-INDOOR:b1:qr-b1-lobby:XXXX"
                      onSubmitEditing={() => void handleVerifyQr()}
                    />
                  </View>
                  <Button
                    title="Xác thực"
                    size="sm"
                    loading={resolveQrMut.busy}
                    onPress={() => void handleVerifyQr()}
                  />
                </View>
                {qrError ? <Notice tone="danger">{qrError}</Notice> : null}

                {bundle.qrLocations.length > 0 ? (
                  <View style={styles.sectionSm}>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Điểm QR hiện có tại chi nhánh (chạm để chọn nhanh hoặc tìm bảng QR gần nhất):
                    </ThemedText>
                    <View style={styles.chipRow}>
                      {bundle.qrLocations.map((qr) => (
                        <Pressable
                          key={qr.id}
                          accessibilityRole="button"
                          onPress={() => void handleVerifyQr(qr.qr_code)}
                          style={[styles.chip, { backgroundColor: theme.surface, borderColor: theme.primary }]}>
                          <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                            QR: {qr.label}
                          </ThemedText>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Patient-friendly indoor GPS disclaimer (Section VIII) */}
            <Notice tone="info">{INDOOR_GPS_DISCLAIMER}</Notice>

            {/* Manual Start Point Selector: Building -> Floor -> Public Landmarks (Section 5.1 Method 2) */}
            <View style={styles.sectionSm}>
              <ThemedText type="caption" themeColor="textSecondary">
                Hoặc chọn vị trí xuất phát thủ công (Tòa nhà → Tầng → Điểm công cộng):
              </ThemedText>
              {bundle.buildings.length > 1 ? (
                <View style={styles.chipRow}>
                  {bundle.buildings.map((bld) => {
                    const active = bld.id === effectiveManualBuildingId;
                    return (
                      <Pressable
                        key={bld.id}
                        accessibilityRole="button"
                        onPress={() => {
                          setManualStartBuildingId(bld.id);
                          setManualStartFloorId('');
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.primarySoft : theme.backgroundElement,
                            borderColor: active ? theme.primary : theme.border,
                          },
                        ]}>
                        <ThemedText type="caption" style={{ color: active ? theme.primary : theme.text, fontWeight: '700' }}>
                          {bld.name}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              {manualBuildingFloors.length > 1 ? (
                <View style={styles.chipRow}>
                  {manualBuildingFloors.map((fl) => {
                    const active = fl.id === effectiveManualFloorId;
                    return (
                      <Pressable
                        key={fl.id}
                        accessibilityRole="button"
                        onPress={() => setManualStartFloorId(fl.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.primarySoft : theme.backgroundElement,
                            borderColor: active ? theme.primary : theme.border,
                          },
                        ]}>
                        <ThemedText type="caption" style={{ color: active ? theme.primary : theme.text, fontWeight: '700' }}>
                          {fl.name}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <View style={styles.chipRow}>
                {(filteredManualStartNodes.length > 0 ? filteredManualStartNodes : publicStartNodes).map((n) => {
                  const selected = position?.nodeId === n.id;
                  const fl = bundle.floors.find((f) => f.id === n.floor_id);
                  return (
                    <Pressable
                      key={n.id}
                      accessibilityRole="button"
                      onPress={() => handleSelectManualStart(n.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? theme.primary : theme.backgroundElement,
                          borderColor: selected ? theme.primary : theme.border,
                        },
                      ]}>
                      <ThemedText type="caption" style={{ color: selected ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                        {n.label} ({fl?.name})
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Honest Hardware Positioning Capability Status (Section 5.1 Method 3 — never faked) */}
            <ThemedText type="caption" themeColor="textTertiary">
              Định vị tự động trong nhà ({INDOOR_HARDWARE_ADAPTERS.map((a) => a.displayName).join(', ')}):{' '}
              {INDOOR_HARDWARE_ADAPTERS.some((a) => a.isInfrastructureAvailable())
                ? 'Sẵn sàng'
                : 'Chưa lắp đặt hạ tầng cảm biến tại chi nhánh này — vui lòng dùng QR hoặc chọn thủ công.'}
            </ThemedText>
          </Card>

          {/* ================================================================= */}
          {/* ROOM & AMENITY SEARCH + ROUTING CRITERIA                          */}
          {/* ================================================================= */}
          <Card style={styles.card}>
            <ThemedText type="heading">2. Tìm phòng khám hoặc tiện ích cần đến</ThemedText>
            <TextField
              label="Tìm theo tên phòng, mã phòng, tên bác sĩ, khoa hoặc dịch vụ"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="VD: Tim mạch, P.203, BS. Hùng, Nhà thuốc, Xét nghiệm…"
            />

            {/* Quick Amenity Chips */}
            <View style={styles.chipRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setAmenityFilter('all')}
                style={[
                  styles.chip,
                  {
                    backgroundColor: amenityFilter === 'all' ? theme.primary : theme.backgroundElement,
                    borderColor: amenityFilter === 'all' ? theme.primary : theme.border,
                  },
                ]}>
                <ThemedText type="caption" style={{ color: amenityFilter === 'all' ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                  Tất cả
                </ThemedText>
              </Pressable>
              {QUICK_AMENITY_FILTERS.map((a) => {
                const active = amenityFilter === a.type;
                return (
                  <Pressable
                    key={a.type}
                    accessibilityRole="button"
                    onPress={() => setAmenityFilter(active ? 'all' : a.type)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.primary : theme.backgroundElement,
                        borderColor: active ? theme.primary : theme.border,
                      },
                    ]}>
                    <ThemedText type="caption" style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                      {a.label}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>

            {/* Route Criteria (including Wheelchair Accessibility Mode) */}
            <View style={styles.sectionSm}>
              <ThemedText type="caption" themeColor="textSecondary">
                Tiêu chí chỉ đường:
              </ThemedText>
              <View style={styles.chipRow}>
                {INDOOR_CRITERIA_OPTIONS.map((opt) => {
                  const active = criteria === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setCriteria(opt.id);
                        if (position && selectedDestRoom) {
                          void computeAndApplyRoute(position.nodeId, selectedDestRoom, opt.id);
                        }
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.primary : theme.surfaceSubtle,
                          borderColor: active ? theme.primary : theme.border,
                        },
                      ]}>
                      <ThemedText type="caption" style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                        {opt.label}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Search Results List */}
            <View style={styles.resultsList}>
              {(searchResults ?? []).slice(0, 8).map((item) => {
                const isSelected = selectedDestRoom?.id === item.room.id;
                const meta = INDOOR_OBJECT_META[item.room.object_type];
                return (
                  <View
                    key={item.room.id}
                    style={[
                      styles.roomRow,
                      {
                        backgroundColor: isSelected ? theme.primarySoft : theme.surfaceSubtle,
                        borderColor: isSelected ? theme.primary : theme.borderSubtle,
                      },
                    ]}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleStartToRoom(item.room)}
                      style={[styles.flex, styles.roomInfoPress]}>
                      <View style={[styles.roomIconBox, { backgroundColor: meta.fill, borderColor: meta.border }]}>
                        <Icon name={meta.icon} size={20} rawColor={meta.text} />
                      </View>
                      <View style={styles.flex}>
                        <ThemedText type="smallBold">
                          {item.room.name} {item.room.code ? `(${item.room.code})` : ''}
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          {item.building.name} · {item.floor.name}
                          {item.room.department ? ` · ${item.room.department}` : ''}
                        </ThemedText>
                        {item.matchedDoctors.length > 0 ? (
                          <ThemedText type="caption" themeColor="primary">
                            {item.matchedDoctors.map((d) => d.name).join(', ')}
                          </ThemedText>
                        ) : null}
                      </View>
                    </Pressable>
                    <Button
                      title="Chỉ đường"
                      size="sm"
                      onPress={() => void handleStartToRoom(item.room)}
                    />
                  </View>
                );
              })}
              {searchResults && searchResults.length === 0 ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Không tìm thấy phòng khám hoặc tiện ích phù hợp với từ khóa “{searchQuery}”.
                </ThemedText>
              ) : null}
            </View>
          </Card>

          {/* Route Alerts / Errors */}
          {routeAlert ? <Notice tone="warning">{routeAlert}</Notice> : null}
          {routeError ? <Notice tone="danger">{routeError}</Notice> : null}

          {/* ================================================================= */}
          {/* ACTIVE TURN-BY-TURN GUIDANCE BANNER                               */}
          {/* ================================================================= */}
          {route && activeStep ? (
            <Card accent={theme.primary} style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={styles.flex}>
                  <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                    ĐANG CHỈ ĐƯỜNG TỚI {route.destinationLabel.toUpperCase()}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {destBuilding?.name} · {destFloor?.name} · Tổng {route.totalDistanceMeters} m (~
                    {Math.max(1, Math.ceil(route.estimatedWalkSeconds / 60))} phút)
                    {route.floorChanges > 0 ? ` · Đổi ${route.floorChanges} tầng` : ' · Cùng tầng'}
                  </ThemedText>
                </View>
                <Button
                  title="Kết thúc"
                  size="sm"
                  variant="danger"
                  onPress={() => {
                    stopVoiceGuidance();
                    setRoute(null);
                    setSelectedDestRoom(null);
                  }}
                />
              </View>

              {/* Big High-Contrast Current Step Card */}
              <View style={[styles.activeStepBox, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}>
                <View style={[styles.stepIconBig, { backgroundColor: theme.primary }]}>
                  <Icon name={INDOOR_STEP_ICON[activeStep.action]} size={26} rawColor="#FFFFFF" />
                </View>
                <View style={styles.flex}>
                  <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                    Bước {activeStep.index + 1} / {route.steps.length} · {activeStep.floorName} · {activeStep.buildingName}
                  </ThemedText>
                  <ThemedText type="heading">{activeStep.instructionVi}</ThemedText>
                  {activeStep.distanceMeters > 0 ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      Khoảng cách đoạn này: ~{activeStep.distanceMeters} m
                    </ThemedText>
                  ) : null}
                </View>
              </View>

              {/* Large Elderly-Friendly Step Controls */}
              <View style={styles.stepControls}>
                <Button
                  title="Bước trước"
                  icon="chevron-back"
                  variant="secondary"
                  disabled={activeStepIdx === 0}
                  onPress={() => handleStepChange(activeStepIdx - 1)}
                />
                <Button
                  title={activeStepIdx < route.steps.length - 1 ? 'Bước tiếp theo' : 'Đã đến nơi'}
                  icon="chevron-forward"
                  disabled={activeStepIdx >= route.steps.length - 1}
                  onPress={() => handleStepChange(activeStepIdx + 1)}
                />
                <Button
                  title="Đi nhầm đường?"
                  icon="qr-code-outline"
                  variant="secondary"
                  onPress={() => setShowQrPanel(true)}
                />
              </View>
            </Card>
          ) : null}

          {/* ================================================================= */}
          {/* 2D / 3D / TEXT-ONLY VIEW SWITCHER & INTERACTIVE MAP               */}
          {/* ================================================================= */}
          <Card style={styles.card}>
            <View style={styles.rowBetween}>
              <ThemedText type="heading">3. Sơ đồ & Hướng dẫn chi tiết</ThemedText>
              <Segmented
                value={displayMode}
                onChange={setDisplayMode}
                options={[
                  { id: '2d', label: '2D' },
                  { id: '3d', label: '3D' },
                  { id: 'steps_only', label: 'Chỉ dẫn' },
                ]}
              />
            </View>

            {/* Building & Floor Switcher */}
            {displayMode !== 'steps_only' ? (
              <View style={styles.sectionSm}>
                <View style={styles.chipRow}>
                  {bundle.buildings.map((b) => (
                    <Pressable
                      key={b.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setViewingBuildingId(b.id);
                        const firstFl = bundle.floors.find((f) => f.building_id === b.id);
                        if (firstFl) setViewingFloorId(firstFl.id);
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: b.id === effectiveBuildingId ? theme.primary : theme.backgroundElement,
                          borderColor: theme.border,
                        },
                      ]}>
                      <ThemedText
                        type="caption"
                        style={{ color: b.id === effectiveBuildingId ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                        {b.name}
                      </ThemedText>
                    </Pressable>
                  ))}
                </View>

                <View style={styles.chipRow}>
                  {viewingFloors.map((fl) => {
                    const active = fl.id === currentFloor?.id;
                    const accent = floorAccentColor(fl.floor_number);
                    const isStartFloor = position?.floorId === fl.id;
                    const isDestFloor = selectedDestRoom?.floor_id === fl.id;
                    return (
                      <Pressable
                        key={fl.id}
                        accessibilityRole="button"
                        onPress={() => setViewingFloorId(fl.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? accent : theme.backgroundElement,
                            borderColor: accent,
                          },
                        ]}>
                        <ThemedText
                          type="caption"
                          style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                          {fl.name}
                          {isStartFloor ? ' · Đang đứng' : ''}
                          {isDestFloor ? ' · Đích' : ''}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {/* 2D Map */}
            {displayMode === '2d' && currentFloor ? (
              <FloorPlan2D
                floor={currentFloor}
                objects={bundle.objects}
                nodes={bundle.nodes}
                edges={bundle.edges}
                qrLocations={bundle.qrLocations}
                route={route}
                activeStepIndex={activeStepIdx}
                currentNodeId={position?.nodeId ?? null}
                destinationRoomId={selectedDestRoom?.id ?? null}
                onSelectObject={(obj) => setInspectedRoom(obj)}
                height={380}
              />
            ) : null}

            {/* 3D Multi-Floor Map */}
            {displayMode === '3d' && effectiveBuildingId ? (
              <FloorPlan3D
                bundle={bundle}
                buildingId={effectiveBuildingId}
                route={route}
                currentFloorId={position?.floorId ?? null}
                destinationFloorId={selectedDestRoom?.floor_id ?? null}
                destinationRoomId={selectedDestRoom?.id ?? null}
                onSelectRoom={(room, bld, fl) => {
                  setInspectedRoom(room);
                  toast({
                    tone: 'info',
                    title: `${room.name} (${room.code})`,
                    description: `${bld.name} · ${fl.name}`,
                  });
                }}
                height={380}
              />
            ) : null}

            {/* Tapped Room Info Card */}
            {inspectedRoom && inspectedRoom.object_type !== 'wall' && inspectedRoom.object_type !== 'corridor' ? (
              <View style={[styles.subPanel, { backgroundColor: theme.surfaceSubtle, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">
                      {inspectedRoom.name} {inspectedRoom.code ? `(${inspectedRoom.code})` : ''}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {bundle.buildings.find((b) => b.id === inspectedRoom.building_id)?.name} ·{' '}
                      {bundle.floors.find((f) => f.id === inspectedRoom.floor_id)?.name}
                      {inspectedRoom.description ? ` · ${inspectedRoom.description}` : ''}
                    </ThemedText>
                  </View>
                  {inspectedRoom.entry_node_id ? (
                    <Button
                      title="Chỉ đường tới đây"
                      size="sm"
                      onPress={() => void handleStartToRoom(inspectedRoom)}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Full Step-by-Step Text List (always visible below map, and primary in steps_only mode) */}
            {route ? (
              <View style={styles.sectionSm}>
                <ThemedText type="heading">Danh sách hướng dẫn từng bước ({route.steps.length} bước)</ThemedText>
                {route.steps.map((step) => {
                  const isCurrent = step.index === activeStepIdx;
                  return (
                    <Pressable
                      key={step.index}
                      accessibilityRole="button"
                      onPress={() => handleStepChange(step.index)}
                      style={[
                        styles.stepRow,
                        {
                          backgroundColor: isCurrent ? theme.primarySoft : theme.surfaceSubtle,
                          borderColor: isCurrent ? theme.primary : theme.borderSubtle,
                        },
                      ]}>
                      <View
                        style={[
                          styles.stepNumCircle,
                          { backgroundColor: isCurrent ? theme.primary : theme.backgroundElement },
                        ]}>
                        <ThemedText
                          type="caption"
                          style={{ color: isCurrent ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                          {step.index + 1}
                        </ThemedText>
                      </View>
                      <Icon
                        name={INDOOR_STEP_ICON[step.action]}
                        size={20}
                        color={isCurrent ? 'primary' : 'textSecondary'}
                      />
                      <View style={styles.flex}>
                        <ThemedText type={isCurrent ? 'smallBold' : 'small'}>{step.instructionVi}</ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          {step.buildingName} · {step.floorName}
                          {step.toFloorName ? ` → ${step.toFloorName}` : ''}
                          {step.distanceMeters > 0 ? ` · ~${step.distanceMeters} m` : ''}
                        </ThemedText>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : displayMode === 'steps_only' ? (
              <Notice tone="info">
                Hãy chọn vị trí hiện tại (mục 1) và chọn phòng khám cần đến (mục 2) để hiển thị hướng dẫn từng bước bằng chữ rõ ràng.
              </Notice>
            ) : null}
          </Card>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  sectionSm: { gap: Spacing.xs + 2 },
  centerBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: Spacing.xl, gap: Spacing.sm },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
  },
  posRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  sourcePill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  subPanel: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  qrInputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  resultsList: { gap: Spacing.xs + 2 },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    minHeight: 56,
  },
  roomInfoPress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  roomIconBox: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeStepBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1.5,
  },
  stepIconBig: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    minHeight: 52,
  },
  stepNumCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
