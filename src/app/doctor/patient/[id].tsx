import { Stack, router, useLocalSearchParams } from 'expo-router';
import { FlatList, Linking, StyleSheet, View } from 'react-native';

import { doctorStage, slotInstant } from '@/core/domain/appointment-rules';
import { ageOf, fmtDate, timeLabel } from '@/core/utils/format';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { doctorPatients } from '@/features/doctor/model/insights';
import { GENDER_LABEL } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { InfoRow, StatusBadge } from '@/shared/ui/misc';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Web: doctor PatientDetail — the patient's visits with this doctor and their notes. */
export default function DoctorPatientDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const { user } = useSession();
  const { data, error, reload } = useDoctorWorkspace(user?.id);

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={3} />;
  const row = doctorPatients(data.appointments).find((r) => r.patient.id === id);
  if (!row) {
    return (
      <Screen scroll>
        <EmptyState title="Không tìm thấy bệnh nhân" action={<Button title="Quay lại" size="sm" variant="secondary" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  const p = row.patient;
  const history = data.appointments.filter((v) => v.patient.id === id).sort((a, b) => slotInstant(b.slot) - slotInstant(a.slot));
  const age = ageOf(p.date_of_birth);

  return (
    <Screen>
      <Stack.Screen options={{ title: p.full_name || 'Bệnh nhân' }} />
      <FlatList
        data={history}
        keyExtractor={(v) => v.appointment.id}
        contentContainerStyle={listContentStyle}
        ListHeaderComponent={
          <View style={styles.gap}>
            <Card style={styles.gap}>
              <View style={styles.row}>
                <Avatar name={p.full_name} url={p.avatar_url} size={64} />
                <View style={styles.flex}>
                  <ThemedText type="subtitle">{p.full_name || 'Chưa cập nhật họ tên'}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {GENDER_LABEL[p.gender]} · {age ?? '—'} tuổi
                  </ThemedText>
                </View>
              </View>
              <InfoRow icon="call-outline" label="Điện thoại:" value={p.phone || 'Chưa có'} />
              <InfoRow icon="mail-outline" label="Email:" value={p.email || 'Chưa có'} />
              <InfoRow icon="calendar-outline" label="Ngày sinh:" value={fmtDate(p.date_of_birth) || 'Chưa cập nhật'} />
              <InfoRow icon="home-outline" label="Địa chỉ:" value={p.address || 'Chưa cập nhật'} />
              <View style={styles.stats}>
                {[
                  ['Lần hẹn', row.visits],
                  ['Hoàn thành', row.completed],
                  ['Vắng mặt', row.noShow],
                ].map(([label, value]) => (
                  <View key={label} style={[styles.stat, { backgroundColor: theme.backgroundElement }]}>
                    <ThemedText type="number">{value}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {label}
                    </ThemedText>
                  </View>
                ))}
              </View>
              {p.phone ? <Button title="Gọi bệnh nhân" icon="call-outline" variant="secondary" onPress={() => Linking.openURL('tel:' + p.phone)} /> : null}
            </Card>
            <ThemedText type="heading">Lịch sử khám với bạn</ThemedText>
          </View>
        }
        renderItem={({ item: v }) => (
          <Card
            onPress={() => router.push({ pathname: '/doctor/appointment/[id]', params: { id: v.appointment.id } })}
            style={styles.visit}
            accessibilityLabel={`Lịch hẹn ngày ${fmtDate(v.slot.slot_date)}`}>
            <View style={styles.between}>
              <ThemedText type="smallBold">
                {fmtDate(v.slot.slot_date)} · {timeLabel(v.slot.start_time)}
              </ThemedText>
              <StatusBadge stage={doctorStage(v.appointment)} />
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              Lý do: {v.appointment.reason || '—'}
            </ThemedText>
            {v.appointment.doctor_note ? (
              <ThemedText type="small" numberOfLines={3}>
                Ghi chú: {v.appointment.doctor_note}
              </ThemedText>
            ) : null}
          </Card>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three - 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  flex: { flex: 1, gap: 2 },
  stats: { flexDirection: 'row', gap: Spacing.two },
  stat: { flex: 1, alignItems: 'center', borderRadius: Radius.md, padding: Spacing.two },
  visit: { gap: Spacing.one + 2 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
});
