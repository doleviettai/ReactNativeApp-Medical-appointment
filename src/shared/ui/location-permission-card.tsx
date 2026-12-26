import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { LocationState, PlatformEnvironment } from '@/core/domain/location-rules';
import { getPermissionRecoverySteps, LOCATION_STATE_COPY } from '@/shared/i18n/location-vi';
import { canOpenLocationSettings, openLocationSettings } from '@/shared/platform/location';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export interface LocationPermissionCardProps {
  state: LocationState;
  platformEnv: PlatformEnvironment;
  accuracyMeters?: number | null;
  isStale?: boolean;
  /** Whether the user is viewing the pre-permission explanation before triggering the OS/browser prompt. */
  showPrePrompt?: boolean;
  /** Called when the user confirms "Cho phép định vị" or retries locating. */
  onRequestLocation: () => void;
  /** Called when the user wants to pick their starting location manually on the map or by address. */
  onChooseManual?: () => void;
  /** Called to dismiss the pre-permission explanation without prompting. */
  onDismissPrePrompt?: () => void;
}

/**
 * Patient-friendly Vietnamese GPS Permission & Status Guidance Card.
 * - Explains clearly why location is needed before triggering the system prompt.
 * - Differentiates all 15 location/permission states with actionable next steps.
 * - Never auto-opens OS settings; provides an explicit button only on supported native platforms.
 */
export function LocationPermissionCard({
  state,
  platformEnv,
  accuracyMeters,
  isStale = false,
  showPrePrompt = false,
  onRequestLocation,
  onChooseManual,
  onDismissPrePrompt,
}: LocationPermissionCardProps) {
  const theme = useTheme();
  const copy = LOCATION_STATE_COPY[state];

  const isBusy = state === 'requesting_permission' || state === 'locating';
  const showRecoveryGuide = state === 'denied' || state === 'blocked';
  const showRetryButton =
    showPrePrompt ||
    state === 'not_requested' ||
    state === 'denied' ||
    state === 'blocked' ||
    state === 'gps_unavailable' ||
    state === 'timeout' ||
    state === 'signal_lost' ||
    state === 'low_accuracy' ||
    state === 'network_error';

  const toneColor =
    copy.tone === 'success'
      ? theme.success
      : copy.tone === 'danger'
        ? theme.danger
        : copy.tone === 'warning'
          ? theme.warning
          : theme.primary;

  const toneSoft =
    copy.tone === 'success'
      ? theme.successSoft
      : copy.tone === 'danger'
        ? theme.dangerSoft
        : copy.tone === 'warning'
          ? theme.warningSoft
          : theme.primarySoft;

  const primaryLabel = showPrePrompt || state === 'not_requested'
    ? 'Cho phép định vị'
    : state === 'blocked'
      ? 'Tôi đã bật quyền — Thử lại'
      : 'Thử định vị lại';

  return (
    <Card accent={toneColor} style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: toneSoft }]}>
          {isBusy ? (
            <ActivityIndicator size="small" color={toneColor} />
          ) : (
            <Icon
              name={
                copy.tone === 'success'
                  ? 'checkmark-circle'
                  : copy.tone === 'danger'
                    ? 'alert-circle'
                    : copy.tone === 'warning'
                      ? 'warning'
                      : 'locate'
              }
              size={22}
              rawColor={toneColor}
            />
          )}
        </View>
        <View style={styles.flex}>
          <View style={styles.titleRow}>
            <ThemedText type="smallBold" style={styles.flex}>
              {copy.title}
            </ThemedText>
            <View style={[styles.badge, { backgroundColor: toneSoft }]}>
              <ThemedText type="caption" style={{ color: toneColor, fontWeight: '700' }}>
                {copy.badge}
              </ThemedText>
            </View>
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {copy.description}
          </ThemedText>
          {typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) ? (
            <ThemedText type="caption" themeColor="textTertiary">
              Độ chính xác hiện tại: ±{accuracyMeters} m
              {isStale ? ' (dữ liệu vị trí đã cũ — hãy bấm cập nhật)' : ''}
            </ThemedText>
          ) : null}
        </View>
      </View>

      {copy.actionHint ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {copy.actionHint}
        </ThemedText>
      ) : null}

      {showRecoveryGuide ? (
        <View style={[styles.guideBox, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <ThemedText type="caption" style={{ fontWeight: '700' }}>
            Cách bật lại quyền vị trí:
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {getPermissionRecoverySteps(platformEnv)}
          </ThemedText>
        </View>
      ) : null}

      <View style={styles.actions}>
        {showRetryButton && !isBusy ? (
          <Button
            title={primaryLabel}
            icon="locate"
            size="sm"
            onPress={onRequestLocation}
          />
        ) : null}
        {showRecoveryGuide && canOpenLocationSettings() ? (
          <Button
            title="Mở cài đặt thiết bị"
            icon="settings-outline"
            size="sm"
            variant="secondary"
            onPress={() => void openLocationSettings()}
          />
        ) : null}
        {onChooseManual ? (
          <Button
            title="Chọn vị trí trên bản đồ / thủ công"
            icon="map-outline"
            size="sm"
            variant="secondary"
            onPress={onChooseManual}
          />
        ) : null}
        {showPrePrompt && onDismissPrePrompt ? (
          <Button
            title="Để sau"
            size="sm"
            variant="ghost"
            onPress={onDismissPrePrompt}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.two,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: {
    flex: 1,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  badge: {
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  guideBox: {
    padding: Spacing.two,
    borderRadius: Radius.sm,
    borderWidth: 1,
    gap: 4,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
    alignItems: 'center',
  },
});
