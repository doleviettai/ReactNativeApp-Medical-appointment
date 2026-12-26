import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Profile } from '@/core/domain/types';
import type { MutationResult } from '@/shared/hooks/use-mutation';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { useToast } from '@/shared/ui/toast';

import { useProfilePhoto } from '../hooks/use-profile';

/** Choose, replace or remove the profile photo. */
export function PhotoActions({ profile }: { profile: Profile }) {
  const toast = useToast();
  const { choose, remove, busy } = useProfilePhoto(profile.id);
  const [confirming, setConfirming] = useState(false);

  function report(result: MutationResult | null, done: string) {
    if (!result) return;
    toast(result.ok ? { tone: 'success', title: done } : { tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  return (
    <View style={styles.row}>
      <Button
        title={profile.avatar_url ? 'Đổi ảnh' : 'Thêm ảnh đại diện'}
        variant="secondary"
        size="sm"
        icon="image-outline"
        loading={busy}
        onPress={async () => report(await choose(), 'Đã lưu ảnh đại diện.')}
      />
      {profile.avatar_url ? (
        <Button title="Xoá ảnh" variant="ghost" size="sm" icon="trash-outline" disabled={busy} onPress={() => setConfirming(true)} />
      ) : null}
      <ConfirmDialog
        open={confirming}
        title="Xoá ảnh đại diện?"
        message="Hồ sơ của bạn sẽ hiện chữ cái đầu của tên thay cho ảnh."
        confirmLabel="Xoá ảnh"
        tone="danger"
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          setConfirming(false);
          report(await remove(), 'Đã xoá ảnh đại diện.');
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
