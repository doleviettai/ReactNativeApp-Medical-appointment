import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { GPS_SETTINGS_BOUNDS } from '@/core/domain/geo-rules';
import type { GpsDistanceUnit, GpsRoutingProfile, GpsVisibilityPolicy } from '@/core/domain/types';
import { useGpsSettings, useUpdateGpsSettings } from '@/features/branches/hooks/use-branches';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const UNIT_OPTIONS: { id: GpsDistanceUnit; label: string }[] = [
  { id: 'km', label: 'Kilômét (km)' },
  { id: 'm', label: 'Mét (m)' },
];

const VISIBILITY_OPTIONS: { id: GpsVisibilityPolicy; label: string }[] = [
  { id: 'active_only', label: 'Chỉ cơ sở đang hoạt động' },
  { id: 'always_show', label: 'Hiển thị tất cả' },
  { id: 'on_request', label: 'Chỉ khi người dùng bật GPS' },
];

const PROFILE_OPTIONS: { id: GpsRoutingProfile; label: string }[] = [
  { id: 'driving', label: 'Ô tô / Xe máy' },
  { id: 'walking', label: 'Đi bộ' },
  { id: 'cycling', label: 'Xe đạp' },
];

export function AdminGpsSettingsCard({ adminId }: { adminId: string }) {
  const theme = useTheme();
  const toast = useToast();
  const { data: settings } = useGpsSettings();
  const updateMut = useUpdateGpsSettings();

  const [draft, setDraft] = useState<{
    sourceKey: string;
    unit: GpsDistanceUnit;
    radiusText: string;
    accuracyText: string;
    intervalText: string;
    visibility: GpsVisibilityPolicy;
    profile: GpsRoutingProfile;
  } | null>(null);

  const sourceKey = settings ? `${settings.updated_at}:${settings.distance_unit}:${settings.search_radius_km}:${settings.routing_profile}` : 'default';
  const form = useMemo(() => {
    if (draft && draft.sourceKey === sourceKey) return draft;
    return {
      sourceKey,
      unit: settings?.distance_unit ?? 'km',
      radiusText: String(settings?.search_radius_km ?? 25),
      accuracyText: String(settings?.accuracy_threshold_meters ?? 100),
      intervalText: String(settings?.update_interval_seconds ?? 5),
      visibility: settings?.visibility_policy ?? 'active_only',
      profile: settings?.routing_profile ?? 'driving',
    };
  }, [draft, sourceKey, settings]);

  const patch = (next: Partial<Omit<typeof form, 'sourceKey'>>) => setDraft({ ...form, ...next, sourceKey });
  const { unit, radiusText, accuracyText, intervalText, visibility, profile } = form;
  const setUnit = (v: GpsDistanceUnit) => patch({ unit: v });
  const setRadiusText = (v: string) => patch({ radiusText: v });
  const setAccuracyText = (v: string) => patch({ accuracyText: v });
  const setIntervalText = (v: string) => patch({ intervalText: v });
  const setVisibility = (v: GpsVisibilityPolicy) => patch({ visibility: v });
  const setProfile = (v: GpsRoutingProfile) => patch({ profile: v });

  const handleSave = async () => {
    if (updateMut.busy) return;
    const searchRadiusKm = Number(radiusText.trim());
    const accuracyThresholdMeters = Number(accuracyText.trim());
    const updateIntervalSeconds = Number(intervalText.trim());

    if (
      !Number.isFinite(searchRadiusKm) ||
      searchRadiusKm < GPS_SETTINGS_BOUNDS.searchRadiusKm.min ||
      searchRadiusKm > GPS_SETTINGS_BOUNDS.searchRadiusKm.max
    ) {
      toast({
        tone: 'error',
        title: 'Bán kính tìm kiếm không hợp lệ',
        description: `Giá trị an toàn từ ${GPS_SETTINGS_BOUNDS.searchRadiusKm.min} đến ${GPS_SETTINGS_BOUNDS.searchRadiusKm.max} km.`,
      });
      return;
    }
    if (
      !Number.isInteger(accuracyThresholdMeters) ||
      accuracyThresholdMeters < GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.min ||
      accuracyThresholdMeters > GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.max
    ) {
      toast({
        tone: 'error',
        title: 'Ngưỡng độ chính xác GPS không hợp lệ',
        description: `Giá trị an toàn từ ${GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.min} đến ${GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.max} mét.`,
      });
      return;
    }
    if (
      !Number.isInteger(updateIntervalSeconds) ||
      updateIntervalSeconds < GPS_SETTINGS_BOUNDS.updateIntervalSeconds.min ||
      updateIntervalSeconds > GPS_SETTINGS_BOUNDS.updateIntervalSeconds.max
    ) {
      toast({
        tone: 'error',
        title: 'Chu kỳ cập nhật vị trí không hợp lệ',
        description: `Giá trị an toàn từ ${GPS_SETTINGS_BOUNDS.updateIntervalSeconds.min} đến ${GPS_SETTINGS_BOUNDS.updateIntervalSeconds.max} giây.`,
      });
      return;
    }

    const res = await updateMut.run(adminId, {
      distance_unit: unit,
      search_radius_km: searchRadiusKm,
      accuracy_threshold_meters: accuracyThresholdMeters,
      update_interval_seconds: updateIntervalSeconds,
      visibility_policy: visibility,
      routing_profile: profile,
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    toast({
      tone: 'success',
      title: 'Đã lưu cấu hình GPS nghiệp vụ',
      description: 'Cấu hình đã đồng bộ lên Supabase và áp dụng cho Bác sĩ & Bệnh nhân.',
    });
  };

  return (
    <Card style={styles.card}>
      <ThemedText type="heading">Cấu hình GPS nghiệp vụ (Admin)</ThemedText>
      <Notice tone="info">
        Chỉ cấu hình các thông số nghiệp vụ trong giới hạn an toàn. Giới hạn phần cứng GPS, quyền truy cập vị trí của iOS/Android/Trình duyệt và hạn mức nhà cung cấp bản đồ do hệ điều hành & kỹ thuật quản lý.
      </Notice>

      <ThemedText type="smallBold">Đơn vị khoảng cách</ThemedText>
      <View style={styles.chipRow}>
        {UNIT_OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            onPress={() => setUnit(opt.id)}
            style={[
              styles.chip,
              {
                backgroundColor: unit === opt.id ? theme.primary : theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <ThemedText type="caption" style={{ color: unit === opt.id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
              {opt.label}
            </ThemedText>
          </Pressable>
        ))}
      </View>

      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <TextField
            label={`Bán kính tìm kiếm (${GPS_SETTINGS_BOUNDS.searchRadiusKm.min}–${GPS_SETTINGS_BOUNDS.searchRadiusKm.max} km)`}
            value={radiusText}
            onChangeText={setRadiusText}
            keyboardType="numeric"
          />
        </View>
        <View style={styles.flex}>
          <TextField
            label={`Ngưỡng sai số GPS (${GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.min}–${GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.max} m)`}
            value={accuracyText}
            onChangeText={setAccuracyText}
            keyboardType="number-pad"
          />
        </View>
      </View>

      <TextField
        label={`Chu kỳ cập nhật vị trí (${GPS_SETTINGS_BOUNDS.updateIntervalSeconds.min}–${GPS_SETTINGS_BOUNDS.updateIntervalSeconds.max} giây)`}
        value={intervalText}
        onChangeText={setIntervalText}
        keyboardType="number-pad"
      />

      <ThemedText type="smallBold">Chính sách hiển thị vị trí cơ sở</ThemedText>
      <View style={styles.chipRow}>
        {VISIBILITY_OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            onPress={() => setVisibility(opt.id)}
            style={[
              styles.chip,
              {
                backgroundColor: visibility === opt.id ? theme.primary : theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <ThemedText type="caption" style={{ color: visibility === opt.id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
              {opt.label}
            </ThemedText>
          </Pressable>
        ))}
      </View>

      <ThemedText type="smallBold">Chế độ định tuyến mặc định (OSRM)</ThemedText>
      <View style={styles.chipRow}>
        {PROFILE_OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            onPress={() => setProfile(opt.id)}
            style={[
              styles.chip,
              {
                backgroundColor: profile === opt.id ? theme.primary : theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <ThemedText type="caption" style={{ color: profile === opt.id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
              {opt.label}
            </ThemedText>
          </Pressable>
        ))}
      </View>

      <Button
        title="Lưu cấu hình GPS"
        icon="options-outline"
        loading={updateMut.busy}
        onPress={() => void handleSave()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  flex: { flex: 1 },
  twoCol: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
});
