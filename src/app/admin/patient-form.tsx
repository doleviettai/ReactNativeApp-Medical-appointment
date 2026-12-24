import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Gender, Profile } from '@/core/domain/types';
import { fmtDate } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { toPatientInput, validatePatientDraft, type PatientDraft } from '@/features/admin/model/forms';
import { FORM_ERROR } from '@/features/admin/ui/labels';
import { ERROR_MESSAGE, GENDER_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { Notice } from '@/shared/ui/feedback';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const toDraft = (p?: Profile): PatientDraft => ({
  full_name: p?.full_name ?? '',
  email: p?.email ?? '',
  phone: p?.phone ?? '',
  gender: p?.gender ?? '',
  dob: p?.date_of_birth ? fmtDate(p.date_of_birth) : '',
  address: p?.address ?? '',
});

/** Web: admin PatientForm modal (`?id=` edits, no id creates a walk-in record). */
export default function AdminPatientFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useAdminSnapshot();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const patient = id ? data.profiles.find((p) => p.id === id && p.role === 'patient') : undefined;
  return <PatientForm key={patient?.id ?? 'new'} patient={patient} />;
}

function PatientForm({ patient }: { patient?: Profile }) {
  const toast = useToast();
  const create = useAdminAction('adminCreatePatient');
  const update = useAdminAction('adminUpdatePatient');
  const [d, setD] = useState<PatientDraft>(() => toDraft(patient));
  const [touched, setTouched] = useState(false);
  const errors = validatePatientDraft(d);
  const err = (k: keyof PatientDraft) => (touched && errors[k] ? FORM_ERROR[errors[k]!] : undefined);
  const set = (patch: Partial<PatientDraft>) => setD((prev) => ({ ...prev, ...patch }));

  async function submit() {
    setTouched(true);
    if (Object.keys(errors).length) return;
    if (patient) {
      const r = await update.run(patient.id, toPatientInput(d));
      if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
      toast({ tone: 'success', title: 'Đã cập nhật hồ sơ', description: d.full_name.trim() });
      router.back();
    } else {
      const r = await create.run(toPatientInput(d));
      if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
      toast({ tone: 'success', title: 'Đã thêm bệnh nhân', description: r.value.full_name });
      router.replace({ pathname: '/admin/patient/[id]', params: { id: r.value.id } });
    }
  }

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: patient ? 'Chỉnh sửa bệnh nhân' : 'Thêm bệnh nhân' }} />
      {!patient ? <Notice tone="info">Tạo hồ sơ bệnh nhân đến khám trực tiếp; không cần tài khoản. Email là tùy chọn.</Notice> : null}
      <Card style={styles.gap}>
        <TextField label="Họ và tên" required value={d.full_name} onChangeText={(full_name) => set({ full_name })} error={err('full_name')} />
        <TextField label="Số điện thoại" required keyboardType="phone-pad" maxLength={10} value={d.phone} onChangeText={(phone) => set({ phone })} error={err('phone')} />
        <TextField
          label="Email (tùy chọn)"
          keyboardType="email-address"
          autoCapitalize="none"
          value={d.email}
          editable={!patient?.email}
          onChangeText={(email) => set({ email })}
          error={err('email')}
          hint={patient?.email ? 'Email là tài khoản đăng nhập, không thể đổi.' : undefined}
        />
        <View style={styles.field}>
          <ThemedText type="label" themeColor="textSecondary">
            Giới tính
          </ThemedText>
          <View style={styles.wrap}>
            {(['male', 'female', 'other'] as Gender[]).map((g) => (
              <FilterChip key={g} label={GENDER_LABEL[g]} selected={d.gender === g} onPress={() => set({ gender: d.gender === g ? '' : g })} />
            ))}
          </View>
        </View>
        <TextField label="Ngày sinh" placeholder="dd/mm/yyyy" keyboardType="numbers-and-punctuation" maxLength={10} value={d.dob} onChangeText={(dob) => set({ dob })} error={err('dob')} />
        <TextField label="Địa chỉ" multiline maxLength={500} value={d.address} onChangeText={(address) => set({ address })} />
      </Card>
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button
          title={patient ? 'Lưu thay đổi' : 'Thêm bệnh nhân'}
          icon="checkmark"
          loading={create.busy || update.busy}
          onPress={submit}
          style={styles.flex}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  field: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
});
