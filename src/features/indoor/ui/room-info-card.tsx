import { Pressable, StyleSheet, View } from 'react-native';

import type { RoomAssignedDoctorInfo } from '@/core/domain/doctor-assignment-rules';
import type { IndoorBuilding, IndoorFloor, IndoorMapObject } from '@/core/domain/indoor-types';
import { Radius, Spacing, statusPalette } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';
import { INDOOR_OBJECT_META } from './indoor-labels';

/**
 * Clean, non-cluttering Room Info Panel shown ONLY when the user taps a room on the 2D/3D indoor map.
 * Displays room details, assigned doctor(s) (non-sensitive public fields only), empty state if
 * unassigned, and optional "View Doctor" / "Navigate" actions.
 */
export function RoomInfoCard({
  room,
  building,
  floor,
  doctors,
  onClose,
  onNavigate,
  onOpenDoctor,
  navigateLabel = 'Chỉ đường tới đây',
}: {
  room: IndoorMapObject;
  building?: IndoorBuilding | null;
  floor?: IndoorFloor | null;
  doctors: readonly RoomAssignedDoctorInfo[];
  onClose: () => void;
  onNavigate?: (room: IndoorMapObject) => void;
  onOpenDoctor?: (doctorId: string) => void;
  navigateLabel?: string;
}) {
  const theme = useTheme();
  const meta = INDOOR_OBJECT_META[room.object_type];
  const isMedicalRoom = room.object_type === 'room' || room.object_type === 'doctor_office';

  return (
    <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.primary }]}>
      <View style={styles.headerRow}>
        <View style={[styles.iconBox, { backgroundColor: meta.fill, borderColor: meta.border }]}>
          <Icon name={meta.icon} size={20} rawColor={meta.text} />
        </View>
        <View style={styles.flex}>
          <ThemedText type="heading">
            {room.name || meta.label} {room.code ? `(${room.code})` : ''}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {[building?.name, floor?.name, room.department].filter(Boolean).join(' · ')}
          </ThemedText>
          {room.description ? (
            <ThemedText type="caption" themeColor="textTertiary">
              {room.description}
            </ThemedText>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đóng thông tin phòng"
          onPress={onClose}
          hitSlop={10}
          style={[styles.closeBtn, { backgroundColor: theme.backgroundElement }]}>
          <Icon name="close" size={18} color="textSecondary" />
        </Pressable>
      </View>

      {isMedicalRoom ? (
        <View style={[styles.doctorSection, { borderTopColor: theme.borderSubtle }]}>
          <ThemedText type="caption" themeColor="textSecondary" style={styles.sectionLabel}>
            BÁC SĨ PHỤ TRÁCH ({doctors.length})
          </ThemedText>
          {doctors.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: theme.backgroundElement, borderColor: theme.borderSubtle }]}>
              <Icon name="person-outline" size={16} color="textTertiary" />
              <ThemedText type="small" themeColor="textSecondary">
                Phòng hiện chưa được phân công bác sĩ.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.doctorList}>
              {doctors.map((doc) => {
                const palette = statusPalette(theme, doc.isActive ? 'success' : 'neutral');
                return (
                  <View
                    key={doc.doctorId}
                    style={[styles.doctorRow, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
                    <Avatar name={doc.fullName || 'Bác sĩ'} url={doc.avatarUrl || undefined} size={40} />
                    <View style={styles.flex}>
                      <View style={styles.nameRow}>
                        <ThemedText type="smallBold" style={styles.flex} numberOfLines={1}>
                          BS. {doc.fullName || 'Chưa cập nhật'}
                        </ThemedText>
                        <View style={[styles.statusPill, { backgroundColor: palette.bg }]}>
                          <View style={[styles.statusDot, { backgroundColor: palette.dot }]} />
                          <ThemedText type="caption" style={{ color: palette.text, fontWeight: '600' }}>
                            {doc.isActive ? 'Đang hoạt động' : 'Tạm ngưng'}
                          </ThemedText>
                        </View>
                      </View>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {[doc.specialtyName || 'Đa khoa', doc.yearsExperience > 0 ? `${doc.yearsExperience} năm KN` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </ThemedText>
                      {doc.scheduleNote ? (
                        <ThemedText type="caption" themeColor="textTertiary" numberOfLines={1}>
                          {doc.scheduleNote}
                        </ThemedText>
                      ) : null}
                    </View>
                    {onOpenDoctor ? (
                      <Button
                        title="Xem BS"
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenDoctor(doc.doctorId)}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : null}

      {onNavigate && room.entry_node_id ? (
        <View style={styles.actions}>
          <Button
            title={navigateLabel}
            icon="navigate"
            size="sm"
            fullWidth
            onPress={() => onNavigate(room)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: Radius.md,
    borderWidth: 1.5,
    padding: Spacing.md,
    gap: Spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  doctorSection: {
    borderTopWidth: 1,
    paddingTop: Spacing.sm,
    gap: Spacing.xs + 2,
  },
  sectionLabel: { fontWeight: '700' },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
    borderWidth: 1,
    borderRadius: Radius.sm,
    padding: Spacing.sm,
  },
  doctorList: { gap: Spacing.xs + 2 },
  doctorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.sm,
    padding: Spacing.sm,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flexWrap: 'wrap',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  actions: {
    paddingTop: Spacing.xs,
  },
});
