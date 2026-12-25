import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import {
  buildMapDeepLinks,
  haversineDistanceKm,
  isValidCoordinates,
  type Coordinates,
  type RouteEstimate,
} from '@/core/domain/geo-rules';
import type { Branch } from '@/core/domain/types';
import { useBranches, useRouteEstimate, useScheduleTravelReminder } from '@/features/branches/hooks/use-branches';
import { useDoctors, usePatientAppointments, useSpecialties } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { useOffline } from '@/shared/offline/offline-context';
import { requestCurrentLocation } from '@/shared/platform/location';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { Screen } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const MANUAL_ORIGINS: { id: string; label: string; coords: Coordinates }[] = [
  { id: 'q1', label: 'Chợ Bến Thành (Q.1)', coords: { latitude: 10.7725, longitude: 106.698 } },
  { id: 'q3', label: 'Hồ Con Rùa (Q.3)', coords: { latitude: 10.7827, longitude: 106.6959 } },
  { id: 'td', label: 'Ngã tư Thủ Đức', coords: { latitude: 10.8489, longitude: 106.7745 } },
];

export default function ClientBranchesScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();

  const [specialtyId, setSpecialtyId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const { data: liveBranches } = useBranches({ specialtyId: specialtyId || undefined, doctorId: doctorId || undefined });
  const { data: specialties } = useSpecialties();
  const { data: doctors } = useDoctors();
  const { data: appointments } = usePatientAppointments(user?.id);

  const routeMut = useRouteEstimate();
  const travelReminderMut = useScheduleTravelReminder();

  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'granted' | 'denied' | 'unavailable'>('idle');
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [estimates, setEstimates] = useState<Record<string, RouteEstimate>>({});

  const branches: Branch[] = useMemo(
    () => (!isOnline && patientBundle ? patientBundle.branches : (liveBranches ?? [])),
    [isOnline, patientBundle, liveBranches],
  );

  const upcoming = useMemo(
    () => nextAppointment(!isOnline && patientBundle ? patientBundle.upcomingAppointments : (appointments ?? [])),
    [isOnline, patientBundle, appointments],
  );

  // Sort branches by distance when userCoords is available
  const sortedBranches = useMemo(() => {
    return [...branches]
      .map((b) => {
        const dist =
          userCoords && isValidCoordinates(b.latitude, b.longitude)
            ? haversineDistanceKm(userCoords, { latitude: b.latitude!, longitude: b.longitude! })
            : null;
        return { branch: b, distanceKm: dist };
      })
      .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
  }, [branches, userCoords]);

  const selectedBranch =
    sortedBranches.find((x) => x.branch.id === selectedBranchId)?.branch ?? sortedBranches[0]?.branch ?? null;

  // Fetch route estimates whenever origin or selected branch changes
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
  }, [userCoords, selectedBranch?.id]);

  const hasValidBranches = useMemo(
    () => branches.some((b) => isValidCoordinates(b.latitude, b.longitude)),
    [branches],
  );

  async function handleRequestGps() {
    const res = await requestCurrentLocation();
    setGpsStatus(res.status);
    if (res.status === 'granted') {
      setUserCoords(res.coords);
      toast({ tone: 'success', title: 'Đã lấy vị trí GPS hiện tại' });
    } else if (res.status === 'denied') {
      toast({
        tone: 'info',
        title: 'Chưa được cấp quyền GPS',
        description: 'Bạn có thể chọn điểm xuất phát thủ công bên dưới.',
      });
    } else {
      toast({
        tone: 'info',
        title: 'GPS chưa khả dụng trên thiết bị này',
        description: 'Hãy chọn hoặc nhập tọa độ xuất phát thủ công bên dưới.',
      });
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
    toast({ tone: 'success', title: 'Đã cập nhật điểm xuất phát thủ công' });
  }

  async function openExternalMap(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      toast({ tone: 'error', title: 'Không thể mở ứng dụng bản đồ' });
    }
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
  const activeLinks = selectedBranch ? buildMapDeepLinks(selectedBranch) : null;

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <ThemedText type="heading">Vị trí xuất phát & GPS</ThemedText>
        <View style={styles.wrap}>
          <Button title="Dùng vị trí GPS hiện tại" icon="locate-outline" size="sm" onPress={handleRequestGps} />
          {MANUAL_ORIGINS.map((preset) => (
            <FilterChip
              key={preset.id}
              label={preset.label}
              selected={
                userCoords?.latitude === preset.coords.latitude &&
                userCoords?.longitude === preset.coords.longitude
              }
              onPress={() => setUserCoords(preset.coords)}
            />
          ))}
        </View>
        {gpsStatus === 'denied' ? (
          <Notice tone="warning">
            Bạn đã từ chối quyền truy cập GPS. Hãy chọn điểm xuất phát mẫu hoặc nhập tọa độ bên dưới.
          </Notice>
        ) : null}
        {gpsStatus === 'unavailable' ? (
          <Notice tone="info">
            GPS chưa khả dụng. Vui lòng chọn điểm xuất phát thủ công để tính khoảng cách và thời gian di chuyển.
          </Notice>
        ) : null}
        <View style={styles.manualRow}>
          <View style={styles.flex}>
            <TextField
              label="Vĩ độ (Lat)"
              value={manualLat}
              onChangeText={setManualLat}
              placeholder="10.7725"
              keyboardType="numeric"
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Kinh độ (Lng)"
              value={manualLng}
              onChangeText={setManualLng}
              placeholder="106.6980"
              keyboardType="numeric"
            />
          </View>
          <Button title="Áp dụng" size="sm" variant="secondary" onPress={applyManualCoords} />
        </View>
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Lọc chi nhánh theo chuyên khoa / bác sĩ</ThemedText>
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

      <Card style={styles.gap}>
        <ThemedText type="heading">Bản đồ chi nhánh (Trực tiếp trong ứng dụng)</ThemedText>
        {!hasValidBranches ? (
          <EmptyState
            icon="map-outline"
            title="Chưa có chi nhánh có tọa độ hợp lệ"
            description="Thử bỏ bộ lọc hoặc liên hệ phòng khám."
          />
        ) : (
          <InAppRouteMap
            branches={branches}
            selectedBranchId={selectedBranch?.id ?? null}
            onSelectBranch={(id) => setSelectedBranchId(id)}
            userCoords={userCoords}
            isOnline={isOnline}
            height={280}
          />
        )}
      </Card>

      {selectedBranch ? (
        <Card accent={theme.primary} style={styles.gap}>
          <ThemedText type="heading">{selectedBranch.name}</ThemedText>
          <ThemedText themeColor="textSecondary">{selectedBranch.address}</ThemedText>
          <ThemedText type="small">Giờ hoạt động: {selectedBranch.operating_hours}</ThemedText>
          <ThemedText type="small">
            Điện thoại: {selectedBranch.phone} · Khẩn cấp: {selectedBranch.emergency_phone}
          </ThemedText>

          {activeEstimate ? (
            <View style={[styles.etaBox, { backgroundColor: theme.primarySoft }]}>
              <ThemedText type="smallBold" themeColor="primary">
                Quãng đường: ~{activeEstimate.distanceKm} km · Dự kiến: ~{activeEstimate.etaMinutes} phút
              </ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {activeEstimate.source === 'provider'
                  ? 'Ước tính từ máy chủ định tuyến đường bộ (không bao gồm kẹt xe trực tiếp).'
                  : 'Ước tính sơ bộ theo khoảng cách đường chim bay (không phải dữ liệu giao thông trực tiếp).'}
              </ThemedText>
            </View>
          ) : null}

          {activeLinks ? (
            <View style={styles.wrap}>
              <Button
                title="Dẫn đường trong ứng dụng"
                icon="navigate"
                onPress={() =>
                  router.push({
                    pathname: '/client/navigate',
                    params: {
                      branchId: selectedBranch.id,
                      ...(upcoming ? { appointmentId: upcoming.appointment.id } : {}),
                    },
                  })
                }
              />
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
              <Button
                title="Google Maps (dự phòng)"
                icon="open-outline"
                size="sm"
                variant="secondary"
                onPress={() => openExternalMap(activeLinks.googleMapsUrl)}
              />
              <Button
                title={Platform.OS === 'ios' ? 'Apple Maps' : 'Bản đồ ngoài'}
                icon="map-outline"
                size="sm"
                variant="secondary"
                onPress={() =>
                  openExternalMap(Platform.OS === 'ios' ? activeLinks.appleMapsUrl : activeLinks.defaultGeoUrl)
                }
              />
            </View>
          ) : (
            <Notice tone="warning">Chi nhánh này chưa cập nhật tọa độ bản đồ.</Notice>
          )}
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="heading">Danh sách chi nhánh {userCoords ? '(gần nhất trước)' : ''}</ThemedText>
        {sortedBranches.map(({ branch, distanceKm }) => {
          const isSelected = branch.id === selectedBranch?.id;
          return (
            <Pressable
              key={branch.id}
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
                  {branch.operating_hours}
                </ThemedText>
              </View>
              {distanceKm !== null ? (
                <ThemedText type="smallBold" themeColor="primary">
                  {distanceKm} km
                </ThemedText>
              ) : null}
            </Pressable>
          );
        })}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  manualRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two },
  flex: { flex: 1 },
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
