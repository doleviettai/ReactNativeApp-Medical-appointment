import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { doctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { useMyQueue } from '@/features/patient/hooks/use-patient';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Other patients' progress is not pushed to this phone, so the count is read again at this interval. */
const POLL_MS = 20_000;

/** What happens next for a patient who is already at the clinic. */
export function QueueCard({ view }: { view: AppointmentView }) {
  const { appointment: a, doctor } = view;
  const stage = doctorStage(a);
  const waiting = stage === 'waiting';
  const { data: queue, error, reload } = useMyQueue(waiting ? a.patient_id : undefined, a.id);

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  const room = doctor.doctor.room ? `phòng ${doctor.doctor.room}` : 'phòng khám';
  if (stage === 'ongoing') return <Panel icon="medkit-outline" title="Bạn đang được khám" text={`Mời vào ${room}.`} />;
  if (stage === 'awaiting_results') {
    return (
      <Panel
        icon="hourglass-outline"
        title="Đang chờ kết quả"
        text={`${a.awaiting_results_note ? `${a.awaiting_results_note}. ` : ''}Khi có kết quả, bác sĩ sẽ mời bạn vào khám tiếp.`}
      />
    );
  }
  if (!waiting) return null;
  const title = !queue
    ? 'Bạn đã được tiếp nhận'
    : queue.ahead > 0
      ? `Còn ${queue.ahead} người trước bạn`
      : queue.doctorBusy
        ? 'Bạn là người tiếp theo'
        : 'Sắp đến lượt bạn';
  return (
    <Panel
      icon="people-outline"
      title={title}
      text={
        error
          ? 'Chưa tải được thứ tự chờ. Vui lòng nghe nhân viên gọi tên.'
          : `Vui lòng ngồi gần ${room}. Người cấp cứu và nhóm ưu tiên theo luật có thể được mời trước.`
      }
    />
  );
}

function Panel({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.panel, { backgroundColor: theme.primarySoft }]} accessibilityLiveRegion="polite">
      <Icon name={icon} size={28} color="primary" />
      <View style={styles.flex}>
        <ThemedText type="subtitle" themeColor="primary">
          {title}
        </ThemedText>
        <ThemedText type="small">{text}</ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.lg },
  flex: { flex: 1, gap: 2 },
});
