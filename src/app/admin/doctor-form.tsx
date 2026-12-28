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
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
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

/** Admin Doctor Form with strict Branch -> Building -> Floor (Published Map) -> Active Room assignment. */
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

  const { data: allBranches } = useBranches();
  const [d, setD] = useState<DoctorDraft>(() => toDraft(card));
  const [touched, setTouched] = useState(false);
  const [scheduleNote, setScheduleNote] = useState('');

  // Published indoor map for the currently selected branch
  const { data: publishedBundle } = usePublishedIndoorMap(d.branch_id || undefined);
  const { data: assignments, reload: reloadAssignments } = useDoctorLocationAssignments(card?.doctor.id);

  // Cascading hierarchy options (strictly active & published-map verified!)
  const branchOptions = useMemo(
    () => getAssignableBranches(allBranches ?? []).map((b) => ({ value: b.id, label: `${b.name}${b.code ? ` (${b.code})` : ''}` })),
    [allBranches],
  );
  const buildingOptions = useMemo(
    () => getAssignableBuildings(publishedBundle ?? null, d.branch_id).map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
    [publishedBundle, d.branch_id],
  );
  const floorOptions = useMemo(
    () => getAssignableFloors(publishedBundle ?? null, d.branch_id, d.building_id).map((f) => ({ value: f.id, label: `${f.name} (${f.code || f.floor_number})` })),
    [publishedBundle, d.branch_id, d.building_id],
  );
  const assignableRooms = useMemo(
    () => getAssignableRooms(publishedBundle ?? null, d.branch_id, d.building_id, d.floor_id),
    [publishedBundle, d.branch_id, d.building_id, d.floor_id],
  );
  const roomOptions = useMemo(
    () => assignableRooms.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` })),
    [assignableRooms],
  );

  const errors = validateDoctorDraft(d);
  const err = (k: keyof DoctorDraft) => (touched && errors[k] ? FORM_ERROR[errors[k]!] : undefined);
  const set = (patch: Partial<DoctorDraft>) => setD((prev) => ({ ...prev, ...patch }));
  const fee = parseMoney(d.fee);

  // Strict cascading resets when parent changes
  const handleSelectBranch = (branch_id: string) => {
    set({ branch_id, building_id: '', floor_id: '', room_object_id: '', room: '' });
  };
  const handleSelectBuilding = (building_id: string) => {
    set({ building_id, floor_id: '', room_object_id: '', room: '' });
  };
  const handleSelectFloor = (floor_id: string) => {
    set({ floor_id, room_object_id: '', room: '' });
  };
  const handleSelectRoom = (room_object_id: string) => {
    const picked = assignableRooms.find((r) => r.id === room_object_id);
    if (!picked) return;
    set({ room_object_id: picked.id, room: picked.code });
  };

  async function submit() {
    setTouched(true);
    if (Object.keys(errors).length) return;
    const r = await save.run(toDoctorInput(d), card?.doctor.id);
    if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });

    // If a full published-map room assignment was selected, persist primary DoctorLocationAssignment too
    if (user && d.branch_id && d.building_id && d.floor_id && d.room_object_id) {
      await saveAssignMut.run(user.id, {
        doctor_id: r.value,
        branch_id: d.branch_id,
        building_id: d.building_id,
        floor_id: d.floor_id,
        room_object_id: d.room_object_id,
        schedule_note: scheduleNote.trim() || 'Phòng khám chính',
        is_primary: true,
        status: 'active',
      });
    }

    toast({ tone: 'success', title: card ? 'Đã cập nhật bác sĩ' : 'Đã thêm bác sĩ', description: d.full_name.trim() });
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
      is_primary: (assignments ?? []).length === 0,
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

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: card ? 'Chỉnh sửa bác sĩ' : 'Thêm bác sĩ' }} />
      <Card style={styles.gap}>
        <ThemedText type="heading">Tài khoản</ThemedText>
        {!card ? (
          <Notice tone="info">Bác sĩ cần đăng ký tài khoản trước. Nhập email đã đăng ký để chuyển vai trò từ bệnh nhân sang bác sĩ.</Notice>
        ) : null}
        <TextField label="Họ và tên" required value={d.full_name} onChangeText={(full_name) => set({ full_name })} error={err('full_name')} />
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
        <TextField label="Số điện thoại" keyboardType="phone-pad" maxLength={10} value={d.phone} onChangeText={(phone) => set({ phone })} error={err('phone')} />
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Phân công địa điểm khám (Chi nhánh → Tòa → Tầng → Phòng)</ThemedText>
        <Notice tone="info">
          Chỉ hiển thị các phòng đang hoạt động, có vị trí thực tế và có tuyến đường tiếp cận trên bản đồ nội viện đã xuất bản. Đổi cấp cha sẽ tự động đặt lại cấp con.
        </Notice>
        <SelectField
          label="Bước 1: Chi nhánh làm việc"
          required
          value={d.branch_id}
          onChange={handleSelectBranch}
          options={branchOptions}
          placeholder="Chọn chi nhánh…"
        />
        {d.branch_id && !publishedBundle ? (
          <Notice tone="warning">
            Chi nhánh này chưa có bản đồ nội viện chính thức (đã xuất bản). Vui lòng xuất bản sơ đồ trong mục Bản đồ nội viện trước khi gắn phòng định tuyến.
          </Notice>
        ) : null}
        {d.branch_id && publishedBundle ? (
          <>
            <SelectField
              label="Bước 2: Tòa nhà"
              required
              value={d.building_id}
              onChange={handleSelectBuilding}
              options={buildingOptions}
              placeholder="Chọn tòa nhà thuộc chi nhánh…"
            />
            <SelectField
              label="Bước 3: Tầng (có bản đồ chính thức)"
              required
              value={d.floor_id}
              onChange={handleSelectFloor}
              options={floorOptions}
              placeholder={d.building_id ? 'Chọn tầng thuộc tòa nhà…' : 'Chọn tòa nhà trước…'}
            />
            <SelectField
              label="Bước 4: Phòng khám trên sơ đồ"
              required
              value={d.room_object_id}
              onChange={handleSelectRoom}
              options={roomOptions}
              placeholder={
                !d.floor_id
                  ? 'Chọn tầng trước…'
                  : roomOptions.length === 0
                    ? 'Tầng chưa có phòng hoạt động & nối đường đi'
                    : 'Chọn phòng khám hợp lệ…'
              }
              error={err('room')}
            />
            {d.room ? (
              <ThemedText type="caption" themeColor="primary">
                Phòng đã gắn bản đồ: {d.room} (Phiên bản bản đồ v{publishedBundle.version.version_number})
              </ThemedText>
            ) : null}
          </>
        ) : (
          <TextField
            label="Mã phòng tạm thời (chưa gắn bản đồ — không dùng định tuyến)"
            required
            placeholder="P.101"
            value={d.room}
            onChangeText={(room) => set({ room, room_object_id: '' })}
            error={err('room')}
          />
        )}

        {card ? (
          <View style={[styles.assignBox, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="smallBold">Phân công nhiều địa điểm / Lịch làm việc luân phiên ({(assignments ?? []).length})</ThemedText>
            <TextField
              label="Ghi chú lịch làm việc tại phòng đang chọn"
              value={scheduleNote}
              onChangeText={setScheduleNote}
              placeholder="VD: Thứ 2, 4, 6 sáng (07:30 – 11:30)"
            />
            <Button
              title="Thêm vào danh sách phân công địa điểm"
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
                    {a.room_code} · {a.room_name} {a.is_primary ? '(Chính)' : ''}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {a.schedule_note || 'Phân công đang hoạt động'}
                  </ThemedText>
                </View>
                <Button
                  title="Xóa"
                  size="sm"
                  variant="danger"
                  loading={deleteAssignMut.busy}
                  onPress={async () => {
                    if (!user) return;
                    const r = await deleteAssignMut.run(user.id, a.id, 'Xóa phân công phòng bác sĩ');
                    if (r.ok) {
                      reloadAssignments();
                      toast({ tone: 'info', title: 'Đã xóa phân công phòng' });
                    }
                  }}
                />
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
            <TextField label="Số năm kinh nghiệm" required keyboardType="number-pad" maxLength={2} value={d.years} onChangeText={(years) => set({ years })} error={err('years')} />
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
        <Button title={card ? 'Lưu thay đổi' : 'Thêm bác sĩ'} icon="checkmark" loading={save.busy || saveAssignMut.busy} onPress={submit} style={styles.flex} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  switch: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, borderWidth: 1, borderRadius: 12, padding: Spacing.three - 4 },
  assignBox: { borderWidth: 1, borderRadius: 12, padding: Spacing.three - 4, gap: Spacing.two },
  assignRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, paddingTop: Spacing.two, borderTopWidth: 1 },
});
