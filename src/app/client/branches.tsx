import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, View } from 'react-native';

import {
  extractBranchAreas,
  filterAndSortBranches,
  formatDistanceWithUnit,
  isValidCoordinates,
  type Coordinates,
  type GeocodedPlace,
  type RouteEstimate,
} from '@/core/domain/geo-rules';
import {
  mapFailureToLocationState,
  mapSuccessToLocationState,
  type LocationState,
} from '@/core/domain/location-rules';
import type { Branch } from '@/core/domain/types';
import {
  useAddressSearch,
  useBranches,
  useGpsSettings,
  useRouteEstimate,
  useScheduleTravelReminder,
} from '@/features/branches/hooks/use-branches';
import { useDoctors, usePatientAppointments, useSpecialties } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { useOffline } from '@/shared/offline/offline-context';
import {
  checkLocationPermission,
  getPlatformEnvironment,
  requestCurrentLocation,
  subscribeLocationLifecycle,
} from '@/shared/platform/location';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { LocationPermissionCard } from '@/shared/ui/location-permission-card';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

export default function ClientBranchesScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCity, setSelectedCity] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null);
  const [specialtyId, setSpecialtyId] = useState('');
  const [doctorId, setDoctorId] = useState('');

  const { data: liveBranches } = useBranches({
    specialtyId: specialtyId || undefined,
    doctorId: doctorId || undefined,
  });
  const { data: gpsSettings } = useGpsSettings();
  const distanceUnit = gpsSettings?.distance_unit ?? 'km';
  const defaultSearchRadiusKm = gpsSettings?.search_radius_km ?? 25;
  const distanceFilters = useMemo(
    () => [
      { label: 'Mọi khoảng cách', maxKm: null },
      { label: `≤ 5 km`, maxKm: 5 },
      { label: `≤ 10 km`, maxKm: 10 },
      { label: `≤ ${defaultSearchRadiusKm} km (mặc định)`, maxKm: defaultSearchRadiusKm },
    ],
    [defaultSearchRadiusKm],
  );
  const { data: specialties } = useSpecialties();
  const { data: doctors } = useDoctors();
  const { data: appointments } = usePatientAppointments(user?.id);

  const routeMut = useRouteEstimate();
  const travelReminderMut = useScheduleTravelReminder();
  const originSearchMut = useAddressSearch();

  const platformEnv = useMemo(() => getPlatformEnvironment(), []);
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [originSource, setOriginSource] = useState<'idle' | 'gps' | 'manual'>('idle');
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStale, setGpsStale] = useState(false);
  const [locationState, setLocationState] = useState<LocationState>('not_requested');
  const [showPrePrompt, setShowPrePrompt] = useState(false);
  const [pickOriginMode, setPickOriginMode] = useState(false);
  const [originQuery, setOriginQuery] = useState('');
  const [originResults, setOriginResults] = useState<GeocodedPlace[]>([]);
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [showManualOrigin, setShowManualOrigin] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [estimates, setEstimates] = useState<Record<string, RouteEstimate>>({});

  useEffect(() => {
    let active = true;
    void checkLocationPermission().then((perm) => {
      if (!active) return;
      if (perm === 'blocked') setLocationState('blocked');
      else if (perm === 'unsupported' || perm === 'insecure_context') setLocationState('unsupported');
    });
    const unsub = subscribeLocationLifecycle((perm) => {
      if (!active) return;
      if (perm === 'blocked') setLocationState('blocked');
      else if (perm === 'granted') {
        setLocationState((prev) => (prev === 'blocked' || prev === 'denied' ? 'granted_precise' : prev));
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const baseBranches: Branch[] = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.branches : (liveBranches ?? [])),
    [isOnline, patientBundle, liveBranches],
  );

  const areas = useMemo(() => extractBranchAreas(baseBranches), [baseBranches]);
  const availableDistricts = selectedCity ? (areas.districtsByCity[selectedCity] ?? []) : [];

  const filteredItems = useMemo(
    () =>
      filterAndSortBranches(baseBranches, {
        query: searchQuery,
        city: selectedCity,
        district: selectedDistrict,
        userCoords,
        maxDistanceKm: userCoords ? maxDistanceKm : null,
      }),
    [baseBranches, searchQuery, selectedCity, selectedDistrict, userCoords, maxDistanceKm],
  );

  const visibleBranches = useMemo(() => filteredItems.map((i) => i.branch), [filteredItems]);

  const upcoming = useMemo(
    () => nextAppointment(!isOnline && patientBundle ? patientBundle.upcomingAppointments : (appointments ?? [])),
    [isOnline, patientBundle, appointments],
  );

  const selectedItem =
    filteredItems.find((x) => x.branch.id === selectedBranchId) ?? filteredItems[0] ?? null;
  const selectedBranch = selectedItem?.branch ?? null;

  // Re-fetch route estimate whenever origin or selected branch coordinates/version change
  useEffect(() => {
    if (!userCoords || !selectedBranch || !isValidCoordinates(selectedBranch.latitude, selectedBranch.longitude)) return;
    let active = true;
    routeMut
      .run(userCoords, { latitude: selectedBranch.latitude!, longitude: selectedBranch.longitude! })
      .then((res) => {
        if (active && res.ok) {
          setEstimates((prev) => ({ ...prev, [selectedBranch.id]: res.value }));
        }
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userCoords, selectedBranch?.id, selectedBranch?.location_version]);

  const hasValidBranches = useMemo(
    () => visibleBranches.some((b) => isValidCoordinates(b.latitude, b.longitude)),
    [visibleBranches],
  );

  async function executeRequestGps() {
    setShowPrePrompt(false);
    setPickOriginMode(false);
    setLocationState('locating');
    const res = await requestCurrentLocation();
    if (res.status === 'granted') {
      setUserCoords(res.coords);
      setOriginSource('gps');
      setGpsAccuracy(res.fix.accuracyMeters);
      setGpsStale(res.isStale);
      setLocationState(mapSuccessToLocationState(res.fix, res.precision));
      setShowManualOrigin(false);
      toast({
        tone: res.precision === 'approximate' ? 'info' : 'success',
        title: res.precision === 'approximate' ? 'Đã lấy vị trí gần đúng' : 'Đã xác định vị trí GPS hiện tại',
      });
    } else if (res.status === 'denied') {
      setLocationState(mapFailureToLocationState(res.reason));
      setShowManualOrigin(true);
    } else {
      setLocationState(mapFailureToLocationState(res.reason));
      setShowManualOrigin(true);
    }
  }

  async function handleRequestGps() {
    const perm = await checkLocationPermission();
    if (perm === 'prompt' && locationState === 'not_requested' && !showPrePrompt) {
      setShowPrePrompt(true);
      return;
    }
    if (perm === 'blocked') {
      setLocationState('blocked');
      setShowManualOrigin(true);
      return;
    }
    if (perm === 'unsupported' || perm === 'insecure_context') {
      setLocationState('unsupported');
      setShowManualOrigin(true);
      return;
    }
    await executeRequestGps();
  }

  async function handleSearchOriginAddress() {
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
  }

  function applyManualCoords() {
    const lat = Number(manualLat.trim());
    const lng = Number(manualLng.trim());
    if (!isValidCoordinates(lat, lng)) {
      toast({ tone: 'error', title: 'Tọa độ không hợp lệ', description: 'Nhập vĩ độ (-90..90) và kinh độ (-180..180).' });
      return;
    }
    setUserCoords({ latitude: lat, longitude: lng });
    toast({ tone: 'success', title: 'Đã cập nhật vị trí xuất phát' });
  }

  async function handleScheduleTravelReminder(etaMinutes: number) {
    if (!user || !upcoming) return;
    const res = await travelReminderMut.run(user.id, upcoming.appointment.id, etaMinutes);
    if (res.ok && res.value) {
      toast({ tone: 'success', title: 'Đã đặt nhắc giờ di chuyển', description: res.value.body });
    } else if (res.ok) {
      toast({ tone: 'info', title: 'Nhắc giờ di chuyển đã được tạo trước đó' });
    } else {
      toast({ tone: 'error', title: 'Không thể đặt nhắc giờ di chuyển' });
    }
  }

  const activeEstimate = selectedBranch ? estimates[selectedBranch.id] : undefined;

  return (
    <Screen scroll>
      <PageHeader
        eyebrow="Tìm phòng khám thực tế"
        title="Hệ thống phòng khám & Chi nhánh"
        subtitle="Tìm theo tên phòng khám, địa chỉ, tỉnh/thành phố, quận/huyện và dẫn đường GPS trực tiếp trong ứng dụng."
      />

      {/* Search & Area / Distance Filters */}
      <Card style={styles.gap}>
        <TextField
          label="Tìm kiếm phòng khám"
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Nhập tên phòng khám, đường, quận/huyện, tỉnh/thành phố…"
          returnKeyType="search"
        />

        {areas.cities.length > 0 ? (
          <View style={styles.filterGroup}>
            <ThemedText type="caption" themeColor="textSecondary">
              Lọc theo tỉnh / thành phố
            </ThemedText>
            <View style={styles.wrap}>
              <FilterChip
                label="Tất cả khu vực"
                selected={!selectedCity}
                onPress={() => {
                  setSelectedCity('');
                  setSelectedDistrict('');
                }}
              />
              {areas.cities.map((c) => (
                <FilterChip
                  key={c}
                  label={c}
                  selected={selectedCity === c}
                  onPress={() => {
                    setSelectedCity(c);
                    setSelectedDistrict('');
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}

        {availableDistricts.length > 0 ? (
          <View style={styles.filterGroup}>
            <ThemedText type="caption" themeColor="textSecondary">
              Lọc theo quận / huyện ({selectedCity})
            </ThemedText>
            <View style={styles.wrap}>
              <FilterChip label="Tất cả quận/huyện" selected={!selectedDistrict} onPress={() => setSelectedDistrict('')} />
              {availableDistricts.map((d) => (
                <FilterChip
                  key={d}
                  label={d}
                  selected={selectedDistrict === d}
                  onPress={() => setSelectedDistrict(d)}
                />
              ))}
            </View>
          </View>
        ) : null}

        {/* Patient GPS & Distance Filter */}
        <View style={styles.filterGroup}>
          <ThemedText type="caption" themeColor="textSecondary">
            Vị trí của bạn & lọc khoảng cách
          </ThemedText>
          <View style={styles.wrap}>
            <Button
              title={locationState === 'locating' ? 'Đang định vị…' : 'Xác định vị trí của tôi'}
              icon="locate-outline"
              size="sm"
              loading={locationState === 'locating'}
              onPress={handleRequestGps}
            />
            <Button
              title={pickOriginMode ? 'Hủy chọn trên bản đồ' : 'Chọn trên bản đồ'}
              icon="pin-outline"
              size="sm"
              variant={pickOriginMode ? 'primary' : 'secondary'}
              onPress={() => setPickOriginMode((v) => !v)}
            />
            <Button
              title={showManualOrigin ? 'Ẩn nhập thủ công' : 'Nhập địa chỉ / tọa độ'}
              icon="search-outline"
              size="sm"
              variant="secondary"
              onPress={() => setShowManualOrigin((v) => !v)}
            />
          </View>
          {userCoords ? (
            <ThemedText type="caption" themeColor="primary">
              Đang dùng vị trí của bạn ({originSource === 'gps' ? 'GPS' : 'Thủ công'}): {userCoords.latitude.toFixed(5)},{' '}
              {userCoords.longitude.toFixed(5)}
              {gpsAccuracy !== null ? ` (±${gpsAccuracy} m)` : ''}
            </ThemedText>
          ) : null}
          {userCoords ? (
            <View style={styles.wrap}>
              {distanceFilters.map((df) => (
                <FilterChip
                  key={df.label}
                  label={df.label}
                  selected={maxDistanceKm === df.maxKm}
                  onPress={() => setMaxDistanceKm(df.maxKm)}
                />
              ))}
            </View>
          ) : null}
        </View>

        {showPrePrompt ||
        locationState === 'locating' ||
        locationState === 'denied' ||
        locationState === 'blocked' ||
        locationState === 'gps_unavailable' ||
        locationState === 'unsupported' ||
        locationState === 'timeout' ||
        locationState === 'granted_approximate' ||
        locationState === 'low_accuracy' ? (
          <LocationPermissionCard
            state={showPrePrompt ? 'not_requested' : locationState}
            platformEnv={platformEnv}
            accuracyMeters={gpsAccuracy}
            isStale={gpsStale}
            showPrePrompt={showPrePrompt}
            onRequestLocation={() => void executeRequestGps()}
            onChooseManual={() => {
              setShowPrePrompt(false);
              setShowManualOrigin(true);
              setPickOriginMode(true);
            }}
            onDismissPrePrompt={() => setShowPrePrompt(false)}
          />
        ) : null}

        {showManualOrigin ? (
          <View style={styles.gap}>
            <View style={styles.manualRow}>
              <View style={styles.flex}>
                <TextField
                  label="Tìm địa chỉ xuất phát"
                  value={originQuery}
                  onChangeText={setOriginQuery}
                  placeholder="VD: Cầu Rồng, Đà Nẵng hoặc Chợ Bến Thành"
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
                  setUserCoords({ latitude: place.latitude, longitude: place.longitude });
                  setOriginResults([]);
                  setShowManualOrigin(false);
                  toast({ tone: 'success', title: 'Đã chọn vị trí xuất phát', description: place.displayName });
                }}
                style={[styles.resultRow, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
                <Icon name="location-outline" size={16} color="primary" />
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
              <Button title="Áp dụng" size="sm" variant="secondary" onPress={applyManualCoords} />
            </View>
          </View>
        ) : null}
      </Card>

      {/* Specialty & Doctor Filter */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Lọc theo chuyên khoa / bác sĩ</ThemedText>
        <View style={styles.wrap}>
          <FilterChip label="Tất cả chuyên khoa" selected={!specialtyId} onPress={() => setSpecialtyId('')} />
          {(specialties ?? []).map((s) => (
            <FilterChip
              key={s.id}
              label={s.name}
              selected={specialtyId === s.id}
              onPress={() => {
                setSpecialtyId(s.id);
                setDoctorId('');
              }}
            />
          ))}
        </View>
        {doctors && doctors.length > 0 ? (
          <SelectField
            label="Lọc theo bác sĩ"
            value={doctorId}
            options={[
              { value: '', label: 'Tất cả bác sĩ' },
              ...doctors.map((d) => ({
                value: d.doctor.id,
                label: d.profile.full_name,
                subtitle: d.specialty?.name,
              })),
            ]}
            onChange={(v) => {
              setDoctorId(v);
              if (v) setSpecialtyId('');
            }}
          />
        ) : null}
      </Card>

      {/* Interactive Map Showing Clinics + Patient Location */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Bản đồ phòng khám & vị trí của bạn</ThemedText>
        {!hasValidBranches ? (
          <EmptyState
            icon="map-outline"
            title="Không có phòng khám phù hợp"
            description="Thử xóa từ khóa tìm kiếm hoặc mở rộng bộ lọc khu vực/khoảng cách."
          />
        ) : (
          <InAppRouteMap
            branches={visibleBranches}
            selectedBranchId={selectedBranch?.id ?? null}
            onSelectBranch={(id) => setSelectedBranchId(id)}
            userCoords={userCoords}
            userAccuracyMeters={gpsAccuracy}
            pickOriginMode={pickOriginMode}
            onPickOrigin={(coords) => {
              setUserCoords(coords);
              setOriginSource('manual');
              setGpsAccuracy(null);
              setPickOriginMode(false);
              toast({
                tone: 'success',
                title: 'Đã chọn vị trí xuất phát trên bản đồ',
                description: `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`,
              });
            }}
            isOnline={isOnline}
            height={300}
          />
        )}
      </Card>

      {/* Selected Clinic Detail Card */}
      {selectedBranch ? (
        <Card accent={theme.primary} style={styles.gap}>
          <View style={styles.rowBetween}>
            <ThemedText type="heading" style={styles.flex}>
              {selectedBranch.name}
            </ThemedText>
            {selectedItem?.distanceKm !== null && selectedItem?.distanceKm !== undefined ? (
              <ThemedText type="smallBold" themeColor="primary">
                Cách {formatDistanceWithUnit(selectedItem.distanceKm, distanceUnit)}
              </ThemedText>
            ) : null}
          </View>
          <ThemedText themeColor="textSecondary">{selectedBranch.address}</ThemedText>
          <ThemedText type="caption" themeColor="textTertiary">
            {[selectedBranch.district, selectedBranch.city].filter(Boolean).join(', ')}
            {selectedBranch.latitude !== null && selectedBranch.longitude !== null
              ? ` · Tọa độ: ${selectedBranch.latitude.toFixed(5)}, ${selectedBranch.longitude.toFixed(5)} (v${selectedBranch.location_version})`
              : ''}
          </ThemedText>
          <ThemedText type="small">Giờ hoạt động: {selectedBranch.operating_hours}</ThemedText>
          <ThemedText type="small">
            Điện thoại: {selectedBranch.phone || 'Chưa cập nhật'} · Khẩn cấp: {selectedBranch.emergency_phone || '1900 6868'}
          </ThemedText>
          {selectedBranch.contact_email ? (
            <ThemedText type="small">Email: {selectedBranch.contact_email}</ThemedText>
          ) : null}

          {activeEstimate ? (
            <View style={[styles.etaBox, { backgroundColor: theme.primarySoft }]}>
              <ThemedText type="smallBold" themeColor="primary">
                Quãng đường: ~{formatDistanceWithUnit(activeEstimate.distanceKm, distanceUnit)} · Dự kiến: ~{activeEstimate.etaMinutes} phút
              </ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {activeEstimate.source === 'provider'
                  ? 'Ước tính từ máy chủ định tuyến đường bộ.'
                  : 'Ước tính sơ bộ theo khoảng cách đường chim bay (chọn Dẫn đường trong ứng dụng để tính tuyến đường bộ thực tế).'}
              </ThemedText>
            </View>
          ) : null}

          {isValidCoordinates(selectedBranch.latitude, selectedBranch.longitude) ? (
            <View style={styles.wrap}>
              <Button
                title="Dẫn đường GPS trong ứng dụng"
                icon="navigate"
                onPress={() =>
                  router.push({
                    pathname: '/client/navigate',
                    params: {
                      branchId: selectedBranch.id,
                      ...(upcoming ? { appointmentId: upcoming.appointment.id } : {}),
                      ...(userCoords
                        ? {
                            originLat: String(userCoords.latitude),
                            originLng: String(userCoords.longitude),
                            originMode: originSource === 'gps' ? 'gps' : 'manual',
                          }
                        : {}),
                    },
                  })
                }
              />
              {selectedBranch.phone ? (
                <Button
                  title="Gọi chi nhánh"
                  icon="call-outline"
                  size="sm"
                  variant="secondary"
                  onPress={() => void Linking.openURL(`tel:${selectedBranch.phone.replace(/\s/g, '')}`)}
                />
              ) : null}
              {upcoming && activeEstimate ? (
                <Button
                  title="Nhắc giờ di chuyển"
                  icon="alarm-outline"
                  size="sm"
                  variant="secondary"
                  loading={travelReminderMut.busy}
                  onPress={() => handleScheduleTravelReminder(activeEstimate.etaMinutes)}
                />
              ) : null}
            </View>
          ) : (
            <Notice tone="warning">Chi nhánh này chưa cập nhật tọa độ bản đồ.</Notice>
          )}
        </Card>
      ) : null}

      {/* Matching Clinics List (FlatList per R8) */}
      <Card style={styles.gap}>
        <ThemedText type="heading">
          Danh sách phòng khám ({filteredItems.length}) {userCoords ? '· Gần nhất trước' : ''}
        </ThemedText>
        <FlatList
          data={filteredItems}
          scrollEnabled={false}
          keyExtractor={(item) => item.branch.id}
          ItemSeparatorComponent={() => <View style={styles.listSep} />}
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              title="Không tìm thấy phòng khám phù hợp"
              description="Hãy thử tìm bằng từ khóa khác hoặc đặt lại bộ lọc."
            />
          }
          renderItem={({ item: { branch, distanceKm } }) => {
            const isSelected = branch.id === selectedBranch?.id;
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedBranchId(branch.id)}
                style={[
                  styles.branchRow,
                  {
                    borderColor: isSelected ? theme.primary : theme.border,
                    backgroundColor: isSelected ? theme.primarySoft : theme.surface,
                  },
                ]}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">{branch.name}</ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {branch.address}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    {[branch.district, branch.city].filter(Boolean).join(', ')} · {branch.operating_hours}
                  </ThemedText>
                </View>
                {distanceKm !== null ? (
                  <ThemedText type="smallBold" themeColor="primary">
                    {formatDistanceWithUnit(distanceKm, distanceUnit)}
                  </ThemedText>
                ) : null}
              </Pressable>
            );
          }}
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  filterGroup: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  manualRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two },
  flex: { flex: 1 },
  listSep: { height: Spacing.two },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 1,
    minHeight: 44,
  },
  etaBox: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    gap: 2,
  },
  branchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    minHeight: 56,
  },
});
