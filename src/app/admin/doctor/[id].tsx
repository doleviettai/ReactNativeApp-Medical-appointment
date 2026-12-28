import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { slotInstant } from '@/core/domain/appointment-rules';
import { STATUSES } from '@/core/domain/analytics';
import type { AppointmentStatus } from '@/core/domain/types';
import { clinicDate, fmtDateTime, fmtPct, fmtShortDate, fmtVND, timeLabel } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { doctorStats, upcomingByDoctor } from '@/features/admin/model/admin-selectors';
import { AdminAppointmentRow, DetailRow, Section } from '@/features/admin/ui/admin-parts';
import { useBranches } from '@/features/branches/hooks/use-branches';
import { useDoctorLocationAssignments, usePublishedIndoorMap } from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE, STATUS_META } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar, StatusBadge } from '@/shared/ui/misc';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { SlotBoard } from '@/shared/ui/slot-board';
import { StatCard } from '@/shared/ui/stat-card';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Tab = 'overview' | 'slots' | 'appts' | 'stats';

/** Web: admin DoctorDetail. Long appointment history renders as FlatList rows (R8). */
export default function AdminDoctorDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const setActive = useAdminAction('adminSetDoctorActive');
  const remove = useAdminAction('adminDeleteDoctor');
  const deleteSlots = useAdminAction('adminDeleteSlots');
  const [tab, setTab] = useState<Tab>('overview');
  const [status, setStatus] = useState<AppointmentStatus | 'all'>('all');
  const [dialog, setDialog] = useState<'deactivate' | 'delete' | null>(null);
  const { data: branches } = useBranches();
  const card = data?.doctors.find((d) => d.doctor.id === id);
  const { data: publishedBundle } = usePublishedIndoorMap(card?.doctor.branch_id || undefined);
  const { data: assignments } = useDoctorLocationAssignments(card?.doctor.id);

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={3} />;
  if (!card) {
    return (
      <Screen scroll>
        <EmptyState title="Không tìm thấy bác sĩ" action={<Button title="Về danh sách" size="sm" variant="secondary" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  const { doctor, profile, specialty } = card;
  const list = data.appointments.filter((v) => v.doctor.doctor.id === id);
  const history = [...list]
    .filter((v) => status === 'all' || v.appointment.status === status)
    .sort((a, b) => slotInstant(b.slot) - slotInstant(a.slot));
  const stats = doctorStats(list, data.payments);
  const upcomingCount = upcomingByDoctor(list).get(id) ?? 0;
  const today = clinicDate();
  const nextUp = list
    .filter((v) => (v.appointment.status === 'pending' || v.appointment.status === 'confirmed') && v.slot.slot_date >= today)
    .sort((a, b) => slotInstant(a.slot) - slotInstant(b.slot))
    .slice(0, 6);
  const openAppointment = (appointmentId: string) => router.push({ pathname: '/admin/appointment/[id]', params: { id: appointmentId } });

  async function activate() {
    const r = await setActive.run(doctor.id, true);
    if (r.ok) toast({ tone: 'success', title: `Đã kích hoạt ${profile.full_name}` });
    else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
  }

  const header = (
    <View style={styles.gap}>
      <Stack.Screen options={{ title: profile.full_name }} />
      <Card style={styles.gap}>
        <View style={styles.person}>
          <View style={!doctor.is_active && styles.dim}>
            <Avatar name={profile.full_name} url={profile.avatar_url} size={64} />
          </View>
          <View style={styles.flex}>
            <ThemedText type="subtitle">{profile.full_name}</ThemedText>
            <View style={styles.wrap}>
              <Chip label={specialty?.name ?? 'Chưa có chuyên khoa'} />
              <ThemedText type="smallBold" themeColor={doctor.is_active ? 'success' : 'textTertiary'}>
                {doctor.is_active ? 'Đang hoạt động' : 'Ngừng hoạt động'}
              </ThemedText>
            </View>
          </View>
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          {doctor.room || '—'} · {doctor.years_experience} năm kinh nghiệm · {fmtVND(doctor.consultation_fee)}
        </ThemedText>
        <View style={styles.wrap}>
          <Button
            title={doctor.is_active ? 'Ngừng hoạt động' : 'Kích hoạt'}
            icon="power"
            size="sm"
            variant="secondary"
            loading={setActive.busy}
            onPress={() => (doctor.is_active ? setDialog('deactivate') : activate())}
          />
          <Button
            title="Chỉnh sửa"
            icon="create-outline"
            size="sm"
            variant="secondary"
            onPress={() => router.push({ pathname: '/admin/doctor-form', params: { id: doctor.id } })}
          />
          <Button title="Xóa" icon="trash-outline" size="sm" variant="secondary" disabled={list.length > 0} onPress={() => setDialog('delete')} />
        </View>
        {list.length > 0 ? (
          <ThemedText type="small" themeColor="textTertiary">
            Bác sĩ đã có {list.length} lịch hẹn nên không thể xóa hồ sơ. Ngừng hoạt động để giữ lịch sử và ẩn khỏi đặt lịch mới.
          </ThemedText>
        ) : null}
      </Card>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { id: 'overview', label: 'Tổng quan' },
          { id: 'slots', label: 'Khung giờ' },
          { id: 'appts', label: 'Lịch hẹn', count: list.length },
          { id: 'stats', label: 'Thống kê' },
        ]}
      />

      {tab === 'overview' ? (
        <>
          <Section title="Địa điểm làm việc (Chi nhánh → Tòa → Tầng → Phòng)">
            <DetailRow
              label="Chi nhánh"
              value={(branches ?? []).find((b) => b.id === doctor.branch_id)?.name ?? 'Chưa gắn chi nhánh'}
            />
            <DetailRow
              label="Tòa nhà"
              value={publishedBundle?.buildings.find((b) => b.id === doctor.building_id)?.name ?? 'Chưa gắn tòa nhà'}
            />
            <DetailRow
              label="Tầng"
              value={publishedBundle?.floors.find((f) => f.id === doctor.floor_id)?.name ?? 'Chưa gắn tầng'}
            />
            <DetailRow
              label="Phòng chính thức"
              value={
                publishedBundle?.objects.find((o) => o.id === doctor.room_object_id)
                  ? `${publishedBundle.objects.find((o) => o.id === doctor.room_object_id)!.code} · ${publishedBundle.objects.find((o) => o.id === doctor.room_object_id)!.name}`
                  : doctor.room || 'Chưa phân công phòng'
              }
            />
            {(assignments ?? []).filter((a) => a.status === 'active').length > 1 ? (
              <DetailRow
                label="Phòng luân phiên"
                value={(assignments ?? [])
                  .filter((a) => a.status === 'active' && !a.is_primary)
                  .map((a) => `${a.room_code}${a.schedule_note ? ` (${a.schedule_note})` : ''}`)
                  .join(', ')}
              />
            ) : null}
          </Section>
          <Section title="Giới thiệu">
            <ThemedText themeColor="textSecondary">{doctor.bio || 'Chưa có giới thiệu.'}</ThemedText>
            <DetailRow label="Email" value={profile.email || '—'} />
            <DetailRow label="Số điện thoại" value={profile.phone || '—'} />
            <DetailRow label="Lịch hẹn sắp tới" value={String(upcomingCount)} />
            <DetailRow label="Ngày tham gia" value={fmtDateTime(doctor.created_at)} />
          </Section>
          <Section title="Lịch sắp tới">
            {nextUp.length ? (
              nextUp.map((v) => (
                <Card key={v.appointment.id} onPress={() => openAppointment(v.appointment.id)} style={styles.upcoming}>
                  <View style={styles.time}>
                    <ThemedText type="smallBold">{timeLabel(v.slot.start_time)}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {fmtShortDate(v.slot.slot_date)}
                    </ThemedText>
                  </View>
                  <ThemedText type="small" numberOfLines={1} style={styles.flex}>
                    {v.patient.full_name}
                  </ThemedText>
                  <StatusBadge status={v.appointment.status} />
                </Card>
              ))
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                Không có lịch sắp tới.
              </ThemedText>
            )}
          </Section>
        </>
      ) : null}

      {tab === 'slots' ? (
        <SlotBoard
          slots={data.slots.filter((s) => s.doctor_id === id)}
          appointments={list}
          allowPastDelete
          onOpenAppointment={openAppointment}
          info={(m) => toast({ tone: 'info', title: 'Khung giờ bị khóa', description: m })}
          onDelete={async (ids) => {
            const r = await deleteSlots.run(ids);
            if (!r.ok) {
              toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
              return false;
            }
            toast({
              tone: 'success',
              title: `Đã xóa ${r.value.deleted} khung giờ`,
              description: r.value.skipped ? `${r.value.skipped} khung giờ bị khóa được giữ lại.` : undefined,
            });
            return true;
          }}
          actions={
            <Button
              title="Tạo khung giờ"
              icon="add"
              size="sm"
              onPress={() => router.push({ pathname: '/admin/slot-generator', params: { doctorId: id } })}
            />
          }
        />
      ) : null}

      {tab === 'stats' ? (
        <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
          <StatCard label="Lượt hoàn thành" value={stats.counts.completed} icon="checkmark-circle-outline" tone="success" hint={`${fmtPct(stats.completionRate)} tổng lịch hẹn`} />
          <StatCard label="Lượt hủy" value={stats.counts.cancelled} icon="close-circle-outline" tone="danger" hint={`Tỷ lệ hủy ${fmtPct(stats.cancelRate)}`} />
          <StatCard label="Lượt vắng mặt" value={stats.counts.no_show} icon="person-remove-outline" tone="purple" hint={`${fmtPct(stats.noShowRate)} trên lượt đã đến hạn`} />
          <StatCard
            label="Thực thu"
            value={fmtVND(stats.revenue)}
            icon="wallet-outline"
            hint="khám và dịch vụ, đã trừ tiền hoàn"
          />
        </ResponsiveGrid>
      ) : null}

      {tab === 'appts' ? (
        <FilterBar
          value={status}
          onChange={setStatus}
          options={[
            { id: 'all' as const, label: 'Tất cả', count: list.length },
            ...STATUSES.map((s) => ({ id: s, label: STATUS_META[s].label, count: list.filter((v) => v.appointment.status === s).length })),
          ]}
        />
      ) : null}
    </View>
  );

  return (
    <Screen>
      <FlatList
        data={tab === 'appts' ? history : []}
        keyExtractor={(v) => v.appointment.id}
        ListHeaderComponent={header}
        contentContainerStyle={listContentStyle}
        renderItem={({ item }) => <AdminAppointmentRow view={item} show="patient" onPress={() => openAppointment(item.appointment.id)} />}
        ListEmptyComponent={tab === 'appts' ? <EmptyState title="Chưa có lịch hẹn" /> : undefined}
      />
      <ConfirmDialog
        open={dialog === 'deactivate'}
        tone="danger"
        title="Ngừng hoạt động bác sĩ"
        message={`${profile.full_name} sẽ không còn nhận lịch mới. Lịch hẹn hiện tại vẫn được giữ nguyên.`}
        confirmLabel="Ngừng hoạt động"
        loading={setActive.busy}
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          const r = await setActive.run(doctor.id, false);
          setDialog(null);
          if (r.ok) toast({ tone: 'success', title: `Đã ngừng hoạt động ${profile.full_name}` });
          else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
        }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        tone="danger"
        title="Xóa hồ sơ bác sĩ"
        message={`Xóa hồ sơ ${profile.full_name}? Tài khoản sẽ chuyển về vai trò bệnh nhân và các khung giờ của bác sĩ sẽ bị xóa.`}
        confirmLabel="Xóa bác sĩ"
        loading={remove.busy}
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          const r = await remove.run(doctor.id);
          setDialog(null);
          if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          toast({ tone: 'success', title: 'Đã xóa hồ sơ bác sĩ; tài khoản đã chuyển về bệnh nhân' });
          router.back();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  flex: { flex: 1 },
  dim: { opacity: 0.5 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.two },
  upcoming: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two },
  time: { width: 56, alignItems: 'center' },
});
