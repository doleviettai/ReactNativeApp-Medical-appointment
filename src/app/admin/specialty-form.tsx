import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Specialty } from '@/core/domain/types';
import { fmtDate } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { FORM_ERROR } from '@/features/admin/ui/labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: admin SpecialtyDrawer (`?id=` edits). */
export default function AdminSpecialtyFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useAdminSnapshot();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={1} />;
  const specialty = id ? data.specialties.find((s) => s.id === id) : undefined;
  const taken = data.specialties.filter((s) => s.id !== specialty?.id).map((s) => s.name.trim().toLowerCase());
  const doctorCount = specialty ? data.doctors.filter((d) => d.doctor.specialty_id === specialty.id).length : 0;
  return <SpecialtyForm key={specialty?.id ?? 'new'} specialty={specialty} taken={taken} doctorCount={doctorCount} />;
}

function SpecialtyForm({ specialty, taken, doctorCount }: { specialty?: Specialty; taken: string[]; doctorCount: number }) {
  const toast = useToast();
  const save = useAdminAction('adminSaveSpecialty');
  const [name, setName] = useState(specialty?.name ?? '');
  const [description, setDescription] = useState(specialty?.description ?? '');
  const [touched, setTouched] = useState(false);
  const error = !name.trim() ? FORM_ERROR.SPECIALTY_NAME : taken.includes(name.trim().toLowerCase()) ? ERROR_MESSAGE.NAME_TAKEN.description : '';

  async function submit() {
    setTouched(true);
    if (error) return;
    const r = await save.run({ id: specialty?.id, name, description });
    if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
    toast({ tone: 'success', title: specialty ? 'Đã cập nhật chuyên khoa' : 'Đã thêm chuyên khoa', description: name.trim() });
    router.back();
  }

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: specialty ? 'Sửa chuyên khoa' : 'Thêm chuyên khoa' }} />
      <Card style={styles.gap}>
        <TextField label="Tên chuyên khoa" required value={name} onChangeText={setName} maxLength={100} error={touched ? error : undefined} />
        <TextField label="Mô tả" multiline maxLength={1000} value={description} onChangeText={setDescription} />
        {specialty ? (
          <ThemedText type="small" themeColor="textSecondary">
            Đang có <ThemedText type="smallBold">{doctorCount}</ThemedText> bác sĩ · Tạo ngày {fmtDate(specialty.created_at)}
          </ThemedText>
        ) : null}
      </Card>
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button title={specialty ? 'Lưu' : 'Thêm'} icon="checkmark" loading={save.busy} onPress={submit} style={styles.flex} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
});
