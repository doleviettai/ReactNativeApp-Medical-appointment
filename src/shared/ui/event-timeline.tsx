import { StyleSheet, View } from 'react-native';

import type { AppointmentEvent, EventAction, PriorityReason } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { EVENT_LABEL, PRIORITY_REASON_LABEL, priorityLabel, ROLE_LABEL } from '@/shared/i18n/vi';
import { Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

const TONE: Partial<Record<EventAction, ThemeColor>> = {
  confirm: 'success',
  complete: 'success',
  cancel: 'danger',
  no_show: 'purple',
  reschedule: 'warning',
  await_results: 'purple',
  priority: 'warning',
};

/** Priority changes store a code (`pregnant`, `emergency`, `normal`); every other reason is free text. */
export function reasonText({ action, reason }: Pick<AppointmentEvent, 'action' | 'reason'>): string {
  if (action !== 'priority') return reason;
  return reason in PRIORITY_REASON_LABEL
    ? priorityLabel('priority', reason as PriorityReason)
    : priorityLabel(reason === 'emergency' ? 'emergency' : 'normal', '');
}

/**
 * Status history of one appointment from its audit events (web: admin `Timeline` and the doctor
 * modal's "Nhật ký"). Oldest first. `slotLabel` renders a slot id as "dd/MM HH:mm".
 */
export function EventTimeline({
  events,
  slotLabel,
}: {
  events: readonly AppointmentEvent[];
  slotLabel: (slotId: string | null) => string;
}) {
  const theme = useTheme();
  const ordered = [...events].sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!ordered.length) {
    return (
      <ThemedText type="small" themeColor="textSecondary">
        Chưa có nhật ký cho lịch hẹn này.
      </ThemedText>
    );
  }
  return (
    <View>
      {ordered.map((e, i) => {
        const color = theme[TONE[e.action] ?? 'primary'];
        return (
          <View key={e.id} style={styles.item}>
            <View style={styles.rail}>
              <View style={[styles.dot, { borderColor: color }]}>
                <View style={[styles.core, { backgroundColor: color }]} />
              </View>
              {i < ordered.length - 1 ? <View style={[styles.line, { backgroundColor: theme.border }]} /> : null}
            </View>
            <View style={styles.body}>
              <ThemedText type="smallBold">
                {EVENT_LABEL[e.action]}
                <ThemedText type="small" themeColor="textSecondary">
                  {' '}
                  · {ROLE_LABEL[e.actor_role]}
                </ThemedText>
              </ThemedText>
              <ThemedText type="small" themeColor="textTertiary">
                {fmtDateTime(e.created_at)}
              </ThemedText>
              {e.action === 'reschedule' ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {slotLabel(e.old_slot_id)} → {slotLabel(e.new_slot_id)}
                </ThemedText>
              ) : null}
              {e.reason ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {reasonText(e)}
                </ThemedText>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', gap: Spacing.three - 4 },
  rail: { alignItems: 'center', width: 20 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  core: { width: 8, height: 8, borderRadius: 4 },
  line: { width: 2, flex: 1, marginVertical: 2 },
  body: { flex: 1, paddingBottom: Spacing.three, gap: 1 },
});
