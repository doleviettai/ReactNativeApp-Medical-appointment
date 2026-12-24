import { StyleSheet, View } from 'react-native';

import type { DoctorCard as DoctorCardData } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { Icon } from '@/shared/ui/icon';
import { Divider, InfoRow } from '@/shared/ui/misc';
import { ThemedText } from '@/shared/ui/themed-text';

const DEFAULT_BIO = 'Bác sĩ chuyên khoa giàu kinh nghiệm, tận tâm và chu đáo trong khám và điều trị bệnh nhân.';

/** Doctor card in the "Danh sách Bác sĩ" list. */
export function DoctorListCard({ card, onDetail, onBook }: { card: DoctorCardData; onDetail: () => void; onBook: () => void }) {
  const { doctor, profile, specialty } = card;
  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Avatar name={profile.full_name} url={profile.avatar_url} size={54} />
        <View style={styles.flex}>
          <ThemedText type="heading" numberOfLines={1}>
            {profile.full_name}
          </ThemedText>
          {specialty ? <Chip label={specialty.name} /> : null}
        </View>
      </View>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
        {doctor.bio || DEFAULT_BIO}
      </ThemedText>
      <Divider />
      <View style={styles.rows}>
        <InfoRow icon="ribbon-outline" iconColor="warning" label="Kinh nghiệm:" value={`${doctor.years_experience} năm`} />
        {doctor.room ? <InfoRow icon="location-outline" label="Phòng khám:" value={doctor.room} /> : null}
        <InfoRow icon="cash-outline" iconColor="success" label="Giá khám:" value={fmtVND(doctor.consultation_fee)} valueColor="success" />
      </View>
      <Divider />
      <View style={styles.actions}>
        <Button title="Xem chi tiết" variant="ghost" size="sm" onPress={onDetail} style={styles.flex} />
        <Button title="Đặt lịch" size="sm" icon="calendar-outline" onPress={onBook} style={styles.flex} />
      </View>
    </Card>
  );
}

/** Selectable compact row used in booking step 1. */
export function DoctorOption({ card, selected, onPress }: { card: DoctorCardData; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  const { doctor, profile, specialty } = card;
  // No truncation: names and prices must stay readable at the larger patient text size.
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`${profile.full_name}, ${specialty?.name ?? ''}`}
      accessibilityState={{ selected }}
      style={[styles.option, selected && { borderColor: theme.primary, backgroundColor: theme.primarySoft, borderWidth: 2 }]}>
      <Avatar name={profile.full_name} url={profile.avatar_url} size={52} />
      <View style={styles.flex}>
        <ThemedText type="heading">{profile.full_name}</ThemedText>
        <ThemedText themeColor="textSecondary">{specialty?.name ?? 'Chuyên khoa'}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {doctor.years_experience} năm kinh nghiệm · Giá khám {fmtVND(doctor.consultation_fee)}
        </ThemedText>
      </View>
      <Icon name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={30} color={selected ? 'primary' : 'textTertiary'} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.three, flex: 1 },
  header: { flexDirection: 'row', gap: Spacing.three, alignItems: 'center' },
  flex: { flex: 1, gap: 4 },
  rows: { gap: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.two },
  option: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
});
