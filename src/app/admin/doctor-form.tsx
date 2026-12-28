import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import {
  getAssignableBranches,
  getAssignableBuildings,
  getAssignableFloors,
  getAssignableRooms,
} from '@/core/domain/doctor-assignment-rules';
import type { DoctorCard } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { parseMoney, toDoctorInput, validateDoctorDraft, type DoctorDraft } from '@/features/admin/model/forms';
import { FORM_ERROR } from '@/features/admin/ui/labels';
import { useBranches } from '@/features/branches/hooks/use-branches';
import {
  useAdminDeleteDoctorAssignment,
  useAdminSaveDoctorAssignment,
  useDoctorLocationAssignments,
  usePublishedIndoorMap,
} from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const toDraft = (c?: DoctorCard): DoctorDraft => ({
  email: c?.profile.email ?? '',
  full_name: c?.profile.full_name ?? '',
  phone: c?.profile.phone ?? '',
  specialty_id: c?.doctor.specialty_id ?? '',
  branch_id: c?.doctor.branch_id ?? '',
  building_id: c?.doctor.building_id ?? '',
  floor_id: c?.doctor.floor_id ?? '',
  room_object_id: c?.doctor.room_object_id ?? '',
  room: c?.doctor.room ?? '',
  years: c ? String(c.doctor.years_experience) : '',
  fee: c ? String(c.doctor.consultation_fee) : '',
  bio: c?.doctor.bio ?? '',
  is_active: c?.doctor.is_active ?? true,
});

/** Admin Doctor Form with strict Branch -> Building -> Floor (Published Map) -> Active Routable Room assignment. */
export default function AdminDoctorFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useAdminSnapshot();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const card = id ? data.doctors.find((d) => d.doctor.id === id) : undefined;
  return (
    <DoctorForm
      key={card?.doctor.id ?? 'new'}
      card={card}
      specialties={data.specialties.map((s) => ({ value: s.id, label: s.name }))}
    />
  );
}

function DoctorForm({ card, specialties }: { card?: DoctorCard; specialties: { value: string; label: string }[] }) {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const save = useAdminAction('adminSaveDoctor');
  const saveAssignMut = useAdminSaveDoctorAssignment();
  const deleteAssignMut = useAdminDeleteDoctorAssignment();

  const {
    data: allBranches,
    loading: branchesLoading,
    error: branchesError,
    reload: reloadBranches,
  } = useBranches();
  const [d, setD] = useState<DoctorDraft>(() => toDraft(card));
  const [touched, setTouched] = useState(false);
  const [scheduleNote, setScheduleNote] = useState('');

  // Published indoor map for the currently selected branch
  const {
    data: publishedBundle,
    loading: mapLoading,
    error: mapError,
    reload: reloadMap,
  } = usePublishedIndoorMap(d.branch_id || undefined);
  const { data: assignments, reload: reloadAssignments } = useDoctorLocationAssignments(card?.doctor.id);

  // Cascading hierarchy options (strictly active & published-map verified!)
  const assignableBranches = useMemo(() => getAssignableBranches(allBranches ?? []), [allBranches]);
  const branchOptions = useMemo(
    () =>
      assignableBranches.map((b) => ({
        value: b.id,
        label: `${b.name}${b.code ? ` (${b.code})` : ''}`,
        description: b.address || undefined,
      })),
    [assignableBranches],
  );

  const assignableBuildings = useMemo(
    () => getAssignableBuildings(publishedBundle ?? null, d.branch_id),
    [publishedBundle, d.branch_id],
  );
  const buildingOptions = useMemo(
    () =>
      assignableBuildings.map((b) => ({
        value: b.id,
        label: `${b.name} (${b.code})`,
        description: b.zone_name || b.description || undefined,
      })),
    [assignableBuildings],
  );

  const assignableFloors = useMemo(
    () => getAssignableFloors(publishedBundle ?? null, d.branch_id, d.building_id),
    [publishedBundle, d.branch_id, d.building_id],
  );
  const floorOptions = useMemo(
    () =>
      assignableFloors.map((f) => ({
        value: f.id,
        label: `${f.name} (${f.code || f.floor_number})`,
        description: f.description || undefined,
      })),
    [assignableFloors],
  );

  const assignableRooms = useMemo(
    () => getAssignableRooms(publishedBundle ?? null, d.branch_id, d.building_id, d.floor_id),
    [publishedBundle, d.branch_id, d.building_id, d.floor_id],
  );
  const roomOptions = useMemo(
    () =>
      assignableRooms.map((r) => ({
        value: r.id,
        label: `${r.code} · ${r.name}`,
        description: r.department || r.description || undefined,
      })),
    [assignableRooms],
  );

  // Live Breadcrumb labels
  const selectedBranch = assignableBranches.find((b) => b.id === d.branch_id);
  const selectedBuilding = assignableBuildings.find((b) => b.id === d.building_id);
  const selectedFloor = assignableFloors.find((f) => f.id === d.floor_id);
  const selectedRoom = assignableRooms.find((r) => r.id === d.room_object_id);

  const errors = validateDoctorDraft(d);
  const err = (k: keyof DoctorDraft) => (touched && errors[k] ? FORM_ERROR[errors[k]!] : undefined);
  const set = (patch: Partial<DoctorDraft>) => setD((prev) => ({ ...prev, ...patch }));
  const fee = parseMoney(d.fee);

  // Strict cascading resets: ONLY reset dependent location fields, never clear unrelated doctor info!
  const handleSelectBranch = (branch_id: string) => {
    if (branch_id === d.branch_id) return;
    set({ branch_id, building_id: '', floor_id: '', room_object_id: '', room: '' });
  };
  const handleSelectBuilding = (building_id: string) => {
    if (building_id === d.building_id) return;
    set({ building_id, floor_id: '', room_object_id: '', room: '' });
  };
  const handleSelectFloor = (floor_id: string) => {
    if (floor_id === d.floor_id) return;
    set({ floor_id, room_object_id: '', room: '' });
  };
  const handleSelectRoom = (room_object_id: string) => {
    const picked = assignableRooms.find((r) => r.id === room_object_id);
    if (!picked) return;
    set({ room_object_id: picked.id, room: picked.code });
  };

  async function submit() {
    setTouched(true);
    if (Object.keys(errors).length) {
      toast({
        tone: 'error',
        title: 'Thông tin chưa hợp lệ',
        description: 'Vui lòng kiểm tra các trường bắt buộc và chọn phòng khám hợp lệ trên bản đồ đã xuất bản.',
      });
      return;
    }
    if (!user) return;
    const r = await save.run(toDoctorInput(d), card?.doctor.id);
    if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });

    // Persist authoritative primary DoctorLocationAssignment (replaces old primary so doctor never ghosts in 2 rooms!)
    const assignRes = await saveAssignMut.run(user.id, {
      doctor_id: r.value,
      branch_id: d.branch_id,
      building_id: d.building_id,
      floor_id: d.floor_id,
      room_object_id: d.room_object_id,
      schedule_note: scheduleNote.trim() || 'Phòng khám chính',
      is_primary: true,
      replace_primary: true,
      status: 'active',
    });
    if (!assignRes.ok) {
      toast({
        tone: 'error',
        title: 'Không thể lưu phân công phòng khám',
        description: ERROR_MESSAGE[assignRes.code].description ?? 'Vui lòng kiểm tra lại phòng trên bản đồ đã xuất bản.',
      });
      return;
    }

    toast({
      tone: 'success',
      title: card ? 'Đã cập nhật bác sĩ & phòng khám' : 'Đã thêm bác sĩ',
      description: `${d.full_name.trim()} · Phòng ${assignRes.value.room_code}`,
    });
    if (card) router.back();
    else router.replace({ pathname: '/admin/doctor/[id]', params: { id: r.value } });
  }

  async function handleAddSecondaryAssignment() {
    if (!user || !card) return;
    if (!d.branch_id || !d.building_id || !d.floor_id || !d.room_object_id) {
      toast({
        tone: 'error',
        title: 'Chưa chọn đủ vị trí phòng khám',
        description: 'Vui lòng chọn đầy đủ Chi nhánh → Tòa nhà → Tầng (có bản đồ đã xuất bản) → Phòng khám.',
      });
      return;
    }
    const res = await saveAssignMut.run(user.id, {
      doctor_id: card.doctor.id,
      branch_id: d.branch_id,
      building_id: d.building_id,
      floor_id: d.floor_id,
      room_object_id: d.room_object_id,
      schedule_note: scheduleNote.trim() || 'Lịch luân phiên',
      is_primary: (assignments ?? []).filter((a) => a.status === 'active').length === 0,
      replace_primary: false,
      status: 'active',
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setScheduleNote('');
    reloadAssignments();
    toast({ tone: 'success', title: `Đã thêm phân công phòng ${res.value.room_code}` });
  }

  const branchHasNoPublishedMap = Boolean(d.branch_id && !mapLoading && !mapError && !publishedBundle);
  const floorHasNoValidRooms = Boolean(d.floor_id && publishedBundle && !mapLoading && roomOptions.length === 0);

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: card ? 'Chỉnh sửa bác sĩ' : 'Thêm bác sĩ' }} />
      <Card style={styles.gap}>
        <ThemedText type="heading">Tài khoản</ThemedText>
        {!card ? (
          <Notice tone="info">
            Bác sĩ cần đăng ký tài khoản trước. Nhập email đã đăng ký để chuyển vai trò từ bệnh nhân sang bác sĩ.
          </Notice>
        ) : null}
        <TextField
          label="Họ và tên"
          required
          value={d.full_name}
          onChangeText={(full_name) => set({ full_name })}
          error={err('full_name')}
        />
        <TextField
          label="Email"
          required
          value={d.email}
          onChangeText={(email) => set({ email })}
          editable={!card}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          error={err('email')}
          hint={card ? 'Email là tài khoản đăng nhập, không thể đổi.' : undefined}
        />
        <TextField
          label="Số điện thoại"
          keyboardType="phone-pad"
          maxLength={10}
          value={d.phone}
          onChangeText={(phone) => set({ phone })}
          error={err('phone')}
        />
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Phân công địa điểm khám</ThemedText>

        {/* Live Breadcrumb */}
        <View style={[styles.breadcrumb, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
          <Icon name="location-outline" size={16} color="primary" />
          <ThemedText type="caption" themeColor={selectedRoom ? 'primary' : 'textSecondary'} style={styles.flex}>
            {[
              selectedBranch?.name ?? 'Chưa chọn chi nhánh',
              selectedBuilding?.name ?? 'Tòa nhà',
              selectedFloor?.name ?? 'Tầng',
              selectedRoom ? `${selectedRoom.code} (${selectedRoom.name})` : d.room ? `${d.room} (chưa chọn lại trên bản đồ)` : 'Phòng khám',
            ].join(' → ')}
          </ThemedText>
        </View>

        <Notice tone="info">
          Phòng khám chính thức phải được chọn từ sơ đồ nội viện đã xuất bản (đang hoạt động và có điểm định tuyến hợp lệ). Đổi cấp cha chỉ đặt lại các trường vị trí phụ thuộc.
        </Notice>

        <SelectField
          label="Bước 1: Chi nhánh làm việc"
          required
          value={d.branch_id}
          onChange={handleSelectBranch}
          options={branchOptions}
          loading={branchesLoading}
          loadError={branchesError ? 'Không tải được danh sách chi nhánh.' : null}
          onRetry={reloadBranches}
          emptyMessage="Chưa có chi nhánh đang hoạt động."
          placeholder="Chọn chi nhánh…"
          error={err('branch_id')}
        />

        {branchHasNoPublishedMap ? (
          <View style={styles.gapSm}>
            <Notice tone="warning">
              Chi nhánh này chưa có bản đồ nội viện chính thức (đã xuất bản). Vui lòng thiết kế phòng và xuất bản bản đồ trước khi phân công bác sĩ.
            </Notice>
            <Button
              title="Mở quản lý Bản đồ nội viện"
              icon="map-outline"
              size="sm"
              variant="secondary"
              onPress={() => router.push('/admin/indoor-maps')}
            />
          </View>
        ) : null}

        {d.branch_id && !branchHasNoPublishedMap ? (
          <>
            <SelectField
              label="Bước 2: Tòa nhà"
              required
              value={d.building_id}
              onChange={handleSelectBuilding}
              options={buildingOptions}
              loading={mapLoading}
              loadError={mapError ? 'Không tải được dữ liệu bản đồ chi nhánh.' : null}
              onRetry={reloadMap}
              emptyMessage="Chi nhánh chưa có tòa nhà đang hoạt động trên bản đồ đã xuất bản."
              placeholder="Chọn tòa nhà thuộc chi nhánh…"
              error={err('building_id')}
            />
            <SelectField
              label="Bước 3: Tầng (có bản đồ chính thức)"
              required
              disabled={!d.building_id}
              value={d.floor_id}
              onChange={handleSelectFloor}
              options={floorOptions}
              loading={mapLoading}
              emptyMessage="Tòa nhà chưa có tầng đang hoạt động trên bản đồ đã xuất bản."
              placeholder={d.building_id ? 'Chọn tầng thuộc tòa nhà…' : 'Chọn tòa nhà trước…'}
              error={err('floor_id')}
            />
            <SelectField
              label="Bước 4: Phòng khám trên bản đồ đã xuất bản"
              required
              disabled={!d.floor_id}
              value={d.room_object_id}
              onChange={handleSelectRoom}
              options={roomOptions}
              loading={mapLoading}
              emptyMessage="Tầng này chưa có phòng khám hợp lệ (đang hoạt động & có điểm nối đường đi)."
              placeholder={!d.floor_id ? 'Chọn tầng trước…' : 'Chọn phòng khám hợp lệ…'}
              error={err('room')}
            />
            {floorHasNoValidRooms ? (
              <View style={styles.gapSm}>
                <Notice tone="warning">
                  Tầng đã chọn chưa có phòng khám hợp lệ trên bản đồ chính thức. Hãy tạo phòng, gắn điểm nối đường đi và xuất bản bản đồ trước.
                </Notice>
                <Button
                  title="Thiết kế phòng & Xuất bản bản đồ"
                  icon="map-outline"
                  size="sm"
                  variant="secondary"
                  onPress={() => router.push('/admin/indoor-maps')}
                />
              </View>
            ) : null}
            {selectedRoom && publishedBundle ? (
              <ThemedText type="caption" themeColor="primary">
                Đã liên kết phòng chính thức: {selectedRoom.code} · {selectedRoom.name} (Bản đồ v
                {publishedBundle.version.version_number})
              </ThemedText>
            ) : null}
          </>
        ) : null}

        {card ? (
          <View style={[styles.assignBox, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="smallBold">
              Quản lý phân công phòng / Lịch luân phiên ({(assignments ?? []).length})
            </ThemedText>
            <TextField
              label="Ghi chú lịch làm việc tại phòng đang chọn"
              value={scheduleNote}
              onChangeText={setScheduleNote}
              placeholder="VD: Thứ 2, 4, 6 sáng (07:30 – 11:30)"
            />
            <Button
              title="Thêm vào danh sách phân công"
              icon="add-circle-outline"
              size="sm"
              variant="secondary"
              loading={saveAssignMut.busy}
              disabled={!d.room_object_id}
              onPress={() => void handleAddSecondaryAssignment()}
            />
            {(assignments ?? []).map((a) => (
              <View key={a.id} style={[styles.assignRow, { borderColor: theme.borderSubtle }]}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">
                    {a.room_code} · {a.room_name} {a.is_primary ? '(Chính)' : ''}{' '}
                    {a.status !== 'active' ? '· Tạm ngưng' : ''}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {a.schedule_note || 'Phân công phòng khám'}
                  </ThemedText>
                </View>
                <View style={styles.assignActions}>
                  <Button
                    title={a.status === 'active' ? 'Tạm ngưng' : 'Kích hoạt'}
                    size="sm"
                    variant="secondary"
                    loading={saveAssignMut.busy}
                    onPress={async () => {
                      if (!user) return;
                      const nextStatus = a.status === 'active' ? 'inactive' : 'active';
                      const r = await saveAssignMut.run(user.id, {
                        id: a.id,
                        doctor_id: a.doctor_id,
                        branch_id: a.branch_id,
                        building_id: a.building_id,
                        floor_id: a.floor_id,
                        room_object_id: a.room_object_id,
                        schedule_note: a.schedule_note,
                        is_primary: a.is_primary,
                        replace_primary: false,
                        status: nextStatus,
                      });
                      if (r.ok) {
                        reloadAssignments();
                        toast({
                          tone: 'info',
                          title: nextStatus === 'active' ? 'Đã kích hoạt phân công' : 'Đã tạm ngưng phân công',
                        });
                      } else {
                        toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                      }
                    }}
                  />
                  <Button
                    title="Gỡ"
                    size="sm"
                    variant="danger"
                    loading={deleteAssignMut.busy}
                    onPress={async () => {
                      if (!user) return;
                      const r = await deleteAssignMut.run(user.id, a.id, 'Gỡ phân công phòng bác sĩ');
                      if (r.ok) {
                        reloadAssignments();
                        toast({ tone: 'info', title: 'Đã gỡ phân công phòng' });
                      } else {
                        toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                      }
                    }}
                  />
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Chuyên môn</ThemedText>
        <SelectField
          label="Chuyên khoa"
          required
          value={d.specialty_id}
          onChange={(specialty_id) => set({ specialty_id })}
          options={specialties}
          placeholder="Chọn chuyên khoa…"
          error={err('specialty_id')}
        />
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField
              label="Số năm kinh nghiệm"
              required
              keyboardType="number-pad"
              maxLength={2}
              value={d.years}
              onChangeText={(years) => set({ years })}
              error={err('years')}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Phí khám (VND)"
              required
              keyboardType="number-pad"
              placeholder="300000"
              value={d.fee}
              onChangeText={(v) => set({ fee: v })}
              error={err('fee')}
              hint={Number.isFinite(fee) && fee > 0 ? fmtVND(fee) : undefined}
            />
          </View>
        </View>
        <TextField label="Giới thiệu" multiline maxLength={4000} value={d.bio} onChangeText={(bio) => set({ bio })} />
        <View style={[styles.switch, { borderColor: theme.border }]}>
          <View style={styles.flex}>
            <ThemedText type="smallBold">Đang hoạt động</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Bác sĩ ngừng hoạt động không nhận lịch mới
            </ThemedText>
          </View>
          <Switch
            accessibilityLabel="Đang hoạt động"
            value={d.is_active}
            onValueChange={(is_active) => set({ is_active })}
            trackColor={{ true: theme.success, false: theme.backgroundSelected }}
          />
        </View>
      </Card>

      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button
          title={card ? 'Lưu thay đổi' : 'Thêm bác sĩ'}
          icon="checkmark"
          loading={save.busy || saveAssignMut.busy}
          disabled={branchHasNoPublishedMap || floorHasNoValidRooms}
          onPress={submit}
          style={styles.flex}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  gapSm: { gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  breadcrumb: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
    borderWidth: 1,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
  },
  switch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: 12,
    padding: Spacing.three - 4,
  },
  assignBox: { borderWidth: 1, borderRadius: 12, padding: Spacing.three - 4, gap: Spacing.two },
  assignRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingTop: Spacing.two,
    borderTopWidth: 1,
    flexWrap: 'wrap',
  },
  assignActions: { flexDirection: 'row', gap: Spacing.xs },
});
