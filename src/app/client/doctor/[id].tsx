import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { fmtVND } from '@/core/utils/format';
import { useDoctor, useDoctorsAvailability } from '@/features/patient/hooks/use-patient';
import { Radius, Spacing, statusPalette } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { InfoBox, InfoRow } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Doctor detail (web: modal on /client/doctors — a full screen on mobile). */
export default function DoctorDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, error, reload } = useDoctor(id);
  const doctorIds = useMemo(() => (id ? [id] : []), [id]);
  const availabilityMap = useDoctorsAvailability(doctorIds);
  const availability = id ? availabilityMap.data?.[id] : undefined;

  if (loading && !data) {
    return (
      <Screen scroll narrow>
        <SkeletonList count={3} height={120} />
      </Screen>
    );
  }
  if (error || !data) {
    return (
      <Screen scroll narrow>
        <ErrorState onRetry={reload} description="Không tìm thấy thông tin bác sĩ." />
      </Screen>
    );
  }

  const { doctor, profile, specialty } = data;
  const availConfig = availability
    ? availability.status === 'today'
      ? { tone: 'success' as const, label: `Còn ${availability.todayCount} khung giờ hôm nay` }
      : availability.status === 'tomorrow'
        ? { tone: 'info' as const, label: `Còn ${availability.tomorrowCount} khung giờ ngày mai` }
        : { tone: 'neutral' as const, label: 'Xem lịch trống các ngày tới' }
    : null;
  const availPalette = availConfig ? statusPalette(theme, availConfig.tone) : null;

  return (
    <Screen scroll narrow>
      <Stack.Screen options={{ title: profile.full_name }} />

      <Card style={styles.header}>
        <Avatar name={profile.full_name} url={profile.avatar_url} size={68} />
        <View style={styles.headerBody}>
          <ThemedText type="subtitle">{profile.full_name}</ThemedText>
          <View style={styles.badges}>
            {specialty ? <Chip label={specialty.name} /> : null}
            {availConfig && availPalette ? (
              <View style={[styles.availPill, { backgroundColor: availPalette.bg }]}>
                <View style={[styles.availDot, { backgroundColor: availPalette.dot }]} />
                <ThemedText type="caption" style={[styles.availText, { color: availPalette.text }]}>
                  {availConfig.label}
                </ThemedText>
              </View>
            ) : null}
          </View>
          {profile.phone ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Gọi ${profile.phone}`}
              onPress={() => Linking.openURL('tel:' + profile.phone)}
              hitSlop={8}
              style={styles.phoneRow}>
              <Icon name="call-outline" size={15} color="primary" />
              <ThemedText type="link" selectable>
                {profile.phone}
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
      </Card>

      <View style={styles.stats}>
        <View style={[styles.stat, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <ThemedText type="caption" themeColor="textSecondary">
            Kinh nghiệm công tác
          </ThemedText>
          <ThemedText type="subtitle" style={styles.tabular}>
            {doctor.years_experience} năm
          </ThemedText>
        </View>
        <View style={[styles.stat, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <ThemedText type="caption" themeColor="textSecondary">
            Phí khám tư vấn
          </ThemedText>
          <ThemedText type="subtitle" themeColor="primary" style={styles.tabular}>
            {fmtVND(doctor.consultation_fee)}
          </ThemedText>
        </View>
      </View>

      {doctor.room ? (
        <InfoBox>
          <InfoRow icon="location-outline" label="Phòng làm việc" value={doctor.room} />
        </InfoBox>
      ) : null}

      <Card style={styles.bioCard}>
        <ThemedText type="heading">Tiểu sử & chuyên môn</ThemedText>
        <ThemedText themeColor="textSecondary">
          {doctor.bio || 'Bác sĩ chưa cập nhật thông tin tiểu sử chi tiết.'}
        </ThemedText>
      </Card>

      {doctor.is_active ? (
        <Button
          title="Đặt lịch với bác sĩ này"
          size="lg"
          icon="calendar"
          fullWidth
          onPress={() => router.navigate({ pathname: '/client/booking', params: { doctorId: doctor.id } })}
        />
      ) : (
        <Notice tone="warning">Bác sĩ hiện tạm ngừng nhận lịch khám mới. Vui lòng chọn bác sĩ khác.</Notice>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  headerBody: { flex: 1, gap: Spacing.xs + 2 },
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
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 2 },
  stats: { flexDirection: 'row', gap: Spacing.md },
  stat: {
    flex: 1,
    borderWidth: 1,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    padding: Spacing.lg,
    gap: Spacing.xs,
  },
  tabular: { fontVariant: ['tabular-nums'] },
  bioCard: { gap: Spacing.sm },
});
