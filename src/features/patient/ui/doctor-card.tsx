import { StyleSheet, View } from 'react-native';

import type { DoctorCard as DoctorCardData } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import type { DoctorAvailability } from '@/features/patient/hooks/use-patient';
import { Radius, Spacing, statusPalette } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

const DEFAULT_BIO = 'Bác sĩ chuyên khoa giàu kinh nghiệm, tận tâm trong khám và tư vấn điều trị.';

function AvailabilityPill({ availability }: { availability?: DoctorAvailability }) {
  const theme = useTheme();
  if (!availability) return null;
  const config =
    availability.status === 'today'
      ? { tone: 'success' as const, label: `Còn ${availability.todayCount} lịch hôm nay` }
      : availability.status === 'tomorrow'
        ? { tone: 'info' as const, label: `Còn ${availability.tomorrowCount} lịch ngày mai` }
        : { tone: 'neutral' as const, label: 'Xem lịch các ngày khác' };
  const palette = statusPalette(theme, config.tone);
  return (
    <View style={[styles.availPill, { backgroundColor: palette.bg }]}>
      <View style={[styles.availDot, { backgroundColor: palette.dot }]} />
      <ThemedText type="caption" style={[styles.availText, { color: palette.text }]} numberOfLines={1}>
        {config.label}
      </ThemedText>
    </View>
  );
}

/** Compact, scannable doctor card in "Danh sách bác sĩ": specialty, fee, and live availability at a glance. */
export function DoctorListCard({
  card,
  availability,
  onDetail,
  onBook,
}: {
  card: DoctorCardData;
  availability?: DoctorAvailability;
  onDetail: () => void;
  onBook: () => void;
}) {
  const theme = useTheme();
  const { doctor, profile, specialty } = card;

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Avatar name={profile.full_name} url={profile.avatar_url} size={56} />
        <View style={styles.headerMeta}>
          <ThemedText type="heading" numberOfLines={1}>
            {profile.full_name}
          </ThemedText>
          <View style={styles.badges}>
            {specialty ? <Chip label={specialty.name} /> : null}
            <AvailabilityPill availability={availability} />
          </View>
        </View>
      </View>

      <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
        {doctor.bio || DEFAULT_BIO}
      </ThemedText>

      <View style={[styles.metaStrip, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
        <View style={styles.metaCell}>
          <ThemedText type="caption" themeColor="textTertiary">
            Kinh nghiệm
          </ThemedText>
          <ThemedText type="smallBold">{doctor.years_experience} năm</ThemedText>
        </View>
        {doctor.room ? (
          <View style={[styles.metaCell, styles.metaBorder, { borderLeftColor: theme.border }]}>
            <ThemedText type="caption" themeColor="textTertiary">
              Phòng khám
            </ThemedText>
            <ThemedText type="smallBold" numberOfLines={1}>
              {doctor.room}
            </ThemedText>
          </View>
        ) : null}
        <View style={[styles.metaCell, styles.metaBorder, { borderLeftColor: theme.border }]}>
          <ThemedText type="caption" themeColor="textTertiary">
            Giá khám
          </ThemedText>
          <ThemedText type="smallBold" themeColor="primary" style={styles.tabular} numberOfLines={1}>
            {fmtVND(doctor.consultation_fee)}
          </ThemedText>
        </View>
      </View>

      <View style={styles.actions}>
        <Button title="Chi tiết" variant="secondary" size="md" onPress={onDetail} style={styles.detailBtn} />
        <Button title="Đặt lịch" variant="primary" size="md" icon="calendar-outline" onPress={onBook} style={styles.bookBtn} />
      </View>
    </Card>
  );
}

/** Selectable compact row used in booking step 1. */
export function DoctorOption({
  card,
  availability,
  selected,
  onPress,
}: {
  card: DoctorCardData;
  availability?: DoctorAvailability;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { doctor, profile, specialty } = card;
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`${profile.full_name}, ${specialty?.name ?? ''}, giá khám ${fmtVND(doctor.consultation_fee)}`}
      accessibilityState={{ selected }}
      style={[
        styles.option,
        selected && { borderColor: theme.primary, backgroundColor: theme.primarySoft, borderWidth: 1.5 },
      ]}>
      <Avatar name={profile.full_name} url={profile.avatar_url} size={52} />
      <View style={styles.optionBody}>
        <ThemedText type="heading">{profile.full_name}</ThemedText>
        <View style={styles.badges}>
          <Chip label={specialty?.name ?? 'Chuyên khoa'} />
          <AvailabilityPill availability={availability} />
        </View>
        <View style={styles.optionMetaRow}>
          <ThemedText type="small" themeColor="textSecondary">
            {doctor.years_experience} năm KN
          </ThemedText>
          <ThemedText type="small" themeColor="textTertiary">
            •
          </ThemedText>
          <ThemedText type="smallBold" themeColor="primary" style={styles.tabular} numberOfLines={1}>
            {fmtVND(doctor.consultation_fee)}
          </ThemedText>
        </View>
      </View>
      <Icon
        name={selected ? 'checkmark-circle' : 'ellipse-outline'}
        size={26}
        color={selected ? 'primary' : 'textTertiary'}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md, flex: 1 },
  header: { flexDirection: 'row', gap: Spacing.md, alignItems: 'center' },
  headerMeta: { flex: 1, gap: Spacing.xs + 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2, alignItems: 'center' },
  availPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs,
  },
  availDot: { width: 6, height: 6, borderRadius: 3 },
  availText: { fontWeight: '600' },
  metaStrip: {
    flexDirection: 'row',
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingVertical: Spacing.sm + 2,
    paddingHorizontal: Spacing.sm,
  },
  metaCell: { flex: 1, minWidth: 0, paddingHorizontal: Spacing.xs + 2, gap: 2 },
  metaBorder: { borderLeftWidth: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
  detailBtn: { flex: 1 },
  bookBtn: { flex: 1.4 },
  option: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  optionBody: { flex: 1, gap: Spacing.xs + 2 },
  optionMetaRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm - 2, flexWrap: 'wrap' },
});
