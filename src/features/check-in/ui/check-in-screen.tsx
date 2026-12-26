import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { checkInProblem } from '@/core/data/check-in-repository';
import { doctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { fmtClock, fmtDate, timeLabel } from '@/core/utils/format';
import { useFindByCode, useTodayArrivals } from '@/features/check-in/hooks/use-check-in';
import { filterArrivals, queueRows, type QueueRow } from '@/features/check-in/model/arrivals';
import { ArrivalDialog } from '@/features/check-in/ui/arrival-dialog';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { StatusBadge } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { PaymentBadge } from '@/shared/ui/payment-badge';
import { PriorityBadge } from '@/shared/ui/priority-badge';
import { QrScanner } from '@/shared/ui/qr-scanner';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Tab = 'expected' | 'present';

/**
 * Reception desk, the same for admins (every doctor) and doctors (their own patients).
 * `onCollect` adds a button to take the unpaid consultation fee.
 */
export function CheckInScreen({ onCollect }: { onCollect?: (view: AppointmentView) => void }) {
  const { user } = useSession();
  const toast = useToast();
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useTodayArrivals(user?.id);
  const find = useFindByCode();
  const [tab, setTab] = useState<Tab>('expected');
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<{ view: AppointmentView; mode: 'check-in' | 'priority' } | null>(null);

  const expected = filterArrivals(data?.expected ?? [], query);
  const present = queueRows(data?.present ?? []).filter((r) => filterArrivals([r.view], query).length > 0);
  const rows: QueueRow[] = tab === 'expected' ? expected.map((view) => ({ view, turn: null })) : present;

  async function lookUp(code: string) {
    if (!user) return;
    const result = await find.run(user.id, code);
    if (!result.ok) {
      const text =
        result.code === 'NOT_FOUND'
          ? { title: 'Không tìm thấy lịch hẹn', description: 'Mã không đúng, hoặc lịch thuộc bác sĩ khác.' }
          : ERROR_MESSAGE[result.code];
      return toast({ tone: 'error', ...text });
    }
    const { appointment: a, slot } = result.value;
    const problem = checkInProblem(result.value);
    if (!problem) return setDialog({ view: result.value, mode: 'check-in' });
    if (problem === 'WRONG_DAY') {
      return toast({ tone: 'error', title: 'Không phải lịch hôm nay', description: `Lịch #${a.id} vào ngày ${fmtDate(slot.slot_date)}.` });
    }
    if (problem === 'ALREADY_CHECKED_IN') {
      return toast({ tone: 'info', title: 'Đã tiếp nhận trước đó', description: `Lịch #${a.id} lúc ${fmtClock(a.checked_in_at!)}.` });
    }
    toast({ tone: 'error', title: 'Lịch hẹn đã đóng', description: `Lịch #${a.id} đã hủy hoặc đã khám xong.` });
  }

  const header = (
    <View style={styles.header}>
      <PageHeader titleInBar title="Tiếp nhận bệnh nhân" subtitle="Quét mã QR trên điện thoại của bệnh nhân, hoặc tìm theo tên" />
      <Button
        title={scanning ? 'Đóng máy ảnh' : 'Quét mã QR'}
        icon={scanning ? 'close' : 'qr-code-outline'}
        size="lg"
        variant={scanning ? 'secondary' : 'primary'}
        onPress={() => setScanning((v) => !v)}
      />
      {scanning ? (
        <QrScanner
          paused={!!dialog || find.busy}
          onCode={lookUp}
          purpose="quét mã trên điện thoại của bệnh nhân"
          otherWay="tìm bệnh nhân bằng tên, số điện thoại hoặc mã lịch bên dưới"
        />
      ) : null}
      <TextField
        icon="search-outline"
        placeholder="Tên, số điện thoại hoặc mã lịch"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        onSubmitEditing={() => {
          if (tab === 'expected' && expected.length === 1) setDialog({ view: expected[0], mode: 'check-in' });
          else if (/^#?\d{1,9}$/.test(query.trim())) void lookUp(query);
        }}
      />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { id: 'expected', label: 'Chưa đến', count: data?.expected.length },
          { id: 'present', label: 'Đang ở phòng khám', count: data?.present.length },
        ]}
      />
    </View>
  );

  return (
    <Screen>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.view.appointment.id}
        ListHeaderComponent={header}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} />}
        renderItem={({ item }) => (
          <Row
            row={item}
            onCheckIn={() => setDialog({ view: item.view, mode: 'check-in' })}
            onPriority={() => setDialog({ view: item.view, mode: 'priority' })}
            onCollect={onCollect}
          />
        )}
        ListEmptyComponent={
          error ? (
            <ErrorState onRetry={reload} />
          ) : !data ? (
            <SkeletonList count={4} height={92} />
          ) : (
            <EmptyState
              icon="people-outline"
              title={query ? 'Không tìm thấy bệnh nhân' : tab === 'expected' ? 'Không còn ai chưa đến' : 'Chưa có bệnh nhân nào đang chờ'}
              description={query ? 'Thử tên hoặc số điện thoại khác.' : 'Danh sách chỉ gồm lịch hẹn của hôm nay.'}
            />
          )
        }
      />
      {dialog ? (
        <ArrivalDialog
          key={`${dialog.mode}-${dialog.view.appointment.id}`}
          view={dialog.view}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </Screen>
  );
}

function Row({
  row: { view, turn },
  onCheckIn,
  onPriority,
  onCollect,
}: {
  row: QueueRow;
  onCheckIn: () => void;
  onPriority: () => void;
  onCollect?: (view: AppointmentView) => void;
}) {
  const { appointment: a, patient, doctor, slot } = view;
  const stage = doctorStage(a);
  return (
    <Card style={styles.row}>
      <View style={styles.line}>
        <ThemedText type="number" themeColor="primary" style={styles.lead}>
          {turn ?? timeLabel(slot.start_time)}
        </ThemedText>
        <View style={styles.flex}>
          <ThemedText type="heading" numberOfLines={1}>
            {patient.full_name || 'Chưa cập nhật họ tên'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
            {[turn ? `Hẹn ${timeLabel(slot.start_time)}` : null, doctor.profile.full_name, patient.phone].filter(Boolean).join(' · ')}
          </ThemedText>
        </View>
      </View>
      <View style={styles.actions}>
        <View style={styles.badges}>
          <StatusBadge stage={stage} />
          <PriorityBadge appointment={a} />
          <PaymentBadge appointment={a} />
        </View>
        <View style={styles.buttons}>
          {onCollect && a.checked_in_at && a.fee_vnd !== 0 && a.payment_status !== 'paid' ? (
            <Button title="Thu tiền" size="sm" icon="cash-outline" variant="soft" onPress={() => onCollect(view)} />
          ) : null}
          {!a.checked_in_at ? (
            <Button title="Tiếp nhận" size="sm" icon="checkmark" onPress={onCheckIn} />
          ) : stage === 'waiting' ? (
            <Button title="Đổi ưu tiên" size="sm" variant="secondary" onPress={onPriority} />
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  row: { gap: Spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  lead: { minWidth: 56, fontVariant: ['tabular-nums'] },
  flex: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginLeft: 'auto' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs, flexShrink: 1 },
});
