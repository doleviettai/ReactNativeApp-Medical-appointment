import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  getAssignableBuildings,
  getAssignableFloors,
  getAssignableRooms,
} from '@/core/domain/doctor-assignment-rules';
import type { DoctorCard } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useBranches } from '@/features/branches/hooks/use-branches';
import { useDoctorMutation, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { useDoctorChangeMyRoom, usePublishedIndoorMap } from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { InfoBox } from '@/shared/ui/misc';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/**
 * Doctor Professional Profile Form.
 * Specialty, years of experience, and branch stay admin-only.
 * Room changes are strictly validated against active routable rooms on the PUBLISHED indoor map
 * of the doctor's OWN assigned branch (never free-text input).
 */
export default function DoctorProfessionalFormScreen() {
  const { user } = useSession();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={1} />;
  return <ProfessionalForm me={data.me} userId={user?.id ?? ''} />;
}

function ProfessionalForm({ me, userId }: { me: DoctorCard; userId: string }) {
  const theme = useTheme();
  const toast = useToast();
  const save = useDoctorMutation('saveProfessional');
  const changeRoomMut = useDoctorChangeMyRoom();
  const { data: branches } = useBranches();

  const branchId = me.doctor.branch_id ?? '';
  const myBranch = useMemo(() => (branches ?? []).find((b) => b.id === branchId), [branches, branchId]);
  const {
    data: publishedBundle,
    loading: mapLoading,
    error: mapError,
    reload: reloadMap,
  } = usePublishedIndoorMap(branchId || undefined);

  const [buildingId, setBuildingId] = useState(me.doctor.building_id ?? '');
  const [floorId, setFloorId] = useState(me.doctor.floor_id ?? '');
  const [roomObjectId, setRoomObjectId] = useState(me.doctor.room_object_id ?? '');
  const [roomCode, setRoomCode] = useState(me.doctor.room);
  const [fee, setFee] = useState(String(me.doctor.consultation_fee));
  const [bio, setBio] = useState(me.doctor.bio);

  const buildings = useMemo(
    () => getAssignableBuildings(publishedBundle ?? null, branchId),
    [publishedBundle, branchId],
  );
  const floors = useMemo(
    () => getAssignableFloors(publishedBundle ?? null, branchId, buildingId),
    [publishedBundle, branchId, buildingId],
  );
  const rooms = useMemo(
    () => getAssignableRooms(publishedBundle ?? null, branchId, buildingId, floorId),
    [publishedBundle, branchId, buildingId, floorId],
  );

  const selectedBuilding = buildings.find((b) => b.id === buildingId);
  const selectedFloor = floors.find((f) => f.id === floorId);
  const selectedRoom = rooms.find((r) => r.id === roomObjectId);

  const cleanedFee = fee.replace(/[\s.,]/g, '');
  const feeValue = /^\d+$/.test(cleanedFee) ? Number(cleanedFee) : Number.NaN;
  const feeError =
    !Number.isSafeInteger(feeValue) || feeValue < 1000 ? 'Nhập phí khám hợp lệ (tối thiểu 1.000 ₫)' : '';

  const roomChanged = Boolean(roomObjectId && roomObjectId !== (me.doctor.room_object_id ?? ''));

  async function handleSave() {
    if (feeError) return;
    if (roomChanged) {
      if (!buildingId || !floorId || !roomObjectId) {
        toast({
          tone: 'error',
          title: 'Vị trí phòng khám chưa hợp lệ',
          description: 'Vui lòng chọn đầy đủ Tòa nhà → Tầng → Phòng khám trên bản đồ đã xuất bản.',
        });
        return;
      }
      const roomRes = await changeRoomMut.run(userId, {
        buildingId,
        floorId,
        roomObjectId,
        reason: 'Bác sĩ cập nhật phòng khám trong chi nhánh',
      });
      if (!roomRes.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[roomRes.code] });
        return;
      }
    }

    const r = await save.run({
      room: (selectedRoom?.code ?? roomCode).trim(),
      bio: bio.trim(),
      consultation_fee: feeValue,
    });
    if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
    toast({
      tone: 'success',
      title: 'Đã cập nhật thông tin chuyên môn',
      description: roomChanged && selectedRoom ? `Phòng khám mới: ${selectedRoom.code}` : undefined,
    });
    router.back();
  }

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <InfoBox>{`Chuyên khoa: ${me.specialty?.name ?? 'Chưa cập nhật'} · ${me.doctor.years_experience} năm kinh nghiệm. Liên hệ quản trị viên để thay đổi chuyên khoa hoặc chuyển chi nhánh.`}</InfoBox>

        <ThemedText type="heading">Phòng khám trong chi nhánh của bạn</ThemedText>
        <View style={[styles.breadcrumb, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
          <Icon name="location-outline" size={16} color="primary" />
          <ThemedText type="caption" themeColor="primary" style={styles.flex}>
            {[
              myBranch?.name ?? 'Chi nhánh chưa gắn',
              selectedBuilding?.name ?? 'Tòa nhà',
              selectedFloor?.name ?? 'Tầng',
              selectedRoom ? `${selectedRoom.code} (${selectedRoom.name})` : roomCode || 'Chưa gắn phòng',
            ].join(' → ')}
          </ThemedText>
        </View>

        {!branchId ? (
          <Notice tone="warning">
            Tài khoản bác sĩ chưa được quản trị viên gắn chi nhánh. Vui lòng liên hệ quản trị viên để phân công.
          </Notice>
        ) : !mapLoading && !mapError && !publishedBundle ? (
          <Notice tone="warning">
            Chi nhánh hiện chưa có bản đồ nội viện chính thức (đã xuất bản). Không thể đổi phòng khám cho đến khi quản trị viên xuất bản bản đồ.
          </Notice>
        ) : (
          <>
            <SelectField
              label="Tòa nhà (trong chi nhánh hiện tại)"
              value={buildingId}
              onChange={(nextBld) => {
                if (nextBld === buildingId) return;
                setBuildingId(nextBld);
                setFloorId('');
                setRoomObjectId('');
              }}
              options={buildings.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))}
              loading={mapLoading}
              loadError={mapError ? 'Không tải được dữ liệu tòa nhà.' : null}
              onRetry={reloadMap}
              emptyMessage="Chưa có tòa nhà hoạt động."
              placeholder="Chọn tòa nhà…"
            />
            <SelectField
              label="Tầng (bản đồ chính thức)"
              disabled={!buildingId}
              value={floorId}
              onChange={(nextFl) => {
                if (nextFl === floorId) return;
                setFloorId(nextFl);
                setRoomObjectId('');
              }}
              options={floors.map((f) => ({ value: f.id, label: `${f.name} (${f.code || f.floor_number})` }))}
              loading={mapLoading}
              emptyMessage="Tòa nhà chưa có tầng hợp lệ."
              placeholder={buildingId ? 'Chọn tầng…' : 'Chọn tòa nhà trước…'}
            />
            <SelectField
              label="Phòng khám trên bản đồ"
              disabled={!floorId}
              value={roomObjectId}
              onChange={(nextRoomId) => {
                const picked = rooms.find((r) => r.id === nextRoomId);
                if (!picked) return;
                setRoomObjectId(picked.id);
                setRoomCode(picked.code);
              }}
              options={rooms.map((r) => ({
                value: r.id,
                label: `${r.code} · ${r.name}`,
                description: r.department || undefined,
              }))}
              loading={mapLoading}
              emptyMessage="Tầng chưa có phòng khám hoạt động & nối đường đi."
              placeholder={floorId ? 'Chọn phòng khám hợp lệ…' : 'Chọn tầng trước…'}
            />
          </>
        )}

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
          disabled={!!feeError}
          loading={save.busy || changeRoomMut.busy}
          style={styles.flex}
          onPress={() => void handleSave()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  breadcrumb: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
    borderWidth: 1,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
  },
});
