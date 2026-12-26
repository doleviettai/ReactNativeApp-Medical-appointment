import { useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';

import type { Profile, Role } from '@/core/domain/types';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { filterAccounts } from '@/features/admin/model/admin-selectors';
import { parseMoney } from '@/features/admin/model/forms';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE, ROLE_LABEL } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing, type StatusTone } from '@/shared/theme/theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip, FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const ROLES: Role[] = ['patient', 'doctor', 'admin'];

/** Web: /admin/accounts — role management with the doctor details needed for promotion. */
export default function AdminAccountsScreen() {
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const contentStyle = useListContentStyle();
  const { user } = useSession();
  const { data, error, reload } = useAdminSnapshot();
  const setRole = useAdminAction('adminSetUserRole');
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<Role | 'all'>('all');
  const [editing, setEditing] = useState<Profile | null>(null);
  const [nextRole, setNextRole] = useState<Role>('patient');
  const [doctor, setDoctor] = useState({ specialty: '', room: '', fee: '' });

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const rows = filterAccounts(data.profiles, { query, role: roleFilter });
  const fee = parseMoney(doctor.fee);
  const doctorReady = nextRole !== 'doctor' || (!!doctor.specialty && !!doctor.room.trim() && Number.isFinite(fee) && fee >= 1000);

  function open(p: Profile) {
    setEditing(p);
    setNextRole(p.role);
    setDoctor({ specialty: '', room: '', fee: '' });
  }

  const roleTone = (role: Role): StatusTone => (role === 'admin' ? 'purple' : role === 'doctor' ? 'success' : 'info');

  const header = (
    <View style={styles.header}>
      <PageHeader
        titleInBar
        title="Tài khoản & Vai trò"
        subtitle="Quản lý quyền truy cập hệ thống ClinicCare."
      />
      <TextField icon="search-outline" placeholder="Tìm theo tên hoặc email" value={query} onChangeText={setQuery} autoCapitalize="none" />
      <FilterBar
        value={roleFilter}
        onChange={setRoleFilter}
        options={[
          { id: 'all' as const, label: 'Tất cả', count: data.profiles.length },
          ...ROLES.map((r) => ({ id: r, label: ROLE_LABEL[r], count: data.profiles.filter((p) => p.role === r).length })),
        ]}
      />
    </View>
  );

  const tableColumns: DataTableColumn<Profile>[] = [
    {
      key: 'user',
      header: 'Người dùng',
      flex: 1.4,
      render: (item) => {
        const self = item.id === user?.id;
        return (
          <View style={styles.personCell}>
            <Avatar name={item.full_name || item.email} url={item.avatar_url} size={36} />
            <ThemedText type="smallBold" numberOfLines={1} style={styles.flex}>
              {item.full_name || 'Chưa cập nhật'}
              {self ? ' (bạn)' : ''}
            </ThemedText>
          </View>
        );
      },
    },
    {
      key: 'email',
      header: 'Email',
      flex: 1.4,
      render: (item) => (
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {item.email || 'Không có email'}
        </ThemedText>
      ),
    },
    {
      key: 'role',
      header: 'Vai trò',
      width: 132,
      render: (item) => <Chip label={ROLE_LABEL[item.role]} tone={roleTone(item.role)} />,
    },
    {
      key: 'action',
      header: 'Thao tác',
      width: 132,
      align: 'right',
      render: (item) => (
        <Button
          title="Đổi vai trò"
          size="sm"
          variant="secondary"
          disabled={item.id === user?.id || !item.email}
          onPress={() => open(item)}
        />
      ),
    },
  ];

  const emptyEl = <EmptyState icon="search-outline" title="Không có tài khoản phù hợp." />;

  return (
    <Screen>
      {isDesktop ? (
        <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
          {header}
          <DataTable data={rows} columns={tableColumns} keyExtractor={(p) => p.id} empty={emptyEl} />
        </ScrollView>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(p) => p.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={header}
          renderItem={({ item }) => {
            const self = item.id === user?.id;
            return (
              <Card style={styles.row}>
                <Avatar name={item.full_name || item.email} url={item.avatar_url} size={40} />
                <View style={styles.flex}>
                  <ThemedText type="smallBold" numberOfLines={1}>
                    {item.full_name || 'Chưa cập nhật'}
                    {self ? ' (bạn)' : ''}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {item.email || 'Không có email'}
                  </ThemedText>
                  <View style={styles.roleWrap}>
                    <Chip label={ROLE_LABEL[item.role]} tone={roleTone(item.role)} />
                  </View>
                </View>
                <Button title="Đổi vai trò" size="sm" variant="secondary" disabled={self || !item.email} onPress={() => open(item)} />
              </Card>
            );
          }}
          ListEmptyComponent={emptyEl}
        />
      )}

      <ConfirmDialog
        open={!!editing}
        title={`Đổi vai trò · ${editing?.full_name ?? ''}`}
        confirmLabel="Xác nhận đổi quyền"
        loading={setRole.busy}
        confirmDisabled={!editing || nextRole === editing.role || !doctorReady}
        onClose={() => setEditing(null)}
        onConfirm={async () => {
          const target = editing;
          if (!target) return;
          const r = await setRole.run(
            target.id,
            nextRole,
            nextRole === 'doctor' ? { specialty_id: doctor.specialty, room: doctor.room, consultation_fee: fee } : undefined,
          );
          if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          toast({ tone: 'success', title: 'Đã cập nhật quyền truy cập trên hệ thống.' });
          setEditing(null);
        }}>
        <View style={styles.roles}>
          {ROLES.map((r) => (
            <FilterChip key={r} label={ROLE_LABEL[r]} selected={nextRole === r} onPress={() => setNextRole(r)} />
          ))}
        </View>
        {nextRole === 'doctor' && editing?.role !== 'doctor' ? (
          <>
            <ThemedText type="small" themeColor="textSecondary">
              Tài khoản sẽ được chuyển thành bác sĩ và tạo hồ sơ hành nghề; số năm kinh nghiệm ban đầu là 0.
            </ThemedText>
            <SelectField
              label="Chuyên khoa"
              required
              value={doctor.specialty}
              onChange={(specialty) => setDoctor({ ...doctor, specialty })}
              options={data.specialties.map((s) => ({ value: s.id, label: s.name }))}
            />
            <TextField label="Phòng khám" required value={doctor.room} onChangeText={(room) => setDoctor({ ...doctor, room })} maxLength={100} />
            <TextField label="Phí khám (VND)" required keyboardType="number-pad" value={doctor.fee} onChangeText={(v) => setDoctor({ ...doctor, fee: v })} />
          </>
        ) : null}
        {editing?.role === 'doctor' && nextRole !== 'doctor' ? (
          <Notice tone="warning">
            Hồ sơ bác sĩ và khung giờ sẽ bị xóa. Tài khoản có lịch hẹn không thể hạ vai trò; hãy dùng “Ngừng hoạt động” để giữ lịch sử.
          </Notice>
        ) : null}
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  personCell: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1, minWidth: 0, gap: 2 },
  roleWrap: { marginTop: Spacing.xs },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
