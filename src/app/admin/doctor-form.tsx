import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import type { DoctorCard } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { parseMoney, toDoctorInput, validateDoctorDraft, type DoctorDraft } from '@/features/admin/model/forms';
import { FORM_ERROR } from '@/features/admin/ui/labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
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
  room: c?.doctor.room ?? '',
  years: c ? String(c.doctor.years_experience) : '',
  fee: c ? String(c.doctor.consultation_fee) : '',
  bio: c?.doctor.bio ?? '',
  is_active: c?.doctor.is_active ?? true,
});

/** Web: admin DoctorForm modal (`?id=` edits, no id creates). */
export default function AdminDoctorFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useAdminSnapshot();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const card = id ? data.doctors.find((d) => d.doctor.id === id) : undefined;
  return <DoctorForm key={card?.doctor.id ?? 'new'} card={card} specialties={data.specialties.map((s) => ({ value: s.id, label: s.name }))} />;
}

function DoctorForm({ card, specialties }: { card?: DoctorCard; specialties: { value: string; label: string }[] }) {
  const theme = useTheme();
  const toast = useToast();
  const save = useAdminAction('adminSaveDoctor');
  const [d, setD] = useState<DoctorDraft>(() => toDraft(card));
  const [touched, setTouched] = useState(false);
  const errors = validateDoctorDraft(d);
  const err = (k: keyof DoctorDraft) => (touched && errors[k] ? FORM_ERROR[errors[k]!] : undefined);
  const set = (patch: Partial<DoctorDraft>) => setD((prev) => ({ ...prev, ...patch }));
  const fee = parseMoney(d.fee);

  async function submit() {
    setTouched(true);
    if (Object.keys(errors).length) return;
    const r = await save.run(toDoctorInput(d), card?.doctor.id);
    if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
    toast({ tone: 'success', title: card ? 'Đã cập nhật bác sĩ' : 'Đã thêm bác sĩ', description: d.full_name.trim() });
    if (card) router.back();
    else router.replace({ pathname: '/admin/doctor/[id]', params: { id: r.value } });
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
            <TextField label="Phòng" required placeholder="P.101" value={d.room} onChangeText={(room) => set({ room })} error={err('room')} />
          </View>
          <View style={styles.flex}>
            <TextField label="Số năm kinh nghiệm" required keyboardType="number-pad" maxLength={2} value={d.years} onChangeText={(years) => set({ years })} error={err('years')} />
          </View>
        </View>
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
        <Button title={card ? 'Lưu thay đổi' : 'Thêm bác sĩ'} icon="checkmark" loading={save.busy} onPress={submit} style={styles.flex} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  switch: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, borderWidth: 1, borderRadius: 12, padding: Spacing.three - 4 },
});
