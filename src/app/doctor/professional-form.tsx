import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DoctorCard } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useDoctorMutation, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { InfoBox } from '@/shared/ui/misc';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { useToast } from '@/shared/ui/toast';

/** Web: doctor ProfileView "Thông tin chuyên môn". Specialty and experience stay admin-only. */
export default function DoctorProfessionalFormScreen() {
  const { user } = useSession();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={1} />;
  return <ProfessionalForm me={data.me} />;
}

function ProfessionalForm({ me }: { me: DoctorCard }) {
  const toast = useToast();
  const save = useDoctorMutation('saveProfessional');
  const [room, setRoom] = useState(me.doctor.room);
  const [fee, setFee] = useState(String(me.doctor.consultation_fee));
  const [bio, setBio] = useState(me.doctor.bio);
  const cleanedFee = fee.replace(/[\s.,]/g, '');
  const feeValue = /^\d+$/.test(cleanedFee) ? Number(cleanedFee) : Number.NaN;
  const roomError = room.trim().length < 2 ? 'Nhập tên/mã phòng khám (tối thiểu 2 ký tự)' : '';
  const feeError = !Number.isSafeInteger(feeValue) || feeValue < 1000 ? 'Nhập phí khám hợp lệ (tối thiểu 1.000 ₫)' : '';

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <InfoBox>{`Chuyên khoa: ${me.specialty?.name ?? 'Chưa cập nhật'} · ${me.doctor.years_experience} năm kinh nghiệm. Liên hệ quản trị viên để thay đổi các thông tin này.`}</InfoBox>
        <TextField label="Phòng khám" required value={room} onChangeText={setRoom} maxLength={100} returnKeyType="next" error={roomError || undefined} />
        <TextField
          label="Phí khám (VND)"
          required
          keyboardType="number-pad"
          value={fee}
          onChangeText={setFee}
          error={feeError || undefined}
          hint={feeError ? undefined : fmtVND(feeValue)}
        />
        <TextField label="Giới thiệu" multiline maxLength={4000} value={bio} onChangeText={setBio} />
      </Card>
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button
          title="Lưu"
          icon="checkmark"
          disabled={!!roomError || !!feeError}
          loading={save.busy}
          style={styles.flex}
          onPress={async () => {
            const r = await save.run({ room: room.trim(), bio: bio.trim(), consultation_fee: feeValue });
            if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
            toast({ tone: 'success', title: 'Đã cập nhật thông tin chuyên môn' });
            router.back();
          }}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
});
