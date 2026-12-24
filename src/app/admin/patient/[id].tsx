import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, Linking, StyleSheet, View } from 'react-native';

import { slotInstant } from '@/core/domain/appointment-rules';
import { STATUSES } from '@/core/domain/analytics';
import type { AppointmentStatus } from '@/core/domain/types';
import { ageOf, fmtDate } from '@/core/utils/format';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { EMPTY_STAT, NO_SHOW_RISK, patientStats } from '@/features/admin/model/admin-selectors';
import { AdminAppointmentRow, DetailRow, NoShowBadge, Section } from '@/features/admin/ui/admin-parts';
import { GENDER_LABEL, STATUS_META } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Web: admin PatientDetail — profile, stats and full appointment history. */
export default function AdminPatientDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const { data, error, reload } = useAdminSnapshot();
  const [status, setStatus] = useState<AppointmentStatus | 'all'>('all');

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={3} />;
  const p = data.profiles.find((x) => x.id === id && x.role === 'patient');
  if (!p) {
    return (
      <Screen scroll>
        <EmptyState title="Không tìm thấy bệnh nhân" action={<Button title="Về danh sách" size="sm" variant="secondary" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  const list = data.appointments.filter((v) => v.patient.id === id);
  const s = patientStats(list).get(id) ?? EMPTY_STAT;
  const history = list
    .filter((v) => status === 'all' || v.appointment.status === status)
    .sort((a, b) => slotInstant(b.slot) - slotInstant(a.slot));
  const age = ageOf(p.date_of_birth);

  const header = (
    <View style={styles.gap}>
      <Stack.Screen options={{ title: p.full_name }} />
      <Card style={styles.gap}>
        <View style={styles.center}>
          <Avatar name={p.full_name} url={p.avatar_url} size={80} />
          <ThemedText type="subtitle">{p.full_name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Bệnh nhân từ {fmtDate(p.created_at)}
          </ThemedText>
          {s.noShow >= NO_SHOW_RISK ? <NoShowBadge count={s.noShow} /> : null}
        </View>
        <View style={styles.stats}>
          {[
            ['Lịch hẹn', s.count],
            ['Hoàn thành', s.completed],
            ['Vắng mặt', s.noShow],
          ].map(([label, value]) => (
            <View key={label} style={[styles.stat, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="number">{value}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {label}
              </ThemedText>
            </View>
          ))}
        </View>
        <View style={styles.row}>
          <Button
            title="Chỉnh sửa"
            icon="create-outline"
            variant="secondary"
            style={styles.flex}
            onPress={() => router.push({ pathname: '/admin/patient-form', params: { id: p.id } })}
          />
          <Button
            title="Đặt lịch"
            icon="calendar-outline"
            style={styles.flex}
            onPress={() => router.push({ pathname: '/admin/appointment-new', params: { patientId: p.id } })}
          />
        </View>
      </Card>
      <Section title="Thông tin cá nhân">
        <DetailRow label="Số điện thoại" value={p.phone || '—'} />
        <DetailRow label="Email" value={p.email || 'Không có (đến khám trực tiếp)'} tone={p.email ? undefined : 'muted'} />
        <DetailRow label="Giới tính" value={GENDER_LABEL[p.gender]} />
        <DetailRow label="Ngày sinh" value={p.date_of_birth ? `${fmtDate(p.date_of_birth)}${age !== null ? ` · ${age} tuổi` : ''}` : '—'} />
        <DetailRow label="Địa chỉ" value={p.address || '—'} />
        {p.phone ? <Button title={`Gọi ${p.phone}`} icon="call-outline" variant="secondary" size="sm" onPress={() => Linking.openURL('tel:' + p.phone)} /> : null}
      </Section>
      <View>
        <ThemedText type="heading">Lịch sử lịch hẹn</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Lần khám gần nhất: {fmtDate(s.last)}
        </ThemedText>
      </View>
      <FilterBar
        value={status}
        onChange={setStatus}
        options={[
          { id: 'all' as const, label: 'Tất cả', count: list.length },
          ...STATUSES.map((st) => ({ id: st, label: STATUS_META[st].label, count: list.filter((v) => v.appointment.status === st).length })),
        ]}
      />
    </View>
  );

  return (
    <Screen>
      <FlatList
        data={history}
        keyExtractor={(v) => v.appointment.id}
        ListHeaderComponent={header}
        contentContainerStyle={listContentStyle}
        renderItem={({ item }) => (
          <AdminAppointmentRow
            view={item}
            show="doctor"
            onPress={() => router.push({ pathname: '/admin/appointment/[id]', params: { id: item.appointment.id } })}
          />
        )}
        ListEmptyComponent={<EmptyState title="Chưa có lịch hẹn" />}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  center: { alignItems: 'center', gap: Spacing.one },
  stats: { flexDirection: 'row', gap: Spacing.two },
  stat: { flex: 1, alignItems: 'center', borderRadius: Radius.md, paddingVertical: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two + 2 },
  flex: { flex: 1 },
});
