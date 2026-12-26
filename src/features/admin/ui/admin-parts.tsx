import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { isHeld } from '@/core/domain/payment-rules';
import type { AppointmentView, DoctorCard, Profile } from '@/core/domain/types';
import { ageOf, fmtDate, fmtVND, timeLabel } from '@/core/utils/format';
import { CANCEL_REASONS, GENDER_LABEL } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Icon } from '@/shared/ui/icon';
import { StatusBadge } from '@/shared/ui/misc';
import { PaymentBadge } from '@/shared/ui/payment-badge';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

import type { PatientStat } from '../model/admin-selectors';
import { NO_SHOW_RISK } from '../model/admin-selectors';

/** Appointment card for admin lists (web: DataTable row / mobileCard of AppointmentsPage). */
export function AdminAppointmentRow({
  view,
  onPress,
  selected,
  onToggleSelect,
  actions,
  show = 'both',
}: {
  view: AppointmentView;
  onPress: () => void;
  /** Bulk-select checkbox state (only shown when `onToggleSelect` is set). */
  selected?: boolean;
  onToggleSelect?: () => void;
  actions?: ReactNode;
  /** Which party to show (detail pages already know one of them). */
  show?: 'both' | 'patient' | 'doctor';
}) {
  const theme = useTheme();
  const { appointment: a, slot, patient, doctor } = view;
  return (
    <Card
      onPress={onPress}
      style={styles.row}
      accessibilityLabel={`Lịch hẹn ${a.id} của ${patient.full_name}`}
      leading={
        onToggleSelect ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: !!selected }}
            accessibilityLabel={`Chọn lịch hẹn ${a.id}`}
            hitSlop={10}
            onPress={onToggleSelect}
            style={[
              styles.check,
              { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primary : theme.surface },
            ]}>
            {selected ? <Icon name="checkmark" size={14} color="onPrimary" /> : null}
          </Pressable>
        ) : null
      }
      footer={actions ? <View style={styles.actions}>{actions}</View> : null}>
      <View style={styles.between}>
        <View style={styles.inline}>
          <ThemedText type="smallBold" themeColor="primary">
            #{a.id}
          </ThemedText>
          <ThemedText type="smallBold">
            {fmtDate(slot.slot_date)} · {timeLabel(slot.start_time)}–{timeLabel(slot.end_time)}
          </ThemedText>
        </View>
        <StatusBadge status={a.status} />
      </View>
      {isHeld(a) ? <PaymentBadge appointment={a} /> : null}
      {show !== 'doctor' ? (
        <View style={styles.person}>
          <Avatar name={patient.full_name} url={patient.avatar_url} size={36} />
          <View style={styles.flex}>
            <ThemedText type="smallBold" numberOfLines={1}>
              {patient.full_name}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {patient.phone || 'Chưa có số điện thoại'}
            </ThemedText>
          </View>
        </View>
      ) : null}
      {show !== 'patient' ? (
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {doctor.profile.full_name} · {doctor.specialty?.name ?? '—'} · {doctor.doctor.room || '—'}
        </ThemedText>
      ) : null}
      {a.reason ? (
        <ThemedText type="small" themeColor="textTertiary" numberOfLines={1}>
          {a.reason}
        </ThemedText>
      ) : null}
    </Card>
  );
}

/** Doctor card with quick active switch (web: Doctors card view). */
export function AdminDoctorCard({
  card,
  upcoming,
  onPress,
  onToggleActive,
}: {
  card: DoctorCard;
  upcoming: number;
  onPress: () => void;
  onToggleActive: (active: boolean) => void;
}) {
  const theme = useTheme();
  const { doctor, profile, specialty } = card;
  return (
    <Card
      onPress={onPress}
      style={[styles.row, !doctor.is_active && { backgroundColor: theme.backgroundElement }]}
      accessibilityLabel={profile.full_name}
      footer={
        <View style={styles.between}>
          <ThemedText type="small" themeColor="textSecondary">
            {doctor.is_active ? 'Đang hoạt động' : 'Ngừng hoạt động'}
          </ThemedText>
          <Switch
            accessibilityLabel={`Đang hoạt động: ${profile.full_name}`}
            value={doctor.is_active}
            onValueChange={onToggleActive}
            trackColor={{ true: theme.success, false: theme.backgroundSelected }}
          />
        </View>
      }>
      <View style={styles.person}>
        <View style={!doctor.is_active && styles.dim}>
          <Avatar name={profile.full_name} url={profile.avatar_url} size={52} />
        </View>
        <View style={styles.flex}>
          <ThemedText type="heading" numberOfLines={1}>
            {profile.full_name}
          </ThemedText>
          <Chip label={specialty?.name ?? 'Chưa có chuyên khoa'} />
        </View>
      </View>
      <View style={[styles.stats, { borderColor: theme.border }]}>
        {[
          ['Phòng', doctor.room || '—'],
          ['Kinh nghiệm', `${doctor.years_experience} năm`],
          ['Sắp tới', String(upcoming)],
        ].map(([label, value], i) => (
          <View key={label} style={styles.stat}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.tiny}>
              {label}
            </ThemedText>
            <ThemedText type="smallBold" themeColor={i === 2 ? 'primary' : 'text'}>
              {value}
            </ThemedText>
          </View>
        ))}
      </View>
      <View style={[styles.fee, { backgroundColor: theme.backgroundElement }]}>
        <ThemedText type="small" themeColor="textSecondary">
          Phí khám
        </ThemedText>
        <ThemedText type="smallBold">{fmtVND(doctor.consultation_fee)}</ThemedText>
      </View>
    </Card>
  );
}

/** Patient list card (web: Patients DataTable mobileCard). */
export function PatientRow({ patient, stat, onPress }: { patient: Profile; stat: PatientStat; onPress: () => void }) {
  const age = ageOf(patient.date_of_birth);
  return (
    <Card onPress={onPress} style={styles.row} accessibilityLabel={patient.full_name}>
      <View style={styles.person}>
        <Avatar name={patient.full_name} url={patient.avatar_url} size={42} />
        <View style={styles.flex}>
          <ThemedText type="smallBold" numberOfLines={1}>
            {patient.full_name}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {patient.phone || '—'}
            {patient.email ? ` · ${patient.email}` : ''}
          </ThemedText>
        </View>
        {stat.noShow >= NO_SHOW_RISK ? <NoShowBadge count={stat.noShow} /> : null}
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        {GENDER_LABEL[patient.gender]}
        {age !== null ? ` · ${age} tuổi` : ''} · <ThemedText type="smallBold">{stat.count}</ThemedText> lịch hẹn · Gần nhất{' '}
        {fmtDate(stat.last)}
      </ThemedText>
    </Card>
  );
}

export function NoShowBadge({ count }: { count: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.badge, { backgroundColor: theme.purpleSoft }]}>
      <Icon name="warning-outline" size={13} color="purple" />
      <ThemedText type="smallBold" themeColor="purple" style={styles.tiny}>
        {count} lần vắng
      </ThemedText>
    </View>
  );
}

/** Pressable person summary used in the appointment detail (web: drawer patient/doctor buttons). */
export function PersonLink({
  name,
  url,
  lines,
  onPress,
}: {
  name: string;
  url?: string;
  lines: string[];
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Mở hồ sơ ${name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.link, { borderColor: theme.border, backgroundColor: pressed ? theme.backgroundElement : theme.surface }]}>
      <Avatar name={name} url={url} size={44} />
      <View style={styles.flex}>
        <ThemedText type="smallBold">{name}</ThemedText>
        {lines.map((l) => (
          <ThemedText key={l} type="small" themeColor="textSecondary" numberOfLines={1}>
            {l}
          </ThemedText>
        ))}
      </View>
      <Icon name="chevron-forward" size={18} color="textTertiary" />
    </Pressable>
  );
}

/** Cancel with a required reason chosen from presets or typed (web: admin CancelDialog). */
export function CancelDialog({
  view,
  busy,
  onClose,
  onConfirm,
}: {
  view: AppointmentView | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [preset, setPreset] = useState('');
  const [other, setOther] = useState('');
  const reason = preset === '__other' ? other.trim() : preset;
  const close = () => {
    setPreset('');
    setOther('');
    onClose();
  };
  return (
    <ConfirmDialog
      open={!!view}
      tone="danger"
      title={`Hủy lịch hẹn #${view?.appointment.id ?? ''}`}
      message={
        view
          ? `Lịch của ${view.patient.full_name} lúc ${timeLabel(view.slot.start_time)} ${fmtDate(view.slot.slot_date)} sẽ bị hủy và khung giờ được giải phóng.`
          : ''
      }
      confirmLabel="Hủy lịch hẹn"
      cancelLabel="Quay lại"
      loading={busy}
      confirmDisabled={!reason}
      onClose={close}
      onConfirm={() => {
        onConfirm(reason);
        setPreset('');
        setOther('');
      }}>
      <SelectField
        label="Lý do hủy"
        required
        value={preset}
        onChange={setPreset}
        placeholder="Chọn lý do…"
        options={[...CANCEL_REASONS.map((r) => ({ value: r, label: r })), { value: '__other', label: 'Khác (nhập lý do)' }]}
      />
      {preset === '__other' ? (
        <TextField multiline placeholder="Nhập lý do hủy…" value={other} onChangeText={setOther} maxLength={1000} />
      ) : null}
    </ConfirmDialog>
  );
}

/** Card with a heading row and optional right action. */
export function Section({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card style={styles.section}>
      <View style={styles.between}>
        <View style={styles.flex}>
          <ThemedText type="heading">{title}</ThemedText>
          {subtitle ? (
            <ThemedText type="small" themeColor="textSecondary">
              {subtitle}
            </ThemedText>
          ) : null}
        </View>
        {action}
      </View>
      {children}
    </Card>
  );
}

/** Label/value line (web drawer `Row`). */
export function DetailRow({ label, value, tone }: { label: string; value: string; tone?: 'danger' | 'muted' }) {
  return (
    <View style={styles.detail}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.detailLabel}>
        {label}
      </ThemedText>
      <ThemedText type="smallBold" themeColor={tone === 'danger' ? 'danger' : tone === 'muted' ? 'textTertiary' : 'text'} style={styles.flex}>
        {value}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexShrink: 1, flexWrap: 'wrap' },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.two },
  dim: { opacity: 0.5 },
  stats: { flexDirection: 'row', borderTopWidth: 1, paddingTop: Spacing.two },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  tiny: { fontSize: 11, lineHeight: 15 },
  fee: { flexDirection: 'row', justifyContent: 'space-between', borderRadius: Radius.sm, paddingHorizontal: Spacing.three - 4, paddingVertical: Spacing.two },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: Radius.full, paddingHorizontal: Spacing.two, paddingVertical: 2 },
  link: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, borderWidth: 1, borderRadius: Radius.md, padding: Spacing.three - 4 },
  section: { gap: Spacing.three - 4 },
  detail: { flexDirection: 'row', gap: Spacing.three - 4, paddingVertical: 6 },
  detailLabel: { width: 120 },
});
