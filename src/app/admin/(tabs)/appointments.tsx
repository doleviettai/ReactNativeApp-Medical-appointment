import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, SectionList, StyleSheet, View } from 'react-native';

import { STATUSES } from '@/core/domain/analytics';
import type { AppointmentStatus, AppointmentView } from '@/core/domain/types';
import { fmtDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import {
  activeFilterCount,
  EMPTY_APPOINTMENT_FILTERS,
  filterAdminAppointments,
  sectionsByDate,
  type AdminAppointmentFilters,
  type DatePreset,
} from '@/features/admin/model/admin-selectors';
import { AdminAppointmentRow } from '@/features/admin/ui/admin-parts';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE, STATUS_META, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/checkbox';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar, StatusBadge } from '@/shared/ui/misc';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'all', label: 'Mọi ngày' },
  { id: 'today', label: 'Hôm nay' },
  { id: 'next7', label: '7 ngày tới' },
  { id: 'past7', label: '7 ngày qua' },
];
const isStatus = (v: string | undefined): v is AppointmentStatus => !!v && (STATUSES as string[]).includes(v);

/**
 * Web: /admin/appointments.
 * - Desktop (>= 1024px): Full aligned DataTable with checkbox bulk confirm & hover rows.
 * - Mobile / Tablet (< 1024px): SectionList of compact Cards grouped by visit date.
 */
export default function AdminAppointmentsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const contentStyle = useListContentStyle();
  const params = useLocalSearchParams<{ status?: string }>();
  const { data, loading, error, reload } = useAdminSnapshot();
  const confirm = useAdminAction('adminConfirm');
  const [f, setF] = useState<AdminAppointmentFilters>({
    ...EMPTY_APPOINTMENT_FILTERS,
    status: isStatus(params.status) ? params.status : 'all',
  });
  const [moreFilters, setMoreFilters] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);

  const [lastParam, setLastParam] = useState(params.status);
  if (params.status !== lastParam) {
    setLastParam(params.status);
    if (isStatus(params.status)) setF((prev) => ({ ...prev, status: params.status as AppointmentStatus }));
  }

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;

  const set = (patch: Partial<AdminAppointmentFilters>) => setF((prev) => ({ ...prev, ...patch }));
  const all = data.appointments;
  const list = filterAdminAppointments(all, f);
  const sections = sectionsByDate(list);
  const filtered = activeFilterCount(f) > 0;
  const pendingCount = all.filter((v) => v.appointment.status === 'pending').length;
  const selectedPending = [...selected].filter((id) => all.find((v) => v.appointment.id === id)?.appointment.status === 'pending');
  const doctorsForSpecialty = data.doctors.filter((d) => !f.specialtyId || d.doctor.specialty_id === f.specialtyId);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const header = (
    <View style={styles.header}>
      <View style={styles.between}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
          <ThemedText type="smallBold">{all.length}</ThemedText> lịch hẹn ·{' '}
          <ThemedText type="smallBold" themeColor="warning">
            {pendingCount}
          </ThemedText>{' '}
          chờ duyệt
        </ThemedText>
        <Button title="Tạo lịch hẹn" icon="add" size="sm" onPress={() => router.push('/admin/appointment-new')} />
      </View>
      <TextField
        icon="search-outline"
        placeholder="Tên, SĐT hoặc mã #"
        value={f.query}
        onChangeText={(query) => set({ query })}
        autoCorrect={false}
        returnKeyType="search"
      />
      <FilterBar
        value={f.status}
        onChange={(status) => set({ status })}
        options={[
          { id: 'all' as const, label: 'Tất cả', count: all.length },
          ...STATUSES.map((s) => ({ id: s, label: STATUS_META[s].label, count: all.filter((v) => v.appointment.status === s).length })),
        ]}
      />
      <View style={styles.wrap}>
        {PRESETS.map((p) => (
          <FilterChip key={p.id} label={p.label} selected={f.preset === p.id} onPress={() => set({ preset: p.id })} />
        ))}
        <Button
          title={moreFilters ? 'Ẩn bộ lọc' : 'Chuyên khoa / Bác sĩ'}
          icon="options-outline"
          size="sm"
          variant="ghost"
          onPress={() => setMoreFilters((v) => !v)}
        />
      </View>
      {moreFilters ? (
        <View style={styles.row}>
          <View style={styles.flex}>
            <SelectField
              label="Chuyên khoa"
              value={f.specialtyId}
              onChange={(v) => set({ specialtyId: v === '__all' ? '' : v, doctorId: '' })}
              placeholder="Tất cả"
              options={[{ value: '__all', label: 'Tất cả' }, ...data.specialties.map((s) => ({ value: s.id, label: s.name }))]}
            />
          </View>
          <View style={styles.flex}>
            <SelectField
              label="Bác sĩ"
              value={f.doctorId}
              onChange={(v) => set({ doctorId: v === '__all' ? '' : v })}
              placeholder="Tất cả"
              searchable
              options={[
                { value: '__all', label: 'Tất cả' },
                ...doctorsForSpecialty.map((d) => ({ value: d.doctor.id, label: d.profile.full_name, description: d.specialty?.name })),
              ]}
            />
          </View>
        </View>
      ) : null}
      {filtered ? (
        <View style={styles.between}>
          <ThemedText type="small" themeColor="textSecondary">
            {list.length} kết quả
          </ThemedText>
          <Button title="Xóa bộ lọc" size="sm" variant="ghost" onPress={() => setF(EMPTY_APPOINTMENT_FILTERS)} />
        </View>
      ) : null}
      {selected.size ? (
        <View style={[styles.bulk, { backgroundColor: theme.primarySoft }]}>
          <ThemedText type="smallBold" style={styles.flex}>
            {selected.size} đã chọn
          </ThemedText>
          <Button title="Bỏ chọn" size="sm" variant="ghost" onPress={() => setSelected(new Set())} />
          <Button
            title={`Xác nhận ${selectedPending.length}`}
            icon="checkmark-done"
            size="sm"
            variant="success"
            disabled={!selectedPending.length}
            onPress={() => setConfirming(true)}
          />
        </View>
      ) : (
        <ThemedText type="small" themeColor="textTertiary">
          Đánh dấu ô vuông ở lịch “Chờ duyệt” để xác nhận hàng loạt.
        </ThemedText>
      )}
    </View>
  );

  const emptyEl = (
    <EmptyState
      icon="search-outline"
      title={filtered ? 'Không tìm thấy lịch hẹn' : 'Chưa có lịch hẹn'}
      description={filtered ? 'Thử đổi từ khóa hoặc bộ lọc.' : 'Tạo lịch hẹn đầu tiên cho bệnh nhân.'}
      action={
        filtered ? (
          <Button title="Xóa bộ lọc" variant="secondary" size="sm" onPress={() => setF(EMPTY_APPOINTMENT_FILTERS)} />
        ) : (
          <Button title="Tạo lịch hẹn" size="sm" onPress={() => router.push('/admin/appointment-new')} />
        )
      }
    />
  );

  const tableColumns: DataTableColumn<AppointmentView>[] = [
    {
      key: 'select',
      header: '',
      width: 48,
      align: 'center',
      render: (item) =>
        item.appointment.status === 'pending' ? (
          <Checkbox
            checked={selected.has(item.appointment.id)}
            onChange={() => toggle(item.appointment.id)}
            accessibilityLabel={`Chọn lịch #${item.appointment.id}`}
          />
        ) : null,
    },
    {
      key: 'id',
      header: 'Mã',
      width: 84,
      render: (item) => (
        <ThemedText type="smallBold" themeColor="textSecondary">
          #{item.appointment.id}
        </ThemedText>
      ),
    },
    {
      key: 'schedule',
      header: 'Ngày & Giờ khám',
      flex: 1.1,
      render: (item) => (
        <View>
          <ThemedText type="smallBold">{fmtDate(item.slot.slot_date)}</ThemedText>
          <ThemedText type="caption" themeColor="primary">
            {timeLabel(item.slot.start_time)} – {timeLabel(item.slot.end_time)}
          </ThemedText>
        </View>
      ),
    },
    {
      key: 'patient',
      header: 'Bệnh nhân',
      flex: 1.3,
      render: (item) => (
        <View>
          <ThemedText type="smallBold" numberOfLines={1}>
            {item.patient.full_name}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {item.patient.phone || item.patient.email || '—'}
          </ThemedText>
        </View>
      ),
    },
    {
      key: 'doctor',
      header: 'Bác sĩ & Chuyên khoa',
      flex: 1.3,
      render: (item) => (
        <View>
          <ThemedText type="smallBold" numberOfLines={1}>
            {item.doctor.profile.full_name}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {item.doctor.specialty?.name ?? '—'}
          </ThemedText>
        </View>
      ),
    },
    {
      key: 'status',
      header: 'Trạng thái',
      width: 140,
      render: (item) => <StatusBadge status={item.appointment.status} />,
    },
  ];

  return (
    <Screen>
      {isDesktop ? (
        <ScrollView
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}>
          {header}
          <DataTable
            data={list}
            columns={tableColumns}
            keyExtractor={(v) => v.appointment.id}
            onRowPress={(item) => router.push({ pathname: '/admin/appointment/[id]', params: { id: item.appointment.id } })}
            empty={emptyEl}
          />
        </ScrollView>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(v) => v.appointment.id}
          ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[styles.content, { paddingHorizontal: contentStyle.paddingHorizontal }]}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
          renderSectionHeader={({ section }) => (
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.sectionHead}>
              {WEEKDAY_LONG[weekdayOf(section.date)]}, {fmtDate(section.date)} · {section.data.length} lịch
            </ThemedText>
          )}
          renderItem={({ item }) => (
            <View style={styles.item}>
              <AdminAppointmentRow
                view={item}
                onPress={() => router.push({ pathname: '/admin/appointment/[id]', params: { id: item.appointment.id } })}
                selected={selected.has(item.appointment.id)}
                onToggleSelect={item.appointment.status === 'pending' ? () => toggle(item.appointment.id) : undefined}
              />
            </View>
          )}
          ListEmptyComponent={emptyEl}
        />
      )}

      <ConfirmDialog
        open={confirming}
        title="Xác nhận hàng loạt"
        message={`Bạn sắp xác nhận ${selectedPending.length} lịch hẹn đang chờ duyệt. Bệnh nhân sẽ thấy trạng thái “Đã xác nhận”.`}
        confirmLabel={`Xác nhận ${selectedPending.length} lịch hẹn`}
        tone="success"
        loading={confirm.busy}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          const r = await confirm.run(selectedPending);
          setConfirming(false);
          if (r.ok) {
            toast({ tone: 'success', title: `Đã xác nhận ${r.value} lịch hẹn` });
            setSelected(new Set());
          } else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md, marginBottom: Spacing.sm },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  row: { flexDirection: 'row', gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, alignItems: 'center' },
  flex: { flex: 1 },
  bulk: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, borderRadius: Radius.md, padding: Spacing.sm },
  content: { paddingTop: Spacing.lg, paddingBottom: Spacing.xxxl },
  sectionHead: { marginTop: Spacing.lg },
  item: { marginTop: Spacing.sm },
});
