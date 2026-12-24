import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Linking, StyleSheet, View } from 'react-native';

import { fmtVND } from '@/core/utils/format';
import { useDoctor } from '@/features/patient/hooks/use-patient';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { InfoBox, InfoRow } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Doctor detail (web: modal on /client/doctors — a full screen on mobile). */
export default function DoctorDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, error, reload } = useDoctor(id);

  if (loading && !data) {
    return (
      <Screen scroll>
        <SkeletonList count={3} height={120} />
      </Screen>
    );
  }
  if (error || !data) {
    return (
      <Screen scroll>
        <ErrorState onRetry={reload} description="Không tìm thấy thông tin bác sĩ." />
      </Screen>
    );
  }

  const { doctor, profile, specialty } = data;
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: profile.full_name }} />
      <Card style={styles.header}>
        <Avatar name={profile.full_name} url={profile.avatar_url} size={64} />
        <View style={styles.flex}>
          <ThemedText type="subtitle">{profile.full_name}</ThemedText>
          {specialty ? <Chip label={specialty.name} /> : null}
          {profile.phone ? (
            <ThemedText type="link" onPress={() => Linking.openURL('tel:' + profile.phone)}>
              <Icon name="call-outline" size={12} color="primary" /> {profile.phone}
            </ThemedText>
          ) : null}
        </View>
      </Card>

      <View style={styles.stats}>
        <View style={[styles.stat, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <ThemedText type="small" themeColor="textSecondary">
            Kinh nghiệm công tác
          </ThemedText>
          <ThemedText type="subtitle">{doctor.years_experience} năm</ThemedText>
        </View>
        <View style={[styles.stat, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <ThemedText type="small" themeColor="textSecondary">
            Phí khám tư vấn
          </ThemedText>
          <ThemedText type="subtitle" themeColor="success">
            {fmtVND(doctor.consultation_fee)}
          </ThemedText>
        </View>
      </View>

      {doctor.room ? (
        <InfoBox>
          <InfoRow icon="location-outline" label="Phòng làm việc:" value={doctor.room} />
        </InfoBox>
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="heading">Tiểu sử & Chuyên môn</ThemedText>
        <ThemedText themeColor="textSecondary">{doctor.bio || 'Bác sĩ chưa cập nhật thông tin tiểu sử chi tiết.'}</ThemedText>
      </Card>

      <Button
        title="Đặt lịch với Bác sĩ này"
        size="lg"
        icon="calendar"
        fullWidth
        onPress={() => router.navigate({ pathname: '/client/booking', params: { doctorId: doctor.id } })}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 4 },
  gap: { gap: Spacing.two },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  stats: { flexDirection: 'row', gap: Spacing.three },
  stat: { flex: 1, borderWidth: 1, borderRadius: Radius.md, padding: Spacing.three - 4, gap: 2 },
});
