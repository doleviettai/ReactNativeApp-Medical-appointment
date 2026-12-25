import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { isValidCoordinates, type Coordinates, type GeocodedPlace } from '@/core/domain/geo-rules';
import {
  createInitialNavState,
  evaluateGpsQuality,
  evaluateNavigationProgress,
  formatDistanceVi,
  type GpsFix,
  type GpsSignalQuality,
  type NavigationProgressUpdate,
  type NavigationRoute,
  type NavigationStep,
  type NavigationTrackerState,
} from '@/core/domain/navigation-rules';
import type { AppointmentView, Branch } from '@/core/domain/types';
import { useAddressSearch, useBranches, useNavigationRoute } from '@/features/branches/hooks/use-branches';
import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { useOffline } from '@/shared/offline/offline-context';
import { requestCurrentLocation, watchLocation, type LocationErrorReason } from '@/shared/platform/location';
import {
  isVoiceGuidanceSupported,
  speakVietnamese,
  stopVoiceGuidance,
} from '@/shared/platform/voice-guidance';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { QrCheckinCard } from '@/shared/ui/qr-checkin-card';
import { Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

function maneuverIcon(step: NavigationStep | null): IconName {
  if (!step) return 'navigate';
  if (step.maneuverType === 'arrive') return 'flag';
  if (step.maneuverType === 'roundabout' || step.maneuverType === 'rotary') return 'refresh';
  if (step.maneuverModifier.includes('left')) return 'return-up-back';
  if (step.maneuverModifier.includes('right')) return 'return-up-forward';
  return 'arrow-up';
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function gpsStatusMeta(
  mode: 'idle' | 'gps' | 'manual',
  errorReason: LocationErrorReason | null,
  quality: GpsSignalQuality,
): { label: string; tone: 'success' | 'warning' | 'danger' | 'info' } {
  if (mode === 'manual') return { label: 'Xuất phát thủ công', tone: 'info' };
  if (errorReason === 'denied') return { label: 'GPS bị từ chối', tone: 'danger' };
  if (errorReason === 'unavailable') return { label: 'Không có GPS', tone: 'warning' };
  if (errorReason === 'timeout' || quality === 'lost') return { label: 'Mất tín hiệu GPS', tone: 'danger' };
  if (quality === 'poor') return { label: 'GPS rất yếu (>80m)', tone: 'danger' };
  if (quality === 'weak') return { label: 'GPS yếu', tone: 'warning' };
  return { label: 'GPS ổn định', tone: 'success' };
}

export default function InAppNavigationScreen() {
  const { branchId, appointmentId } = useLocalSearchParams<{ branchId?: string; appointmentId?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();

  const { data: liveBranches } = useBranches();
  const { data: liveAppointments } = usePatientAppointments(user?.id);
  const routeMut = useNavigationRoute();
  const originSearchMut = useAddressSearch();

  const branches: Branch[] = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.branches : (liveBranches ?? [])),
    [isOnline, patientBundle, liveBranches],
  );

  const appointments: AppointmentView[] = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.upcomingAppointments : (liveAppointments ?? [])),
    [isOnline, patientBundle, liveAppointments],
  );

  const linkedAppointment = useMemo(() => {
    if (appointmentId) {
      return appointments.find((a) => a.appointment.id === appointmentId) ?? null;
    }
    return nextAppointment(appointments);
  }, [appointments, appointmentId]);

  const targetBranch: Branch | null = useMemo(() => {
    const requestedId = branchId || linkedAppointment?.appointment.branch_id || linkedAppointment?.doctor.doctor.branch_id;
    if (requestedId) {
      const found = branches.find((b) => b.id === requestedId);
      if (found) return found;
    }
    return branches[0] ?? null;
  }, [branches, branchId, linkedAppointment]);

  // GPS & Navigation state
  const [originMode, setOriginMode] = useState<'idle' | 'gps' | 'manual'>('idle');
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);
  const [gpsError, setGpsError] = useState<LocationErrorReason | null>(null);
  const [gpsQuality, setGpsQuality] = useState<GpsSignalQuality>('good');

  const [isNavigating, setIsNavigating] = useState(false);
  const [followUser, setFollowUser] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [showQrOnArrival, setShowQrOnArrival] = useState(false);

  const [route, setRoute] = useState<NavigationRoute | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [rerouting, setRerouting] = useState(false);
  const [progress, setProgress] = useState<NavigationProgressUpdate | null>(null);

  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [originQuery, setOriginQuery] = useState('');
  const [originResults, setOriginResults] = useState<GeocodedPlace[]>([]);
  const [locationUpdatedNotice, setLocationUpdatedNotice] = useState(false);

  const navStateRef = useRef<NavigationTrackerState>(createInitialNavState());
  const prevDestSigRef = useRef<string | null>(null);
  const routeRef = useRef<NavigationRoute | null>(null);
  const voiceEnabledRef = useRef(voiceEnabled);
  const routeRequestIdRef = useRef(0);
  const routeFetchInFlightRef = useRef(false);
  const lastAutoRouteFetchAtRef = useRef(0);
  const lastSpokenStepRef = useRef<number>(-1);
  const reroutingRef = useRef(false);
  const stopWatchRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  const destinationCoords = useMemo<Coordinates | null>(() => {
    if (!targetBranch || !isValidCoordinates(targetBranch.latitude, targetBranch.longitude)) return null;
    return { latitude: targetBranch.latitude!, longitude: targetBranch.longitude! };
  }, [targetBranch]);

  const requestRoute = useCallback(
    async (origin: Coordinates, isReroute = false) => {
      if (!destinationCoords) {
        setRouteError('Chi nhánh chưa có tọa độ bản đồ hợp lệ.');
        return;
      }
      if (!isOnline) {
        setRouteError('Mất kết nối Internet. Chưa có dữ liệu tuyến đường offline được tải trước.');
        return;
      }
      if (isReroute) {
        if (reroutingRef.current) return;
        reroutingRef.current = true;
        setRerouting(true);
      }
      routeFetchInFlightRef.current = true;
      setRouteError(null);
      const reqId = ++routeRequestIdRef.current;

      const res = await routeMut.run(origin, destinationCoords, { isOnline });
      routeFetchInFlightRef.current = false;
      if (isReroute) {
        reroutingRef.current = false;
        setRerouting(false);
      }
      // Discard out-of-order responses from superseded requests
      if (reqId !== routeRequestIdRef.current) return;

      if (!res.ok) {
        setRouteError('Không thể kết nối máy chủ tìm đường.');
        return;
      }

      if (!res.value.ok) {
        const msg =
          res.value.errorCode === 'OFFLINE'
            ? 'Không có Internet để tải tuyến đường mới.'
            : res.value.errorCode === 'QUOTA_EXCEEDED'
              ? 'Hệ thống tìm đường đang quá tải (vượt hạn mức). Vui lòng thử lại sau ít phút.'
              : res.value.errorCode === 'NO_ROUTE'
                ? 'Không tìm thấy tuyến đường phù hợp đến chi nhánh này.'
                : 'Dịch vụ tìm đường OSRM tạm thời không phản hồi. Vui lòng thử lại.';
        setRouteError(msg);
        return;
      }

      const nextRoute = res.value.route;
      setRoute(nextRoute);
      navStateRef.current = {
        ...createInitialNavState(),
        lastRerouteAtMs: navStateRef.current.lastRerouteAtMs,
        rerouteTimestampsMs: navStateRef.current.rerouteTimestampsMs,
      };
      lastSpokenStepRef.current = -1;

      if (isReroute) {
        toast({
          tone: 'info',
          title: 'Đã cập nhật tuyến đường mới',
          description: `Còn ${nextRoute.distanceKm} km · Khoảng ${nextRoute.etaMinutes} phút.`,
        });
      }
    },
    [destinationCoords, isOnline, routeMut, toast],
  );

  // Clean up GPS watcher and speech synthesis on unmount
  const stopNavigation = useCallback(() => {
    stopWatchRef.current?.();
    stopWatchRef.current = null;
    stopVoiceGuidance();
    setIsNavigating(false);
    setFollowUser(false);
  }, []);

  useEffect(() => {
    return () => {
      stopWatchRef.current?.();
      stopWatchRef.current = null;
      stopVoiceGuidance();
    };
  }, []);

  // Process incoming live GPS fix during active navigation
  const handleLiveGpsFix = useCallback(
    (fix: GpsFix) => {
      setGpsError(null);
      setLastFix(fix);
      setUserCoords(fix.coords);
      setGpsQuality(evaluateGpsQuality(fix.accuracyMeters, fix.timestampMs));

      const activeRoute = routeRef.current;
      if (!activeRoute) {
        // Guard against unbounded OSRM request storms if the initial route fetch failed (10s cooldown).
        const nowMs = Date.now();
        if (!routeFetchInFlightRef.current && nowMs - lastAutoRouteFetchAtRef.current >= 10_000) {
          lastAutoRouteFetchAtRef.current = nowMs;
          void requestRoute(fix.coords, false);
        }
        return;
      }

      const update = evaluateNavigationProgress(activeRoute, navStateRef.current, fix);
      navStateRef.current = update.nextState;
      setProgress(update);
      setGpsQuality(update.gpsQuality);

      if (voiceEnabledRef.current && update.activeStep && update.activeStep.index !== lastSpokenStepRef.current) {
        lastSpokenStepRef.current = update.activeStep.index;
        speakVietnamese(update.activeStep.instruction);
      }

      if (update.shouldReroute) {
        void requestRoute(fix.coords, true);
      }
    },
    [requestRoute],
  );

  // Automatically recalculate route asynchronously if Admin updates clinic coordinates in real time
  useEffect(() => {
    const sig = targetBranch
      ? `${targetBranch.id}:${targetBranch.location_version}:${targetBranch.latitude}:${targetBranch.longitude}`
      : null;
    const prev = prevDestSigRef.current;
    prevDestSigRef.current = sig;
    if (!prev || !sig || prev === sig) return;

    let cancelled = false;
    navStateRef.current = createInitialNavState();
    const timer = setTimeout(() => {
      if (cancelled) return;
      setLocationUpdatedNotice(true);
      setRoute(null);
      setProgress(null);
      if (userCoords && destinationCoords && isOnline) {
        void requestRoute(userCoords, false);
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [targetBranch, userCoords, destinationCoords, isOnline, requestRoute]);

  const handleExitNavigation = () => {
    stopNavigation();
    router.back();
  };

  const handleSearchOriginAddress = async () => {
    const res = await originSearchMut.run(originQuery, { isOnline });
    if (!res.ok || !res.value.ok) {
      toast({
        tone: 'error',
        title: 'Không thể tìm địa chỉ xuất phát',
        description: !isOnline ? 'Thiết bị đang ngoại tuyến.' : 'Vui lòng thử lại hoặc nhập tọa độ.',
      });
      return;
    }
    setOriginResults(res.value.places);
    if (res.value.places.length === 0) {
      toast({ tone: 'info', title: 'Không tìm thấy địa chỉ phù hợp' });
    }
  };

  // Monitor GPS signal loss every 5s while actively navigating with GPS
  useEffect(() => {
    if (!isNavigating || originMode !== 'gps') return;
    const timer = setInterval(() => {
      setGpsQuality(evaluateGpsQuality(lastFix?.accuracyMeters ?? null, lastFix?.timestampMs ?? null));
    }, 5_000);
    return () => clearInterval(timer);
  }, [isNavigating, originMode, lastFix]);

  const handleStartLiveNavigation = async () => {
    if (!destinationCoords) {
      toast({ tone: 'error', title: 'Chi nhánh chưa có tọa độ bản đồ' });
      return;
    }

    // If user already chose a manual origin, start route preview/navigation from it
    if (originMode === 'manual' && userCoords) {
      setIsNavigating(true);
      setFollowUser(false);
      await requestRoute(userCoords, false);
      return;
    }

    // Request real GPS permission on explicit user action
    const res = await requestCurrentLocation();
    if (res.status === 'granted') {
      setOriginMode('gps');
      setGpsError(null);
      setLastFix(res.fix);
      setUserCoords(res.coords);
      setGpsQuality(evaluateGpsQuality(res.fix.accuracyMeters, res.fix.timestampMs));
      setIsNavigating(true);
      setFollowUser(true);

      await requestRoute(res.coords, false);

      // Start live GPS watch (stopped immediately when user exits navigation)
      stopWatchRef.current?.();
      stopWatchRef.current = watchLocation(handleLiveGpsFix, (reason) => {
        setGpsError(reason);
        if (reason === 'denied') {
          stopNavigation();
          toast({
            tone: 'error',
            title: 'Quyền GPS bị từ chối',
            description: 'Hãy cấp quyền vị trí hoặc chọn điểm xuất phát thủ công.',
          });
        }
      });
    } else if (res.status === 'denied') {
      setOriginMode('idle');
      setGpsError('denied');
      toast({
        tone: 'info',
        title: 'Bạn đã từ chối quyền GPS',
        description: 'Bạn có thể chọn điểm xuất phát thủ công bên dưới để xem chỉ đường.',
      });
    } else {
      setOriginMode('idle');
      setGpsError('unavailable');
      toast({
        tone: 'info',
        title: 'GPS không khả dụng trên thiết bị này',
        description: 'Hãy chọn hoặc nhập tọa độ xuất phát thủ công bên dưới.',
      });
    }
  };

  const handleSelectManualOrigin = async (coords: Coordinates) => {
    stopWatchRef.current?.();
    stopWatchRef.current = null;
    setOriginMode('manual');
    setGpsError(null);
    setUserCoords(coords);
    setFollowUser(false);
    setProgress(null);
    navStateRef.current = createInitialNavState();
    await requestRoute(coords, false);
  };

  const handleApplyManualInput = () => {
    const lat = Number(manualLat.trim());
    const lng = Number(manualLng.trim());
    if (!isValidCoordinates(lat, lng)) {
      toast({
        tone: 'error',
        title: 'Tọa độ không hợp lệ',
        description: 'Nhập vĩ độ (-90..90) và kinh độ (-180..180).',
      });
      return;
    }
    void handleSelectManualOrigin({ latitude: lat, longitude: lng });
  };

  const toggleVoice = () => {
    if (!isVoiceGuidanceSupported()) {
      toast({
        tone: 'info',
        title: 'Thiết bị chưa hỗ trợ đọc giọng nói',
        description: 'Hướng dẫn từng bước vẫn hiển thị đầy đủ trên màn hình.',
      });
      return;
    }
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (!next) {
      stopVoiceGuidance();
    } else {
      const step = progress?.activeStep ?? route?.steps[0];
      if (step) speakVietnamese(step.instruction);
    }
  };

  if (!targetBranch) {
    return (
      <Screen scroll>
        <EmptyState
          icon="map-outline"
          title="Không tìm thấy chi nhánh"
          description="Vui lòng chọn lại chi nhánh từ danh sách phòng khám."
          action={<Button title="Quay lại" onPress={() => router.back()} />}
        />
      </Screen>
    );
  }

  const activeStep = progress?.activeStep ?? route?.steps[0] ?? null;
  const nextStep = progress?.nextStep ?? route?.steps[1] ?? null;
  const remainingKm = progress?.remainingDistanceKm ?? route?.distanceKm ?? null;
  const remainingEta = progress?.remainingEtaMinutes ?? route?.etaMinutes ?? null;
  const arrivalClock = progress?.estimatedArrivalIso
    ? formatClockTime(progress.estimatedArrivalIso)
    : route
      ? formatClockTime(new Date(Date.parse(route.fetchedAtIso) + route.durationSeconds * 1000).toISOString())
      : null;
  const gpsBadge = gpsStatusMeta(originMode, gpsError, gpsQuality);

  return (
    <Screen scroll>
      {/* Top Turn-by-Turn Instruction Banner */}
      {activeStep ? (
        <Card accent={theme.primary} style={styles.turnBanner}>
          <View style={styles.turnHeader}>
            <View style={[styles.maneuverCircle, { backgroundColor: theme.primary }]}>
              <Icon name={maneuverIcon(activeStep)} size={24} rawColor="#FFFFFF" />
            </View>
            <View style={styles.flex}>
              <ThemedText type="subtitle">{activeStep.instruction}</ThemedText>
              <ThemedText type="small" themeColor="primary">
                {progress
                  ? `Còn ${formatDistanceVi(progress.distanceToNextStepMeters)} đến bước tiếp theo`
                  : `Đoạn này: ${formatDistanceVi(activeStep.distanceMeters)}`}
              </ThemedText>
              {nextStep ? (
                <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                  Tiếp theo: {nextStep.instruction}
                </ThemedText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={voiceEnabled ? 'Tắt đọc hướng dẫn' : 'Bật đọc hướng dẫn tiếng Việt'}
              onPress={toggleVoice}
              style={[
                styles.voiceBtn,
                {
                  backgroundColor: voiceEnabled ? theme.primary : theme.backgroundElement,
                  borderColor: voiceEnabled ? theme.primary : theme.border,
                },
              ]}>
              <Icon
                name={voiceEnabled ? 'volume-high' : 'volume-mute-outline'}
                size={20}
                rawColor={voiceEnabled ? '#FFFFFF' : theme.textSecondary}
              />
            </Pressable>
          </View>
        </Card>
      ) : null}

      {/* Rerouting or Connectivity Notices */}
      {locationUpdatedNotice ? (
        <Notice tone="info">
          Vị trí phòng khám vừa được Quản trị viên cập nhật sang địa điểm mới (v{targetBranch.location_version}). Bản đồ và tuyến đường đã tự động đồng bộ.
        </Notice>
      ) : null}
      {rerouting ? (
        <Notice tone="info">Đang phát hiện lệch tuyến — hệ thống đang tự động tìm tuyến đường mới…</Notice>
      ) : null}
      {!isOnline ? (
        <Notice tone="warning">
          Đang mất kết nối Internet. Bản đồ nền và tìm đường lại cần Internet (chưa có dữ liệu bản đồ offline được tải trước).
        </Notice>
      ) : null}
      {routeError ? <Notice tone="danger">{routeError}</Notice> : null}
      {!destinationCoords ? (
        <Notice tone="warning">Chi nhánh này chưa được cập nhật tọa độ bản đồ. Vui lòng liên hệ phòng khám.</Notice>
      ) : null}

      {/* Arrival Banner — NEVER auto-checks in based on GPS */}
      {progress?.arrived ? (
        <Card accent={theme.success} style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={styles.flex}>
              <ThemedText type="heading" themeColor="success">
                Bạn đã đến gần phòng khám!
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {targetBranch.name} · {targetBranch.address}
              </ThemedText>
              <ThemedText type="caption" themeColor="textTertiary">
                Vui lòng xuất trình mã QR tại quầy lễ tân để xác thực check-in (hệ thống không tự check-in bằng GPS).
              </ThemedText>
            </View>
          </View>
          <View style={styles.wrap}>
            <Button
              title="Mở lịch khám của tôi"
              icon="calendar-outline"
              size="sm"
              onPress={() => router.push('/client/appointments')}
            />
            {linkedAppointment ? (
              <Button
                title={showQrOnArrival ? 'Ẩn mã QR Check-in' : 'Hiển thị mã QR Check-in'}
                icon="qr-code-outline"
                size="sm"
                variant="secondary"
                onPress={() => setShowQrOnArrival((v) => !v)}
              />
            ) : null}
          </View>
          {showQrOnArrival && linkedAppointment ? (
            <QrCheckinCard
              appointment={linkedAppointment.appointment}
              slot={linkedAppointment.slot}
              isOffline={!isOnline}
            />
          ) : null}
        </Card>
      ) : null}

      {/* Interactive In-App Map */}
      <InAppRouteMap
        branches={[targetBranch]}
        selectedBranchId={targetBranch.id}
        userCoords={userCoords}
        userAccuracyMeters={lastFix?.accuracyMeters ?? null}
        routeGeometry={route?.geometry ?? []}
        nextManeuverCoords={nextStep?.location ?? null}
        followUser={followUser}
        onFollowUserChange={setFollowUser}
        isOnline={isOnline}
        height={340}
      />

      {/* Live Navigation Metrics & Controls */}
      <Card style={styles.gap}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">{targetBranch.name}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {targetBranch.address}
            </ThemedText>
          </View>
          <View
            style={[
              styles.gpsPill,
              {
                backgroundColor:
                  gpsBadge.tone === 'success'
                    ? theme.successSoft
                    : gpsBadge.tone === 'danger'
                      ? theme.dangerSoft
                      : gpsBadge.tone === 'warning'
                        ? theme.warningSoft
                        : theme.primarySoft,
              },
            ]}>
            <ThemedText
              type="caption"
              style={{
                fontWeight: '700',
                color:
                  gpsBadge.tone === 'success'
                    ? theme.success
                    : gpsBadge.tone === 'danger'
                      ? theme.danger
                      : gpsBadge.tone === 'warning'
                        ? theme.warning
                        : theme.primary,
              }}>
              {gpsBadge.label}
            </ThemedText>
          </View>
        </View>

        {routeMut.busy ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={theme.primary} />
            <ThemedText type="small" themeColor="textSecondary">
              Đang tính toán tuyến đường thực tế từ OSRM…
            </ThemedText>
          </View>
        ) : remainingKm !== null && remainingEta !== null ? (
          <View style={[styles.metricsGrid, { backgroundColor: theme.backgroundElement }]}>
            <View style={styles.metricCell}>
              <ThemedText type="caption" themeColor="textSecondary">
                Còn lại
              </ThemedText>
              <ThemedText type="subtitle" themeColor="primary">
                {remainingKm} km
              </ThemedText>
            </View>
            <View style={styles.metricCell}>
              <ThemedText type="caption" themeColor="textSecondary">
                Thời gian (ETA)
              </ThemedText>
              <ThemedText type="subtitle" themeColor="primary">
                ~{remainingEta} phút
              </ThemedText>
            </View>
            <View style={styles.metricCell}>
              <ThemedText type="caption" themeColor="textSecondary">
                Dự kiến đến
              </ThemedText>
              <ThemedText type="subtitle">{arrivalClock ?? '--:--'}</ThemedText>
            </View>
          </View>
        ) : null}

        {route ? (
          <ThemedText type="caption" themeColor="textTertiary">
            Nguồn tuyến đường: OpenStreetMap / OSRM (ước tính theo tốc độ đường bộ tiêu chuẩn, không bao gồm tình trạng kẹt xe trực tiếp).
          </ThemedText>
        ) : null}

        <View style={styles.wrap}>
          {!isNavigating ? (
            <Button
              title="Bắt đầu dẫn đường GPS"
              icon="navigate"
              loading={routeMut.busy}
              disabled={!destinationCoords}
              onPress={handleStartLiveNavigation}
            />
          ) : (
            <Button
              title="Kết thúc dẫn đường"
              icon="stop-circle-outline"
              variant="danger"
              onPress={stopNavigation}
            />
          )}
          <Button
            title="Thoát dẫn đường"
            icon="exit-outline"
            size="sm"
            variant="secondary"
            onPress={handleExitNavigation}
          />
          {userCoords && destinationCoords ? (
            <Button
              title="Tìm lại tuyến"
              icon="refresh-outline"
              size="sm"
              variant="secondary"
              disabled={routeMut.busy || !isOnline}
              onPress={() => void requestRoute(userCoords, true)}
            />
          ) : null}
          {linkedAppointment ? (
            <Button
              title="Mã QR Check-in"
              icon="qr-code-outline"
              size="sm"
              variant="secondary"
              onPress={() => setShowQrOnArrival((v) => !v)}
            />
          ) : null}
        </View>

        {showQrOnArrival && !progress?.arrived && linkedAppointment ? (
          <QrCheckinCard
            appointment={linkedAppointment.appointment}
            slot={linkedAppointment.slot}
            isOffline={!isOnline}
          />
        ) : null}
      </Card>

      {/* Step-by-Step Turn List from Real Routing Provider */}
      {route && route.steps.length > 0 ? (
        <Card style={styles.gap}>
          <View style={styles.rowBetween}>
            <ThemedText type="heading">Hướng dẫn từng bước ({route.steps.length} bước)</ThemedText>
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAllSteps((v) => !v)}
              style={styles.linkBtn}>
              <ThemedText type="smallBold" themeColor="primary">
                {showAllSteps ? 'Thu gọn' : 'Xem tất cả'}
              </ThemedText>
            </Pressable>
          </View>
          {(showAllSteps ? route.steps : route.steps.slice(0, 4)).map((step) => {
            const isCurrent = activeStep?.index === step.index;
            return (
              <View
                key={step.index}
                style={[
                  styles.stepRow,
                  {
                    backgroundColor: isCurrent ? theme.primarySoft : theme.backgroundElement,
                    borderColor: isCurrent ? theme.primary : 'transparent',
                  },
                ]}>
                <Icon
                  name={maneuverIcon(step)}
                  size={18}
                  color={isCurrent ? 'primary' : 'textSecondary'}
                />
                <View style={styles.flex}>
                  <ThemedText type={isCurrent ? 'smallBold' : 'small'}>{step.instruction}</ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {formatDistanceVi(step.distanceMeters)}
                  </ThemedText>
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}

      {/* Manual Origin Fallback (when GPS is denied / unavailable / user wants to preview) */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Chọn điểm xuất phát thủ công (khi không có GPS)</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Tìm địa chỉ thực tế hoặc nhập tọa độ xuất phát nếu bạn từ chối GPS hoặc thiết bị không hỗ trợ định vị.
        </ThemedText>
        <View style={styles.manualRow}>
          <View style={styles.flex}>
            <TextField
              label="Tìm địa chỉ xuất phát"
              value={originQuery}
              onChangeText={setOriginQuery}
              placeholder="Nhập địa chỉ, tên đường, quận/huyện…"
              onSubmitEditing={handleSearchOriginAddress}
            />
          </View>
          <Button
            title="Tìm"
            size="sm"
            variant="secondary"
            loading={originSearchMut.busy}
            onPress={handleSearchOriginAddress}
          />
        </View>
        {originResults.map((place, idx) => (
          <Pressable
            key={`${place.latitude}-${place.longitude}-${idx}`}
            accessibilityRole="button"
            onPress={() => {
              setOriginResults([]);
              void handleSelectManualOrigin({ latitude: place.latitude, longitude: place.longitude });
            }}
            style={[styles.stepRow, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Icon name="location-outline" size={18} color="primary" />
            <ThemedText type="caption" style={styles.flex}>
              {place.displayName}
            </ThemedText>
          </Pressable>
        ))}
        <View style={styles.manualRow}>
          <View style={styles.flex}>
            <TextField
              label="Vĩ độ (Lat)"
              value={manualLat}
              onChangeText={setManualLat}
              placeholder="16.0544"
              keyboardType="numeric"
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Kinh độ (Lng)"
              value={manualLng}
              onChangeText={setManualLng}
              placeholder="108.2022"
              keyboardType="numeric"
            />
          </View>
          <Button title="Dẫn đường" size="sm" variant="secondary" onPress={handleApplyManualInput} />
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  turnBanner: { gap: Spacing.two },
  turnHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  maneuverCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsPill: {
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  metricsGrid: {
    flexDirection: 'row',
    borderRadius: Radius.md,
    padding: Spacing.two + 2,
    gap: Spacing.two,
  },
  metricCell: { flex: 1, alignItems: 'center', gap: 2 },
  linkBtn: { paddingVertical: Spacing.sm, paddingHorizontal: Spacing.sm, minHeight: 44, justifyContent: 'center' },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  manualRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two },
});
