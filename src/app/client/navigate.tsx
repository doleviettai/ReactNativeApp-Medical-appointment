import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { isValidCoordinates, type Coordinates, type GeocodedPlace } from '@/core/domain/geo-rules';
import {
  mapFailureToLocationState,
  mapSuccessToLocationState,
  type LocationState,
} from '@/core/domain/location-rules';
import {
  createInitialNavState,
  evaluateGpsQuality,
  evaluateNavigationProgress,
  formatDistanceVi,
  type GpsFix,
  type NavigationProgressUpdate,
  type NavigationRoute,
  type NavigationStep,
  type NavigationTrackerState,
} from '@/core/domain/navigation-rules';
import type { AppointmentView, Branch } from '@/core/domain/types';
import { useAddressSearch, useBranches, useGpsSettings, useNavigationRoute } from '@/features/branches/hooks/use-branches';
import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { LOCATION_STATE_COPY } from '@/shared/i18n/location-vi';
import { useOffline } from '@/shared/offline/offline-context';
import {
  checkLocationPermission,
  getPlatformEnvironment,
  requestCurrentLocation,
  subscribeLocationLifecycle,
  watchLocation,
} from '@/shared/platform/location';
import {
  hasVietnameseVoice,
  isVoiceGuidanceSupported,
  speakVietnamese,
  stopVoiceGuidance,
} from '@/shared/platform/voice-guidance';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { LocationPermissionCard } from '@/shared/ui/location-permission-card';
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

function gpsBadgeFromState(
  mode: 'idle' | 'gps' | 'manual',
  locState: LocationState,
): { label: string; tone: 'success' | 'warning' | 'danger' | 'info' } {
  if (mode === 'manual') return { label: 'Xuất phát thủ công', tone: 'info' };
  const copy = LOCATION_STATE_COPY[locState];
  return { label: copy.badge, tone: copy.tone };
}

export default function InAppNavigationScreen() {
  const { branchId, appointmentId, originLat, originLng, originMode: initialOriginMode } = useLocalSearchParams<{
    branchId?: string;
    appointmentId?: string;
    originLat?: string;
    originLng?: string;
    originMode?: string;
  }>();
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();

  const { data: liveBranches } = useBranches();
  const { data: liveAppointments } = usePatientAppointments(user?.id);
  const { data: gpsSettings } = useGpsSettings();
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

  const [overrideBranchId, setOverrideBranchId] = useState<string | null>(null);

  const targetBranch: Branch | null = useMemo(() => {
    const requestedId =
      overrideBranchId ||
      branchId ||
      linkedAppointment?.appointment.branch_id ||
      linkedAppointment?.doctor.doctor.branch_id;
    if (requestedId) {
      const found = branches.find((b) => b.id === requestedId);
      if (found) return found;
    }
    return branches[0] ?? null;
  }, [branches, overrideBranchId, branchId, linkedAppointment]);

  // Initial origin passed from branches screen (if valid)
  const initialOrigin = useMemo<Coordinates | null>(() => {
    const lat = Number(originLat);
    const lng = Number(originLng);
    return originLat && originLng && isValidCoordinates(lat, lng) ? { latitude: lat, longitude: lng } : null;
  }, [originLat, originLng]);

  const platformEnv = useMemo(() => getPlatformEnvironment(), []);

  // GPS & Navigation state (15 explicit states)
  const [originMode, setOriginMode] = useState<'idle' | 'gps' | 'manual'>(() =>
    initialOrigin ? (initialOriginMode === 'gps' ? 'gps' : 'manual') : 'idle',
  );
  const [userCoords, setUserCoords] = useState<Coordinates | null>(() => initialOrigin);
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);
  const [isFixStaleFlag, setIsFixStaleFlag] = useState(false);
  const [locationState, setLocationState] = useState<LocationState>(() =>
    initialOrigin ? 'located' : 'not_requested',
  );
  const [showPrePrompt, setShowPrePrompt] = useState(false);
  const [pickOriginMode, setPickOriginMode] = useState(false);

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
  const routeAbortRef = useRef<AbortController | null>(null);
  const routeFetchInFlightRef = useRef(false);
  const lastAutoRouteFetchAtRef = useRef(0);
  const lastSpokenStepRef = useRef<number>(-1);
  const reroutingRef = useRef(false);
  const stopWatchRef = useRef<(() => void) | null>(null);
  /** Changes when the user stops, leaves or picks another origin, so a slow GPS start cannot resume. */
  const gpsSessionRef = useRef(0);
  const isNavigatingRef = useRef(isNavigating);

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);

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
        setLocationState('network_error');
        setRouteError('Mất kết nối Internet. Chưa có dữ liệu tuyến đường offline được tải trước.');
        return;
      }
      if (isReroute) {
        if (reroutingRef.current) return;
        reroutingRef.current = true;
        setRerouting(true);
      }

      // Abort any superseded in-flight routing request to save bandwidth & prevent race conditions
      routeAbortRef.current?.abort();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      routeAbortRef.current = controller;

      routeFetchInFlightRef.current = true;
      setRouteError(null);
      const reqId = ++routeRequestIdRef.current;

      const res = await routeMut.run(origin, destinationCoords, {
        isOnline,
        profile: gpsSettings?.routing_profile ?? 'driving',
        signal: controller?.signal,
      });
      if (reqId === routeRequestIdRef.current) {
        routeFetchInFlightRef.current = false;
      }
      if (isReroute) {
        reroutingRef.current = false;
        setRerouting(false);
      }
      // Discard out-of-order or intentionally aborted responses
      if (reqId !== routeRequestIdRef.current) return;

      if (!res.ok) {
        setLocationState('map_service_error');
        setRouteError('Không thể kết nối máy chủ tìm đường.');
        return;
      }

      if (!res.value.ok) {
        if (res.value.errorCode === 'ABORTED') return;
        const msg =
          res.value.errorCode === 'OFFLINE'
            ? 'Không có Internet để tải tuyến đường mới.'
            : res.value.errorCode === 'TIMEOUT'
              ? 'Quá thời gian chờ phản hồi từ máy chủ tìm đường. Vui lòng thử lại.'
              : res.value.errorCode === 'QUOTA_EXCEEDED'
                ? 'Hệ thống tìm đường đang quá tải (vượt hạn mức). Vui lòng thử lại sau ít phút.'
                : res.value.errorCode === 'NO_ROUTE'
                  ? 'Không tìm thấy tuyến đường phù hợp đến chi nhánh này.'
                  : 'Dịch vụ tìm đường OSRM tạm thời không phản hồi. Vui lòng thử lại.';
        setRouteError(msg);
        if (res.value.errorCode === 'OFFLINE') {
          setLocationState('network_error');
        } else {
          setLocationState('map_service_error');
        }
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
    [destinationCoords, gpsSettings?.routing_profile, isOnline, routeMut, toast],
  );

  // Clean up GPS watcher, routing AbortController, and speech synthesis on unmount
  const stopNavigation = useCallback(() => {
    gpsSessionRef.current += 1;
    stopWatchRef.current?.();
    stopWatchRef.current = null;
    routeAbortRef.current?.abort();
    routeAbortRef.current = null;
    stopVoiceGuidance();
    setIsNavigating(false);
    setFollowUser(false);
  }, []);

  useEffect(() => {
    return () => {
      gpsSessionRef.current += 1;
      stopWatchRef.current?.();
      stopWatchRef.current = null;
      routeAbortRef.current?.abort();
      routeAbortRef.current = null;
      stopVoiceGuidance();
    };
  }, []);

  // Passively observe permission & foreground resume (never prompts on mount!)
  useEffect(() => {
    let active = true;
    void checkLocationPermission().then((perm) => {
      if (!active) return;
      if (perm === 'blocked') setLocationState('blocked');
      else if (perm === 'unsupported' || perm === 'insecure_context') setLocationState('unsupported');
    });

    const unsub = subscribeLocationLifecycle((perm) => {
      if (!active) return;
      if (perm === 'blocked' || perm === 'denied') {
        if (isNavigatingRef.current) {
          stopNavigation();
        }
        setLocationState(perm === 'blocked' ? 'blocked' : 'denied');
      } else if (perm === 'granted') {
        setLocationState((prev) => (prev === 'blocked' || prev === 'denied' ? 'granted_precise' : prev));
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [stopNavigation]);

  // Process incoming live GPS fix during active navigation (already noise/jump filtered)
  const handleLiveGpsFix = useCallback(
    (fix: GpsFix, meta?: { precision: 'precise' | 'approximate' | 'unknown'; isLowAccuracy: boolean }) => {
      setLastFix(fix);
      setIsFixStaleFlag(false);
      setUserCoords(fix.coords);
      setLocationState(mapSuccessToLocationState(fix, meta?.precision ?? 'unknown'));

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
      if (update.gpsQuality === 'lost') {
        setLocationState('signal_lost');
      } else if (update.gpsQuality === 'poor') {
        setLocationState('low_accuracy');
      }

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

  // Automatically recalculate route asynchronously if Admin updates clinic coordinates or user switches branch
  useEffect(() => {
    const sig = targetBranch
      ? `${targetBranch.id}:${targetBranch.location_version}:${targetBranch.latitude}:${targetBranch.longitude}`
      : null;
    const prev = prevDestSigRef.current;
    prevDestSigRef.current = sig;
    if (!prev || !sig || prev === sig) return;

    const prevBranchId = prev.split(':')[0];
    const sameBranchCoordsUpdated = prevBranchId === targetBranch?.id;

    let cancelled = false;
    navStateRef.current = createInitialNavState();
    const timer = setTimeout(() => {
      if (cancelled) return;
      if (sameBranchCoordsUpdated) {
        setLocationUpdatedNotice(true);
      }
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
        description: !isOnline ? 'Thiết bị đang ngoại tuyến.' : 'Vui lòng thử lại hoặc chọn trực tiếp trên bản đồ.',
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
      const q = evaluateGpsQuality(lastFix?.accuracyMeters ?? null, lastFix?.timestampMs ?? null);
      if (q === 'lost') {
        setLocationState('signal_lost');
      }
    }, 5_000);
    return () => clearInterval(timer);
  }, [isNavigating, originMode, lastFix]);

  const executeGpsLocationAndStart = async () => {
    if (!destinationCoords) {
      toast({ tone: 'error', title: 'Chi nhánh chưa có tọa độ bản đồ' });
      return;
    }

    setShowPrePrompt(false);
    setPickOriginMode(false);
    setLocationState('locating');
    const session = ++gpsSessionRef.current;

    const res = await requestCurrentLocation();
    if (session !== gpsSessionRef.current) return;
    if (res.status === 'granted') {
      setOriginMode('gps');
      setLastFix(res.fix);
      setIsFixStaleFlag(res.isStale);
      setUserCoords(res.coords);
      setLocationState(mapSuccessToLocationState(res.fix, res.precision));
      setIsNavigating(true);
      setFollowUser(true);

      if (res.precision === 'approximate') {
        toast({
          tone: 'info',
          title: 'Đang dùng vị trí gần đúng',
          description: `Độ chính xác ±${res.fix.accuracyMeters ?? '?'} m. Bạn vẫn có thể tiếp tục hoặc chọn điểm chính xác trên bản đồ.`,
        });
      }

      await requestRoute(res.coords, false);
      if (session !== gpsSessionRef.current) return;

      // Start live GPS watch (stopped immediately when user exits navigation or revokes permission)
      stopWatchRef.current?.();
      stopWatchRef.current = watchLocation(handleLiveGpsFix, (reason) => {
        const nextState = mapFailureToLocationState(reason);
        setLocationState(nextState);
        if (reason === 'denied' || reason === 'blocked') {
          stopNavigation();
          toast({
            tone: 'error',
            title: 'Quyền vị trí đã bị tắt',
            description: 'Hãy bật lại quyền vị trí trong cài đặt hoặc chọn điểm xuất phát thủ công.',
          });
        }
      });
    } else if (res.status === 'denied') {
      setOriginMode('idle');
      setLocationState(mapFailureToLocationState(res.reason));
    } else {
      setOriginMode('idle');
      setLocationState(mapFailureToLocationState(res.reason));
    }
  };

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

    // Smart permission flow: explain before triggering browser/OS prompt if not yet requested
    const perm = await checkLocationPermission();
    if (perm === 'prompt' && locationState === 'not_requested' && !showPrePrompt) {
      setShowPrePrompt(true);
      return;
    }
    if (perm === 'blocked') {
      setLocationState('blocked');
      return;
    }
    if (perm === 'unsupported' || perm === 'insecure_context') {
      setLocationState('unsupported');
      return;
    }

    await executeGpsLocationAndStart();
  };

  const handleSelectManualOrigin = async (coords: Coordinates) => {
    gpsSessionRef.current += 1;
    stopWatchRef.current?.();
    stopWatchRef.current = null;
    setOriginMode('manual');
    setPickOriginMode(false);
    setShowPrePrompt(false);
    setUserCoords(coords);
    setLocationState('located');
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
      void hasVietnameseVoice().then((ready) => {
        if (ready) return;
        setVoiceEnabled(false);
        toast({
          tone: 'info',
          title: 'Máy chưa có giọng đọc tiếng Việt',
          description:
            'Vào Cài đặt điện thoại, tìm "Chuyển văn bản thành giọng nói" và tải giọng tiếng Việt. Hướng dẫn bằng chữ vẫn hiển thị đầy đủ.',
        });
      });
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
  const gpsBadge = gpsBadgeFromState(originMode, locationState);
  const showPermissionCard =
    showPrePrompt ||
    locationState === 'locating' ||
    locationState === 'requesting_permission' ||
    locationState === 'denied' ||
    locationState === 'blocked' ||
    locationState === 'gps_unavailable' ||
    locationState === 'unsupported' ||
    locationState === 'timeout' ||
    locationState === 'signal_lost' ||
    locationState === 'low_accuracy' ||
    locationState === 'granted_approximate';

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
              title="Chỉ đường bên trong bệnh viện"
              icon="compass-outline"
              size="sm"
              onPress={() =>
                router.push({
                  pathname: '/client/indoor-nav',
                  params: {
                    branchId: targetBranch.id,
                    appointmentId: linkedAppointment?.appointment.id,
                  },
                })
              }
            />
            <Button
              title="Mở lịch khám của tôi"
              icon="calendar-outline"
              size="sm"
              variant="secondary"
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

      {/* Smart Permission & GPS Status Guidance Card */}
      {showPermissionCard ? (
        <LocationPermissionCard
          state={showPrePrompt ? 'not_requested' : locationState}
          platformEnv={platformEnv}
          accuracyMeters={lastFix?.accuracyMeters ?? null}
          isStale={isFixStaleFlag}
          showPrePrompt={showPrePrompt}
          onRequestLocation={() => void executeGpsLocationAndStart()}
          onChooseManual={() => {
            setShowPrePrompt(false);
            setPickOriginMode(true);
            toast({
              tone: 'info',
              title: 'Chế độ chọn điểm trên bản đồ',
              description: 'Chạm trực tiếp lên bản đồ hoặc tìm địa chỉ xuất phát bên dưới.',
            });
          }}
          onDismissPrePrompt={() => setShowPrePrompt(false)}
        />
      ) : null}

      {/* Destination Branch Switcher (Section IV #12: Allow changing destination directly) */}
      {branches.length > 1 ? (
        <View style={styles.wrap}>
          {branches.map((b) => (
            <FilterChip
              key={b.id}
              label={b.name.replace('ClinicCare ', '')}
              selected={b.id === targetBranch.id}
              onPress={() => {
                if (b.id !== targetBranch.id) {
                  setOverrideBranchId(b.id);
                  setLocationUpdatedNotice(false);
                }
              }}
            />
          ))}
        </View>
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
        pickOriginMode={pickOriginMode}
        onPickOrigin={(coords) => {
          toast({
            tone: 'success',
            title: 'Đã chọn điểm xuất phát trên bản đồ',
            description: `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`,
          });
          void handleSelectManualOrigin(coords);
        }}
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
              title={locationState === 'locating' ? 'Đang định vị…' : 'Bắt đầu dẫn đường GPS'}
              icon="navigate"
              loading={routeMut.busy || locationState === 'locating'}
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
            title={pickOriginMode ? 'Hủy chọn trên bản đồ' : 'Chọn điểm trên bản đồ'}
            icon="pin-outline"
            size="sm"
            variant={pickOriginMode ? 'primary' : 'secondary'}
            onPress={() => setPickOriginMode((v) => !v)}
          />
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
              loading={rerouting}
              disabled={routeMut.busy || !isOnline}
              onPress={() => void requestRoute(userCoords, true)}
            />
          ) : null}
          {linkedAppointment && !progress?.arrived ? (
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
