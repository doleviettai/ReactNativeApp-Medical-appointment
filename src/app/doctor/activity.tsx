import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { fmtDate, fmtDateTime, timeLabel } from '@/core/utils/format';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { filterEvents, type ActivityFilter } from '@/features/doctor/model/insights';
import { EVENT_LABEL, ROLE_LABEL } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Card } from '@/shared/ui/card';
import { reasonText } from '@/shared/ui/event-timeline';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

const FILTERS: ActivityFilter[] = ['all', 'created', 'confirm', 'complete', 'cancel', 'no_show', 'reschedule'];

/** Web: doctor ActivityView — the 100 latest status changes on this doctor's appointments. */
export default function DoctorActivityScreen() {
  const { user } = useSession();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const [filter, setFilter] = useState<ActivityFilter>('all');

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const byId = new Map(data.appointments.map((v) => [v.appointment.id, v]));
  const slots = new Map(data.slots.map((s) => [s.id, s]));
  const slotText = (id: string | null) => {
    const s = id ? slots.get(id) : undefined;
    return s ? `${timeLabel(s.start_time)} ${fmtDate(s.slot_date)}` : '—';
  };
  const list = filterEvents(data.events, filter);

  return (
    <Screen>
      <FlatList
        data={list}
        keyExtractor={(e) => e.id}
        contentContainerStyle={listContentStyle}
        ListHeaderComponent={
          <FilterBar
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((f) => ({
              id: f,
              label: f === 'all' ? 'Tất cả' : EVENT_LABEL[f],
              count: filterEvents(data.events, f).length,
            }))}
          />
        }
        renderItem={({ item: e }) => {
          const v = byId.get(e.appointment_id);
          return (
            <Card
              onPress={v ? () => router.push({ pathname: '/doctor/appointment/[id]', params: { id: e.appointment_id } }) : undefined}
              style={styles.card}
              accessibilityLabel={`${EVENT_LABEL[e.action]} lịch hẹn #${e.appointment_id}`}>
              <View style={styles.between}>
                <ThemedText type="smallBold">{EVENT_LABEL[e.action]}</ThemedText>
                <ThemedText type="small" themeColor="textTertiary">
                  {fmtDateTime(e.created_at)}
                </ThemedText>
              </View>
              <ThemedText type="small" themeColor="textSecondary">
                #{e.appointment_id} · {v?.patient.full_name ?? 'Bệnh nhân'} · bởi {ROLE_LABEL[e.actor_role]}
              </ThemedText>
              {e.action === 'reschedule' ? (
                <ThemedText type="small">
                  {slotText(e.old_slot_id)} → {slotText(e.new_slot_id)}
                </ThemedText>
              ) : null}
              {e.reason ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Lý do: {reasonText(e)}
                </ThemedText>
              ) : null}
            </Card>
          );
        }}
        ListEmptyComponent={<EmptyState icon="time-outline" title="Chưa có hoạt động" />}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.one + 2 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
});
