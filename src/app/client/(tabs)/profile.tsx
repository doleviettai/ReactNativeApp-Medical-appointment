import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { ProfilePanel } from '@/features/profile/ui/profile-panel';
import { useSession } from '@/shared/session/session';
import { TEXT_SCALES, useTextScale, type TextScale } from '@/shared/theme/text-scale';
import { Fonts, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Card } from '@/shared/ui/card';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

const SCALE_LABEL: Record<TextScale, string> = { 1: 'Vừa', 1.15: 'Lớn', 1.3: 'Rất lớn' };

/** Patient account (web: /client/profile) + a text-size setting for easier reading. */
export default function PatientProfileScreen() {
  const { user, signOut } = useSession();
  const { data } = usePatientAppointments(user?.id);
  if (!user) return null;
  const goAppointments = () => router.navigate('/client/appointments');
  return (
    <Screen scroll narrow>
      <TextSizeCard />
      <ProfilePanel
        userId={user.id}
        onSignOut={signOut}
        summaryAction={{ label: 'Đặt lịch khám mới', onPress: () => router.navigate('/client/booking') }}
        statistics={[
          { label: 'Tổng lịch hẹn', value: data?.length ?? 0, icon: 'calendar-outline', onPress: goAppointments },
          {
            label: 'Lượt khám hoàn thành',
            value: data?.filter((v) => v.appointment.status === 'completed').length ?? 0,
            icon: 'checkmark-circle-outline',
            onPress: goAppointments,
          },
        ]}
      />
    </Screen>
  );
}

/** Three big "Aa" buttons; each previews its own size. */
function TextSizeCard() {
  const theme = useTheme();
  const { scale, setScale } = useTextScale();
  return (
    <Card style={styles.card}>
      <ThemedText type="heading">Cỡ chữ hiển thị</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Chọn cỡ chữ dễ đọc nhất với bạn.
      </ThemedText>
      <View style={styles.row} accessibilityRole="radiogroup">
        {TEXT_SCALES.map((s) => {
          const selected = s === scale;
          const color = selected ? theme.primary : theme.text;
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`Cỡ chữ ${SCALE_LABEL[s]}`}
              onPress={() => setScale(s)}
              style={({ pressed }) => [
                styles.option,
                {
                  borderColor: selected ? theme.primary : theme.border,
                  backgroundColor: selected ? theme.primarySoft : theme.surface,
                  borderWidth: selected ? 1.5 : 1,
                  opacity: pressed ? 0.86 : 1,
                },
              ]}>
              {/* Plain Text on purpose: the preview shows its own size, not the current setting. */}
              <Text style={[styles.aa, { color, fontSize: 19 * s, lineHeight: 26 * s }]}>Aa</Text>
              <ThemedText type="smallBold" themeColor={selected ? 'primary' : 'textSecondary'}>
                {SCALE_LABEL[s]}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.sm },
  row: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
  option: {
    flex: 1,
    minHeight: 84,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    gap: 2,
  },
  aa: { fontFamily: Fonts.sans, fontWeight: '700' },
});
