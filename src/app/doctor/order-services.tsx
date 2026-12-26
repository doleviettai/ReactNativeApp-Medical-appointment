import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { sum } from '@/core/domain/payment-rules';
import { fmtVND, searchText } from '@/core/utils/format';
import { useBillingAction, useMedicalServices } from '@/features/billing/hooks/use-billing';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { EmptyState } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Doctor picks services from the price list for the visit being examined (`?id=` appointment). */
export default function OrderServicesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const theme = useTheme();
  const toast = useToast();
  const contentStyle = useListContentStyle();
  const workspace = useDoctorWorkspace(user?.id);
  const { data: services, error, reload } = useMedicalServices();
  const order = useBillingAction('orderServices');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  if (!services || !workspace.data) {
    return (
      <ScreenFallback
        error={error ?? workspace.error}
        onRetry={() => {
          reload();
          workspace.reload();
        }}
      />
    );
  }
  const view = workspace.data.appointments.find((v) => v.appointment.id === id);
  const openIds = new Set(
    workspace.data.orders
      .filter((o) => o.appointment_id === id && (o.status === 'proposed' || o.status === 'accepted'))
      .map((o) => o.service_id),
  );
  const q = searchText(query);
  const rows = services.filter((s) => !q || searchText(`${s.name} ${s.description}`).includes(q));
  const total = sum(services.filter((s) => picked.has(s.id)).map((s) => s.price));

  const toggle = (serviceId: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(serviceId)) next.add(serviceId);
      return next;
    });

  async function send() {
    const result = await order.run(id, [...picked]);
    if (!result.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    toast({ tone: 'success', title: 'Đã gửi báo giá cho bệnh nhân', description: 'Bạn sẽ nhận thông báo khi bệnh nhân trả lời.' });
    router.back();
  }

  return (
    <Screen narrow>
      <FlatList
        data={rows}
        keyExtractor={(s) => s.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[contentStyle, styles.list]}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.gap}>
            <ThemedText themeColor="textSecondary">
              {view ? `${view.patient.full_name} · Lịch hẹn #${id}. ` : ''}Bệnh nhân xem giá và chọn đồng ý hoặc không trước khi làm.
            </ThemedText>
            <TextField icon="search-outline" placeholder="Tìm dịch vụ" value={query} onChangeText={setQuery} autoCorrect={false} />
          </View>
        }
        renderItem={({ item }) => {
          const already = openIds.has(item.id);
          const checked = picked.has(item.id);
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: checked || already, disabled: already }}
              accessibilityLabel={`${item.name}, ${fmtVND(item.price)}`}
              disabled={already}
              onPress={() => toggle(item.id)}
              style={({ pressed }) => [
                styles.row,
                {
                  borderColor: checked ? theme.primary : theme.border,
                  backgroundColor: checked ? theme.primarySoft : theme.surface,
                  opacity: already ? 0.6 : pressed ? 0.85 : 1,
                },
              ]}>
              <Icon name={checked || already ? 'checkbox' : 'square-outline'} size={24} color={checked ? 'primary' : 'textTertiary'} />
              <View style={styles.flex}>
                <ThemedText type="heading">{item.name}</ThemedText>
                {already || item.description ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {already ? 'Đã chỉ định trong ca này' : item.description}
                  </ThemedText>
                ) : null}
              </View>
              <ThemedText type="smallBold">{item.price === 0 ? 'Miễn phí' : fmtVND(item.price)}</ThemedText>
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon="flask-outline"
            title={query ? 'Không tìm thấy dịch vụ' : 'Bảng giá chưa có dịch vụ'}
            description={query ? undefined : 'Quản trị viên thêm dịch vụ và giá ở mục “Bảng giá dịch vụ”.'}
          />
        }
      />
      <View style={[styles.bar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
        <View style={styles.between}>
          <ThemedText type="small" themeColor="textSecondary">
            {picked.size} dịch vụ
          </ThemedText>
          <ThemedText type="heading">{fmtVND(total)}</ThemedText>
        </View>
        <Button title="Gửi báo giá cho bệnh nhân" icon="send-outline" size="lg" disabled={!picked.size} loading={order.busy} onPress={send} fullWidth />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.md },
  list: { gap: Spacing.sm },
  flex: { flex: 1, gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 60,
    padding: Spacing.md,
    borderWidth: 1,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bar: { borderTopWidth: 1, padding: Spacing.lg, gap: Spacing.sm },
});
