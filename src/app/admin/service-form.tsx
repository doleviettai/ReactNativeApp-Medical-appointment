import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MedicalService } from '@/core/domain/types';
import { useBillingAction, useMedicalServices } from '@/features/billing/hooks/use-billing';
import { groupAmount, parseAmount } from '@/features/billing/model/billing';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox } from '@/shared/ui/checkbox';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { useToast } from '@/shared/ui/toast';

/** Adds or edits (`?id=`) one service of the price list. */
export default function AdminServiceFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useMedicalServices(true);
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={1} />;
  const service = id ? data.find((s) => s.id === id) : undefined;
  return <ServiceForm key={service?.id ?? 'new'} service={service} />;
}

function ServiceForm({ service }: { service?: MedicalService }) {
  const toast = useToast();
  const save = useBillingAction('adminSaveService');
  const [name, setName] = useState(service?.name ?? '');
  const [price, setPrice] = useState(service ? groupAmount(String(service.price)) : '');
  const [description, setDescription] = useState(service?.description ?? '');
  const [active, setActive] = useState(service?.is_active ?? true);
  const [touched, setTouched] = useState(false);
  const amount = parseAmount(price);

  async function submit() {
    setTouched(true);
    if (!name.trim() || amount === null) return;
    const result = await save.run({ name, description, price: amount, is_active: active }, service?.id);
    if (!result.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    toast({ tone: 'success', title: service ? 'Đã cập nhật dịch vụ' : 'Đã thêm dịch vụ', description: name.trim() });
    router.back();
  }

  return (
    <Screen scroll narrow>
      <Stack.Screen options={{ title: service ? 'Sửa dịch vụ' : 'Thêm dịch vụ' }} />
      <Card style={styles.gap}>
        <TextField
          label="Tên dịch vụ"
          required
          placeholder="Ví dụ: Siêu âm ổ bụng"
          value={name}
          onChangeText={setName}
          maxLength={120}
          error={touched && !name.trim() ? 'Nhập tên dịch vụ.' : undefined}
        />
        <TextField
          label="Giá (₫)"
          required
          placeholder="Ví dụ: 200.000"
          value={price}
          onChangeText={(value) => setPrice(groupAmount(value))}
          keyboardType="number-pad"
          maxLength={11}
          error={touched && amount === null ? 'Nhập giá dịch vụ. Dịch vụ miễn phí nhập 0.' : undefined}
          hint={service ? 'Giá mới chỉ áp dụng cho chỉ định sau này.' : undefined}
        />
        <TextField label="Mô tả" multiline maxLength={500} value={description} onChangeText={setDescription} />
        <Checkbox label="Đang áp dụng (bác sĩ chỉ định được)" checked={active} onChange={setActive} />
      </Card>
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button title={service ? 'Lưu' : 'Thêm'} icon="checkmark" loading={save.busy} onPress={submit} style={styles.flex} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.lg },
  row: { flexDirection: 'row', gap: Spacing.md },
  flex: { flex: 1 },
});
