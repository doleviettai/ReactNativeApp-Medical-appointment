import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { resolveBranchStatus } from '@/core/data/branch-repository';
import { analyzeInterFloorConnectivity } from '@/core/domain/indoor-admin-filters';
import type { IndoorBuilding, IndoorFloor, IndoorMapBundle, IndoorMapVersion } from '@/core/domain/indoor-types';
import type { Branch } from '@/core/domain/types';
import { fmtDateTime, searchText } from '@/core/utils/format';
import { ENTITY_STATUS_LABEL, INDOOR_STATUS_LABEL } from '@/features/indoor/ui/indoor-labels';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { StatusBadge } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import type { AdminIndoorSection } from './admin-indoor-nav';

export function AdminIndoorOverviewTab({
  branch,
  branches,
  buildings,
  floors,
  roomCount,
  qrCount,
  bundle,
  versions,
  onNavigate,
}: {
  branch: Branch | null;
  branches: readonly Branch[];
  buildings: readonly IndoorBuilding[];
  floors: readonly IndoorFloor[];
  roomCount: number;
  qrCount: number;
  bundle: IndoorMapBundle | null;
  versions: readonly IndoorMapVersion[];
  onNavigate: (section: AdminIndoorSection) => void;
}) {
  const theme = useTheme();
  const [guideOpen, setGuideOpen] = useState(false);

  const publishedVersion = useMemo(() => versions.find((v) => v.status === 'published') ?? null, [versions]);
  const openEdges = useMemo(() => (bundle?.edges ?? []).filter((e) => e.is_open).length, [bundle]);
  const totalEdges = bundle?.edges.length ?? 0;
  const interFloor = useMemo(
    () => analyzeInterFloorConnectivity(floors, bundle?.nodes ?? [], bundle?.edges ?? []),
    [floors, bundle],
  );

  const stats: { id: AdminIndoorSection; label: string; value: string; sub: string; icon: IconName }[] = [
    {
      id: 'branches',
      label: 'Chi nhánh',
      value: String(branches.filter((b) => resolveBranchStatus(b) === 'active').length),
      sub: `Tổng ${branches.length} cơ sở`,
      icon: 'location-outline',
    },
    {
      id: 'buildings',
      label: 'Tòa nhà',
      value: String(buildings.length),
      sub: branch?.name ?? 'Chi nhánh hiện tại',
      icon: 'business-outline',
    },
    {
      id: 'floors',
      label: 'Tầng',
      value: String(floors.length),
      sub: interFloor.isolatedFloorIds.length > 0 ? `${interFloor.isolatedFloorIds.length} tầng chưa nối` : 'Liên tầng ổn định',
      icon: 'layers-outline',
    },
    {
      id: 'rooms',
      label: 'Phòng & Quầy',
      value: String(roomCount),
      sub: 'Danh mục phòng thực tế',
      icon: 'medkit-outline',
    },
    {
      id: 'qr',
      label: 'Mã QR định vị',
      value: String(qrCount),
      sub: 'Quét định vị nội viện',
      icon: 'qr-code-outline',
    },
    {
      id: 'routes',
      label: 'Lối đi & Tuyến',
      value: `${openEdges}/${totalEdges}`,
      sub: 'Đang mở / Tổng tuyến',
      icon: 'git-branch-outline',
    },
  ];

  return (
    <View style={styles.section}>
      {/* Active Branch & Published Status */}
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">
              Tổng quan nội viện: {branch?.name ?? 'Chưa chọn chi nhánh'}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              {branch?.address || 'Chọn chi nhánh ở thanh bộ lọc phía trên để quản trị.'}
            </ThemedText>
          </View>
          {publishedVersion ? (
            <StatusBadge
              label={`Chính thức v${publishedVersion.version_number}`}
              tone="success"
              icon="checkmark-circle-outline"
            />
          ) : (
            <StatusBadge label="Chưa xuất bản" tone="warning" icon="alert-circle-outline" />
          )}
        </View>

        <View style={styles.statGrid}>
          {stats.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => onNavigate(s.id)}
              style={[styles.statCard, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <View style={styles.rowBetween}>
                <Icon name={s.icon} size={20} color="primary" />
                <Icon name="chevron-forward" size={16} color="textTertiary" />
              </View>
              <ThemedText type="title">{s.value}</ThemedText>
              <ThemedText type="smallBold">{s.label}</ThemedText>
              <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                {s.sub}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      </Card>

      {/* Quick Actions */}
      <Card style={styles.card}>
        <ThemedText type="smallBold">Thao tác nhanh</ThemedText>
        <View style={styles.quickRow}>
          <Button title="Mở bản đồ 2D/3D" icon="map-outline" size="sm" onPress={() => onNavigate('editor')} />
          <Button title="Quản lý mã QR" icon="qr-code-outline" size="sm" variant="secondary" onPress={() => onNavigate('qr')} />
          <Button title="Quản lý lối đi" icon="git-branch-outline" size="sm" variant="secondary" onPress={() => onNavigate('routes')} />
          <Button title="Danh sách phòng" icon="medkit-outline" size="sm" variant="secondary" onPress={() => onNavigate('rooms')} />
          <Button title="Phiên bản bản đồ" icon="time-outline" size="sm" variant="secondary" onPress={() => onNavigate('versions')} />
        </View>
      </Card>

      {/* First-Time Admin Quick Guide (Collapsible) */}
      <Card style={styles.card}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setGuideOpen((v) => !v)}
          style={styles.rowBetween}>
          <View style={styles.guideTitleRow}>
            <Icon name="help-circle-outline" size={20} color="primary" />
            <ThemedText type="smallBold">Hướng dẫn nhanh cho Quản trị viên mới</ThemedText>
          </View>
          <Icon name={guideOpen ? 'chevron-up' : 'chevron-down'} size={18} color="textSecondary" />
        </Pressable>
        {guideOpen ? (
          <View style={styles.guideList}>
            <ThemedText type="small" themeColor="textSecondary">
              1. Chọn đúng Chi nhánh ở thanh bộ lọc phía trên. Các danh sách Tòa nhà, Tầng, Phòng, Lối đi và QR sẽ tự động đồng bộ theo chi nhánh đó.
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              2. Thiết lập cấu trúc theo thứ tự: Tòa nhà → Tầng → Phòng. Sau đó mở mục Bản đồ 2D/3D để sắp xếp vị trí và nối lối đi.
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              3. Vào mục Lối đi & Tuyến để kiểm tra tuyến bị đứt, cầu thang/thang máy liên tầng và tuyến dành cho xe lăn.
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              4. Xuất bản phiên bản bản đồ chính thức, sau đó vào mục QR & Định vị để in PNG và dán tại bệnh viện.
            </ThemedText>
          </View>
        ) : null}
      </Card>

      {/* Latest Version Snapshot */}
      {versions.length > 0 ? (
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <ThemedText type="smallBold">Phiên bản gần nhất ({versions.length})</ThemedText>
            <Button title="Xem tất cả" size="sm" variant="ghost" onPress={() => onNavigate('versions')} />
          </View>
          {versions.slice(0, 3).map((v) => {
            const st = INDOOR_STATUS_LABEL[v.status];
            return (
              <View key={v.id} style={[styles.verRow, { borderColor: theme.borderSubtle }]}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">
                    v{v.version_number} · {v.title}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Cập nhật: {fmtDateTime(v.updated_at)}
                  </ThemedText>
                </View>
                <StatusBadge label={st.label} bg={st.bg} color={st.color} />
              </View>
            );
          })}
        </Card>
      ) : null}
    </View>
  );
}

/**
 * Section 2 – Branches Directory & Switcher (reuses existing `/admin/branches` for full GPS editing).
 */
export function AdminIndoorBranchesTab({
  branches,
  selectedBranchId,
  onSelectBranch,
  onOpenBuildings,
}: {
  branches: readonly Branch[];
  selectedBranchId: string;
  onSelectBranch: (branchId: string) => void;
  onOpenBuildings: (branchId: string) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = searchText(query);
    return branches.filter((b) => {
      if (resolveBranchStatus(b) === 'deleted') return false;
      if (!q) return true;
      return searchText(`${b.name} ${b.code ?? ''} ${b.address} ${b.district} ${b.city}`).includes(q);
    });
  }, [branches, query]);

  return (
    <View style={styles.section}>
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Quản lý Chi nhánh ({filtered.length})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Chọn chi nhánh làm phạm vi quản trị bản đồ nội viện hoặc mở trang GPS & thông tin chi tiết chi nhánh.
            </ThemedText>
          </View>
          <Button
            title="Quản trị GPS & Thêm chi nhánh"
            icon="open-outline"
            size="sm"
            onPress={() => router.push('/admin/branches')}
          />
        </View>

        <TextField
          label="Tìm chi nhánh"
          icon="search-outline"
          value={query}
          onChangeText={setQuery}
          placeholder="Tên chi nhánh, mã, địa chỉ, quận/thành phố…"
        />

        {filtered.length === 0 ? (
          <EmptyState icon="business-outline" title="Không tìm thấy chi nhánh" description="Thử đổi từ khóa tìm kiếm." />
        ) : (
          <View style={styles.branchList}>
            {filtered.map((b) => {
              const active = b.id === selectedBranchId;
              const st = resolveBranchStatus(b);
              const badge = ENTITY_STATUS_LABEL[st];
              return (
                <View
                  key={b.id}
                  style={[
                    styles.branchCard,
                    {
                      borderColor: active ? theme.primary : theme.border,
                      backgroundColor: active ? theme.primarySoft : theme.surface,
                    },
                  ]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        {b.name} {b.code ? `(${b.code})` : ''}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {b.address}
                      </ThemedText>
                    </View>
                    <StatusBadge label={badge.label} bg={badge.bg} color={badge.color} />
                  </View>
                  <ThemedText type="caption" themeColor="textTertiary">
                    GPS:{' '}
                    {b.latitude !== null && b.longitude !== null
                      ? `${b.latitude.toFixed(5)}, ${b.longitude.toFixed(5)}`
                      : 'Chưa thiết lập'}{' '}
                    · Cập nhật: {fmtDateTime(b.updated_at)}
                  </ThemedText>
                  <View style={styles.quickRow}>
                    <Button
                      title={active ? 'Đang chọn quản lý' : 'Chọn quản lý chi nhánh này'}
                      size="sm"
                      variant={active ? 'primary' : 'secondary'}
                      onPress={() => onSelectBranch(b.id)}
                    />
                    <Button
                      title="Xem tòa nhà"
                      icon="business-outline"
                      size="sm"
                      variant="secondary"
                      onPress={() => onOpenBuildings(b.id)}
                    />
                    <Button
                      title="Sửa GPS / Chi tiết"
                      icon="create-outline"
                      size="sm"
                      variant="ghost"
                      onPress={() => router.push('/admin/branches')}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <Notice tone="info">
          Dữ liệu chi nhánh được đồng bộ trực tiếp với Supabase và áp dụng chung cho Bệnh nhân, Bác sĩ và Bản đồ nội viện.
        </Notice>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  card: { gap: Spacing.md },
  flex: { flex: 1, minWidth: 0 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  statCard: {
    flexGrow: 1,
    flexBasis: 165,
    minWidth: 150,
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: 4,
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    alignItems: 'center',
  },
  guideTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
  },
  guideList: { gap: Spacing.xs + 2 },
  verRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
  },
  branchList: { gap: Spacing.sm },
  branchCard: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: Spacing.xs + 2,
  },
});
