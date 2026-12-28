import * as Clipboard from 'expo-clipboard';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  buildingsForBranch,
  DEFAULT_QR_FILTER,
  extractQrVersions,
  filterLocationQrs,
  floorsForScope,
  groupLocationQrs,
  paginateList,
  roomsForScope,
  type QrFilterCriteria,
  type QrGroupBy,
} from '@/core/domain/indoor-admin-filters';
import { ALL_INDOOR_SCOPE, type IndoorScope } from '@/core/domain/indoor-scope';
import type { IndoorBuilding, IndoorFloor, IndoorMapBundle } from '@/core/domain/indoor-types';
import type { Branch, LocationQrCode, LocationQrHistory, LocationQrType } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import {
  useAdminCreateLocationQr,
  useAdminDeleteLocationQr,
  useAdminLocationQrHistory,
  useAdminLocationQrs,
  useAdminReactivateLocationQr,
  useAdminReplaceLocationQr,
  useAdminRevokeLocationQr,
  useAdminUpdateLocationQr,
  usePublishedIndoorMap,
} from '@/features/indoor/hooks/use-indoor';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useEscapeKey } from '@/shared/platform/escape-key';
import { savePng } from '@/shared/platform/save-image';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ActionMenu, type ActionMenuItem } from '@/shared/ui/action-menu';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { QrCode } from '@/shared/ui/qr-code';
import { Segmented } from '@/shared/ui/segmented';
import { SelectField } from '@/shared/ui/select-field';
import { StatusBadge, type StatusTone } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const QR_TYPE_OPTIONS: { id: Exclude<LocationQrType, 'doctor_room'>; label: string }[] = [
  { id: 'branch', label: 'Cơ sở khám' },
  { id: 'building', label: 'Tòa nhà' },
  { id: 'floor', label: 'Tầng' },
  { id: 'indoor_location', label: 'Điểm định vị' },
  { id: 'reception', label: 'Quầy tiếp đón' },
  { id: 'room', label: 'Phòng khám' },
];

export const QR_TYPE_LABEL: Record<LocationQrType, string> = {
  branch: 'Cơ sở khám',
  building: 'Tòa nhà',
  floor: 'Tầng',
  indoor_location: 'Điểm định vị',
  reception: 'Quầy tiếp đón',
  room: 'Phòng khám',
  doctor_room: 'Phòng bác sĩ',
};

export const QR_STATUS_META: Record<LocationQrCode['status'], { label: string; tone: StatusTone }> = {
  active: { label: 'Đang hoạt động', tone: 'success' },
  revoked: { label: 'Đã thu hồi', tone: 'danger' },
  replaced: { label: 'Đã thay thế', tone: 'info' },
  expired: { label: 'Đã hết hạn / Tạm ngừng', tone: 'warning' },
};

const QR_HISTORY_ACTION_LABEL: Record<LocationQrHistory['action'], string> = {
  created: 'Tạo mới',
  deleted: 'Xóa mã',
  updated: 'Cập nhật',
  revoked: 'Thu hồi',
  replaced: 'Thay thế',
  reactivated: 'Kích hoạt lại',
  auto_revoked_room_changed: 'Tự thu hồi (đổi phòng)',
};

const ROLE_LABEL: Record<string, string> = {
  admin: 'Quản trị viên',
  doctor: 'Bác sĩ',
  patient: 'Bệnh nhân',
};

export function AdminLocationQrPanel({
  adminId,
  branchId,
  branches = [],
  allBuildings,
  allFloors,
  bundle: suppliedBundle,
  scope = ALL_INDOOR_SCOPE,
  onScopeChange,
  onBranchChange,
}: {
  adminId: string;
  branchId: string;
  branches?: readonly Branch[];
  allBuildings?: readonly IndoorBuilding[];
  allFloors?: readonly IndoorFloor[];
  bundle: IndoorMapBundle | null;
  scope?: IndoorScope;
  onScopeChange?: (scope: IndoorScope) => void;
  onBranchChange?: (branchId: string) => void;
}) {
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop, isTablet } = useResponsiveLayout();
  const { data: publishedBundle } = usePublishedIndoorMap(branchId);
  const bundle = suppliedBundle?.version.status === 'published' ? suppliedBundle : publishedBundle ?? suppliedBundle ?? null;
  const [committedQrs, setCommittedQrs] = useState<{ source: LocationQrCode[] | undefined; rows: LocationQrCode[] }>({
    source: undefined,
    rows: [],
  });

  // View & filter state
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [groupBy, setGroupBy] = useState<QrGroupBy>('none');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [showFilters, setShowFilters] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [page, setPage] = useState(1);

  const [filter, setFilter] = useState<QrFilterCriteria>(() => ({
    ...DEFAULT_QR_FILTER,
    branchId,
    buildingId: scope.buildingId,
    floorId: scope.floorId,
  }));

  // Keep branchId synced when parent switches branch, while allowing explicit 'all' selection inside QR panel
  const [allBranchesMode, setAllBranchesMode] = useState(false);
  const effectiveFilterBranchId = allBranchesMode ? '' : (filter.branchId || branchId);

  const { data: qrs, loading: qrsLoading, error: qrsError, reload: reloadQrs } = useAdminLocationQrs(
    adminId,
    effectiveFilterBranchId || undefined,
  );
  const { data: qrHistory, reload: reloadHistory } = useAdminLocationQrHistory(
    adminId,
    effectiveFilterBranchId || undefined,
  );

  const [hiddenQrIds, setHiddenQrIds] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LocationQrCode | null>(null);
  const [previewQrId, setPreviewQrId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<LocationQrCode | null>(null);
  const [editTarget, setEditTarget] = useState<LocationQrCode | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editHint, setEditHint] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Create form state
  const [qrType, setQrType] = useState<Exclude<LocationQrType, 'doctor_room'>>('room');
  const [label, setLabel] = useState('');
  const [hint, setHint] = useState('');
  const [createBuildingId, setCreateBuildingId] = useState('');
  const [createFloorId, setCreateFloorId] = useState('');
  const [createRoomId, setCreateRoomId] = useState('');
  const [createNodeId, setCreateNodeId] = useState('');

  // Mutations
  const createMut = useAdminCreateLocationQr();
  const updateMut = useAdminUpdateLocationQr();
  const revokeMut = useAdminRevokeLocationQr();
  const replaceMut = useAdminReplaceLocationQr();
  const reactivateMut = useAdminReactivateLocationQr();
  const deleteMut = useAdminDeleteLocationQr();

  const buildings = useMemo(
    () => (allBuildings && allBuildings.length > 0 ? [...allBuildings] : (suppliedBundle ?? bundle)?.buildings ?? []),
    [allBuildings, suppliedBundle, bundle],
  );
  const floors = useMemo(
    () => (allFloors && allFloors.length > 0 ? [...allFloors] : (suppliedBundle ?? bundle)?.floors ?? []),
    [allFloors, suppliedBundle, bundle],
  );
  const objects = useMemo(() => (suppliedBundle ?? bundle)?.objects ?? [], [suppliedBundle, bundle]);
  const nodes = useMemo(() => (suppliedBundle ?? bundle)?.nodes ?? [], [suppliedBundle, bundle]);

  const visibleQrs = useMemo(() => {
    const byId = new Map((qrs ?? []).map((q) => [q.id, q]));
    for (const q of committedQrs.source === qrs ? committedQrs.rows : []) {
      const stored = byId.get(q.id);
      if (!stored || stored.updated_at <= q.updated_at) byId.set(q.id, q);
    }
    return [...byId.values()]
      .filter((q) => !q.deleted_at && !hiddenQrIds.includes(q.id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [qrs, committedQrs, hiddenQrIds]);

  const lookupCtx = useMemo(
    () => ({ branches, buildings, floors, objects, nodes }),
    [branches, buildings, floors, objects, nodes],
  );

  // Cascading filter options (Branch -> Building -> Floor -> Room)
  const filterBuildings = useMemo(
    () => buildingsForBranch(buildings, effectiveFilterBranchId),
    [buildings, effectiveFilterBranchId],
  );
  const filterFloors = useMemo(
    () => floorsForScope(floors, buildings, effectiveFilterBranchId, filter.buildingId),
    [floors, buildings, effectiveFilterBranchId, filter.buildingId],
  );
  const filterRooms = useMemo(
    () =>
      roomsForScope(objects, effectiveFilterBranchId, filter.buildingId, filter.floorId).filter(
        (o) =>
          o.object_type === 'room' ||
          o.object_type === 'doctor_office' ||
          o.object_type === 'reception' ||
          o.object_type === 'lab' ||
          o.object_type === 'ultrasound' ||
          o.object_type === 'xray' ||
          o.object_type === 'pharmacy' ||
          o.object_type === 'payment',
      ),
    [objects, effectiveFilterBranchId, filter.buildingId, filter.floorId],
  );

  const availableVersions = useMemo(() => extractQrVersions(visibleQrs), [visibleQrs]);

  const effectiveCriteria = useMemo<QrFilterCriteria>(
    () => ({
      ...filter,
      branchId: effectiveFilterBranchId,
    }),
    [filter, effectiveFilterBranchId],
  );

  const filteredQrs = useMemo(
    () => filterLocationQrs(visibleQrs, effectiveCriteria, lookupCtx),
    [visibleQrs, effectiveCriteria, lookupCtx],
  );

  const pageSize = viewMode === 'grid' ? (isDesktop ? 9 : 6) : 10;
  const paged = useMemo(() => paginateList(filteredQrs, page, pageSize), [filteredQrs, page, pageSize]);

  const groupedSections = useMemo(
    () => groupLocationQrs(filteredQrs, groupBy, lookupCtx, QR_TYPE_LABEL),
    [filteredQrs, groupBy, lookupCtx],
  );

  const remember = (...updated: LocationQrCode[]) =>
    setCommittedQrs((previous) => ({
      source: qrs,
      rows: [
        ...(previous.source === qrs ? previous.rows : []).filter((q) => !updated.some((next) => next.id === q.id)),
        ...updated,
      ],
    }));

  // Create form cascading options
  const createFloors = useMemo(
    () => (bundle?.floors ?? []).filter((f) => f.building_id === createBuildingId),
    [bundle, createBuildingId],
  );
  const createRooms = useMemo(
    () =>
      (bundle?.objects ?? []).filter(
        (o) =>
          o.is_active &&
          o.is_visible &&
          !o.is_restricted &&
          o.metadata?.catalog_deleted !== true &&
          o.building_id === createBuildingId &&
          (o.object_type === 'room' || o.object_type === 'doctor_office' || o.object_type === 'reception') &&
          o.floor_id === createFloorId,
      ),
    [bundle, createBuildingId, createFloorId],
  );
  const createNodes = useMemo(
    () => (bundle?.nodes ?? []).filter((n) => n.is_active && n.building_id === createBuildingId && n.floor_id === createFloorId),
    [bundle, createBuildingId, createFloorId],
  );

  const previewQr = useMemo(
    () => visibleQrs.find((q) => q.id === previewQrId) ?? null,
    [visibleQrs, previewQrId],
  );

  const closePreview = useCallback(() => setPreviewQrId(null), []);
  useEscapeKey(previewQr !== null, closePreview);

  const resolveMeta = useCallback(
    (qr: LocationQrCode) => {
      const branch = branches.find((b) => b.id === qr.branch_id);
      const bld = qr.building_id ? buildings.find((b) => b.id === qr.building_id) : undefined;
      const fl = qr.floor_id ? floors.find((f) => f.id === qr.floor_id) : undefined;
      const rm = qr.room_object_id ? objects.find((o) => o.id === qr.room_object_id) : undefined;
      const nd = qr.node_id ? nodes.find((n) => n.id === qr.node_id) : undefined;
      return {
        branchName: branch?.name ?? 'Chi nhánh hiện tại',
        buildingName: bld ? `${bld.code} · ${bld.name}` : 'Toàn chi nhánh',
        floorName: fl ? fl.name : '—',
        roomName: rm
          ? `${rm.code ? `${rm.code} · ` : ''}${rm.name}`
          : qr.room_code
            ? `Phòng ${qr.room_code}`
            : nd?.label
              ? `Điểm: ${nd.label}`
              : 'Khu vực chung',
      };
    },
    [branches, buildings, floors, objects, nodes],
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filter.buildingId) count++;
    if (filter.floorId) count++;
    if (filter.roomId) count++;
    if (filter.qrType !== 'all') count++;
    if (filter.status !== 'all') count++;
    if (filter.version !== 'all') count++;
    if (filter.query.trim()) count++;
    return count;
  }, [filter]);

  const handleResetFilters = () => {
    setAllBranchesMode(false);
    setFilter({
      ...DEFAULT_QR_FILTER,
      branchId,
    });
    setPage(1);
    onScopeChange?.(ALL_INDOOR_SCOPE);
  };

  const handleCopyContent = async (qr: LocationQrCode) => {
    try {
      await Clipboard.setStringAsync(qr.token);
      toast({ tone: 'success', title: 'Đã sao chép mã QR', description: qr.token });
    } catch {
      toast({ tone: 'error', title: 'Không thể sao chép nội dung QR' });
    }
  };

  const handleExportList = async () => {
    const lines = [
      'Ten_QR | Ma_QR | Loai | Trang_thai | Phien_ban | Chi_nhanh | Toa_nha | Tang | Phong_Vi_tri | Ngay_tao',
      ...filteredQrs.map((qr) => {
        const m = resolveMeta(qr);
        return [
          qr.label,
          qr.token,
          QR_TYPE_LABEL[qr.qr_type] ?? qr.qr_type,
          QR_STATUS_META[qr.status].label,
          `v${qr.version}`,
          m.branchName,
          m.buildingName,
          m.floorName,
          m.roomName,
          fmtDateTime(qr.created_at),
        ].join(' | ');
      }),
    ].join('\n');
    try {
      await Clipboard.setStringAsync(lines);
      toast({
        tone: 'success',
        title: `Đã sao chép danh sách ${filteredQrs.length} mã QR`,
        description: 'Bạn có thể dán trực tiếp vào Excel hoặc Google Sheets để in ấn và quản lý.',
      });
    } catch {
      toast({ tone: 'error', title: 'Không thể xuất danh sách QR' });
    }
  };

  const handleCreate = async () => {
    if (createMut.busy) return;
    if (!label.trim()) {
      toast({ tone: 'error', title: 'Thiếu nhãn hiển thị cho mã QR' });
      return;
    }
    const selectedRoom = qrType === 'room' || qrType === 'reception' ? createRooms.find((r) => r.id === createRoomId) ?? null : null;
    const selectedNode = qrType === 'indoor_location' ? createNodes.find((n) => n.id === createNodeId) ?? null : null;
    if (
      ((qrType === 'room' || qrType === 'reception') && !createNodes.some((n) => n.id === selectedRoom?.entry_node_id)) ||
      (qrType === 'indoor_location' && !selectedNode) ||
      (qrType === 'building' && !createBuildingId) ||
      (qrType === 'floor' && !createFloorId)
    ) {
      toast({
        tone: 'error',
        title: 'Chưa chọn vị trí QR hợp lệ',
        description: 'Chọn đúng tòa nhà, tầng và phòng hoặc điểm định vị trước khi tạo.',
      });
      return;
    }
    const res = await createMut.run(adminId, {
      qr_type: qrType,
      branch_id: effectiveFilterBranchId || branchId,
      building_id: qrType === 'branch' ? null : selectedRoom?.building_id || selectedNode?.building_id || createBuildingId || null,
      floor_id: qrType === 'branch' || qrType === 'building' ? null : selectedRoom?.floor_id || selectedNode?.floor_id || createFloorId || null,
      room_object_id: selectedRoom?.id ?? null,
      room_code: selectedRoom?.code ?? '',
      node_id: selectedNode?.id || selectedRoom?.entry_node_id || null,
      map_version_id: qrType === 'branch' ? null : bundle?.version.id ?? null,
      label: label.trim(),
      location_hint: hint.trim(),
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    remember(res.value);
    setCreateOpen(false);
    setLabel('');
    setHint('');
    setPreviewQrId(res.value.id);
    reloadQrs();
    reloadHistory();
    toast({ tone: 'success', title: 'Đã tạo mã QR định vị', description: res.value.label });
  };

  const handleSaveEdit = async () => {
    if (!editTarget || updateMut.busy) return;
    if (!editLabel.trim()) {
      toast({ tone: 'error', title: 'Tên / nhãn QR không được để trống' });
      return;
    }
    const res = await updateMut.run(adminId, editTarget.id, {
      label: editLabel.trim(),
      location_hint: editHint.trim(),
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    remember(res.value);
    setEditTarget(null);
    reloadQrs();
    reloadHistory();
    toast({ tone: 'success', title: 'Đã cập nhật thông tin QR', description: res.value.label });
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    const qr = revokeTarget;
    const key = `revoke:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await revokeMut.run(adminId, qr.id, revokeReason.trim() || 'Admin thu hồi mã QR');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      remember(res.value);
      setRevokeTarget(null);
      reloadQrs();
      reloadHistory();
      toast({ tone: 'info', title: 'Đã thu hồi mã QR', description: 'Mã QR cũ sẽ bị từ chối ngay khi bệnh nhân quét.' });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleReplace = async (qr: LocationQrCode) => {
    const key = `replace:${qr.id}`;
    if (busyKey === key || qr.status === 'replaced') return;
    setBusyKey(key);
    try {
      const res = await replaceMut.run(adminId, qr.id, revokeReason.trim() || 'Admin cấp mã QR thay thế');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      remember({ ...qr, status: 'replaced', replaced_by_id: res.value.id, updated_at: res.value.updated_at }, res.value);
      setPreviewQrId(res.value.id);
      reloadQrs();
      reloadHistory();
      toast({
        tone: 'success',
        title: 'Đã tạo mã QR thay thế',
        description: `Phiên bản mới v${res.value.version}. Mã cũ đã bị vô hiệu hóa.`,
      });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleReactivate = async (qr: LocationQrCode) => {
    const key = `reactivate:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await reactivateMut.run(adminId, qr.id, revokeReason.trim() || 'Admin kích hoạt lại mã QR');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      remember(res.value);
      reloadQrs();
      reloadHistory();
      toast({ tone: 'success', title: 'Đã kích hoạt lại mã QR', description: res.value.label });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteMut.busy) return;
    const res = await deleteMut.run(adminId, deleteTarget.id, revokeReason.trim());
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setHiddenQrIds((ids) => [...ids, deleteTarget.id]);
    if (previewQrId === deleteTarget.id) setPreviewQrId(null);
    setDeleteTarget(null);
    reloadQrs();
    reloadHistory();
    toast({ tone: 'success', title: 'Đã xóa mã QR', description: 'Tem cũ không còn hiệu lực. Lịch sử thay đổi vẫn được lưu.' });
  };

  const handleDownloadPng = async (qr: LocationQrCode) => {
    const key = `download:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const cells = encodeQr(qr.token);
      if (!cells) {
        toast({ tone: 'error', title: 'Không thể tạo ảnh QR' });
        return;
      }
      // Print-ready PNG with 12px/module and 4-module quiet zone for hospital posters/stickers
      const png = qrToPng(cells, 12, 4);
      const safeLabel = qr.room_code || qr.qr_type;
      const filename = `qr-${safeLabel}-${qr.id.slice(0, 8)}-v${qr.version}.png`;
      const saved = await savePng(filename, png);
      const ok = saved === 'saved' || saved === 'downloaded';
      toast({
        tone: ok ? 'success' : 'error',
        title: ok ? (saved === 'downloaded' ? 'Đã tải ảnh QR (PNG) để in' : 'Đã lưu ảnh QR (PNG)') : 'Không thể lưu ảnh QR',
        description: ok ? filename : 'Kiểm tra quyền lưu ảnh của thiết bị.',
      });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const buildMenuItems = (qr: LocationQrCode): ActionMenuItem[] => {
    const items: ActionMenuItem[] = [
      {
        id: 'edit',
        label: 'Chỉnh sửa thông tin',
        icon: 'create-outline',
        onPress: () => {
          setEditTarget(qr);
          setEditLabel(qr.label);
          setEditHint(qr.location_hint);
        },
      },
      {
        id: 'copy',
        label: 'Sao chép nội dung QR',
        icon: 'copy-outline',
        onPress: () => void handleCopyContent(qr),
      },
    ];
    if (qr.status === 'active') {
      items.push({
        id: 'replace',
        label: 'Thay thế (cấp mã mới)',
        icon: 'sync-outline',
        onPress: () => void handleReplace(qr),
      });
      items.push({
        id: 'revoke',
        label: 'Thu hồi mã QR',
        icon: 'ban-outline',
        tone: 'danger',
        onPress: () => {
          setRevokeReason('');
          setRevokeTarget(qr);
        },
      });
    } else {
      if (qr.status === 'revoked' && !qr.replaced_by_id) {
        items.push({
          id: 'reactivate',
          label: 'Kích hoạt lại mã QR',
          icon: 'refresh-circle-outline',
          tone: 'primary',
          onPress: () => void handleReactivate(qr),
        });
      }
      if (qr.status !== 'replaced') {
        items.push({
          id: 'reissue',
          label: 'Cấp lại mã thay thế',
          icon: 'sync-outline',
          onPress: () => void handleReplace(qr),
        });
      }
    }
    items.push({
      id: 'delete',
      label: 'Xóa mã QR',
      icon: 'trash-outline',
      tone: 'danger',
      onPress: () => {
        setRevokeReason('');
        setDeleteTarget(qr);
      },
    });
    return items;
  };

  const renderQrCard = (qr: LocationQrCode) => {
    const meta = resolveMeta(qr);
    const statusInfo = QR_STATUS_META[qr.status];
    const cells = encodeQr(qr.token);
    const isGrid = viewMode === 'grid';

    return (
      <View
        key={qr.id}
        testID={`location-qr-row-${qr.id}`}
        style={[
          isGrid ? styles.qrGridCard : styles.qrListCard,
          isGrid && (isDesktop ? styles.gridCol3 : isTablet ? styles.gridCol2 : styles.gridCol1),
          { borderColor: theme.border, backgroundColor: theme.surface },
        ]}>
        {/* Visual Scannable QR Preview with Quiet Zone */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Xem lớn mã QR ${qr.label}`}
          onPress={() => setPreviewQrId(qr.id)}
          style={[styles.qrThumbWrap, isGrid ? styles.qrThumbGrid : styles.qrThumbList]}>
          {cells ? (
            <View style={styles.quietZoneFrame}>
              <QrCode cells={cells} cellSize={isGrid ? 4 : 4} label={qr.label} />
            </View>
          ) : (
            <View style={[styles.qrInvalidBox, { backgroundColor: theme.dangerSoft }]}>
              <Icon name="alert-circle-outline" size={28} color="danger" />
              <ThemedText type="caption" themeColor="danger">
                Không hợp lệ
              </ThemedText>
            </View>
          )}
        </Pressable>

        {/* Metadata */}
        <View style={styles.qrInfoCol}>
          <View style={styles.rowBetween}>
            <View style={styles.flex}>
              <ThemedText type="smallBold" numberOfLines={2}>
                {qr.label}
              </ThemedText>
              <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                {QR_TYPE_LABEL[qr.qr_type] ?? qr.qr_type} · Phiên bản v{qr.version}
              </ThemedText>
            </View>
            <StatusBadge label={statusInfo.label} tone={statusInfo.tone} />
          </View>

          <View style={[styles.metaGrid, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              <ThemedText type="caption" style={styles.metaKey}>Chi nhánh: </ThemedText>
              {meta.branchName}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              <ThemedText type="caption" style={styles.metaKey}>Tòa nhà: </ThemedText>
              {meta.buildingName}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              <ThemedText type="caption" style={styles.metaKey}>Tầng: </ThemedText>
              {meta.floorName}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              <ThemedText type="caption" style={styles.metaKey}>Phòng / Vị trí: </ThemedText>
              {meta.roomName}
            </ThemedText>
            {qr.location_hint ? (
              <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                <ThemedText type="caption" style={styles.metaKey}>Ghi chú dán: </ThemedText>
                {qr.location_hint}
              </ThemedText>
            ) : null}
          </View>

          <ThemedText type="caption" themeColor="textTertiary" numberOfLines={1} selectable>
            Mã: {qr.token}
          </ThemedText>
          <ThemedText type="caption" themeColor="textTertiary">
            Tạo ngày {fmtDateTime(qr.created_at)} · Người tạo: {ROLE_LABEL[qr.created_by_role] ?? qr.created_by_role}
          </ThemedText>

          {qr.revoke_reason ? (
            <ThemedText type="caption" themeColor="danger">
              Lý do: {qr.revoke_reason}
            </ThemedText>
          ) : null}

          {/* Primary Actions + Three-Dot Overflow Menu */}
          <View style={styles.cardActions}>
            <Button
              title="Xem lớn"
              icon="expand-outline"
              size="sm"
              variant="secondary"
              onPress={() => setPreviewQrId(qr.id)}
            />
            <Button
              title="Tải PNG"
              icon="download-outline"
              size="sm"
              variant="secondary"
              loading={busyKey === `download:${qr.id}`}
              onPress={() => void handleDownloadPng(qr)}
            />
            <Button
              title="Sao chép"
              icon="copy-outline"
              size="sm"
              variant="ghost"
              onPress={() => void handleCopyContent(qr)}
            />
            <ActionMenu
              compact
              title={qr.label}
              accessibilityLabel={`Thao tác cho ${qr.label}`}
              items={buildMenuItems(qr)}
            />
          </View>
        </View>
      </View>
    );
  };

  // Stats summary
  const activeCount = useMemo(() => visibleQrs.filter((q) => q.status === 'active').length, [visibleQrs]);
  const revokedCount = useMemo(() => visibleQrs.filter((q) => q.status === 'revoked').length, [visibleQrs]);
  const replacedCount = useMemo(() => visibleQrs.filter((q) => q.status === 'replaced').length, [visibleQrs]);

  return (
    <View style={styles.section}>
      {/* Top Toolbar Card */}
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Quản lý QR & Điểm định vị ({filteredQrs.length}/{visibleQrs.length})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Đang hoạt động: {activeCount} · Đã thu hồi: {revokedCount} · Đã thay thế: {replacedCount}
            </ThemedText>
          </View>
          <View style={styles.toolbarButtons}>
            <Button
              title="Tạo QR mới"
              icon="add-circle-outline"
              size="sm"
              onPress={() => {
                setCreateBuildingId(filter.buildingId || scope.buildingId || '');
                setCreateFloorId(filter.floorId || scope.floorId || '');
                setCreateRoomId('');
                setCreateNodeId('');
                setCreateOpen(true);
              }}
            />
            <Button
              title={showFilters ? 'Ẩn bộ lọc' : `Bộ lọc${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}`}
              icon="funnel-outline"
              size="sm"
              variant="secondary"
              onPress={() => setShowFilters((v) => !v)}
            />
            <Button
              title="Tải danh sách"
              icon="document-text-outline"
              size="sm"
              variant="secondary"
              disabled={filteredQrs.length === 0}
              onPress={() => void handleExportList()}
            />
            <Button
              title="Làm mới"
              icon="refresh-outline"
              size="sm"
              variant="secondary"
              onPress={() => {
                reloadQrs();
                reloadHistory();
              }}
            />
          </View>
        </View>

        {!bundle ? (
          <Notice tone="warning">
            Chưa có sơ đồ chính thức cho chi nhánh này. Bạn vẫn có thể tạo QR cơ sở; hãy xuất bản sơ đồ 2D/3D để tạo QR tòa, tầng và phòng khám.
          </Notice>
        ) : null}

        {/* Quick Search + View Mode + Group By */}
        <View style={styles.controlsRow}>
          <View style={styles.searchFlex}>
            <TextField
              label="Tìm kiếm QR nhanh"
              icon="search-outline"
              value={filter.query}
              onChangeText={(q) => {
                setFilter((prev) => ({ ...prev, query: q }));
                setPage(1);
              }}
              placeholder="Tên đối tượng, mã QR, số phòng, tòa, vị trí dán…"
            />
          </View>
          <View style={styles.groupField}>
            <SelectField
              label="Nhóm theo vị trí"
              value={groupBy}
              onChange={(v) => setGroupBy(v as QrGroupBy)}
              options={[
                { value: 'none', label: 'Không nhóm (phân trang)' },
                { value: 'branch', label: 'Theo chi nhánh' },
                { value: 'building', label: 'Theo tòa nhà' },
                { value: 'floor', label: 'Theo tầng' },
                { value: 'room', label: 'Theo phòng / khu vực' },
                { value: 'type', label: 'Theo loại đối tượng' },
              ]}
            />
          </View>
          <View style={styles.viewToggleWrap}>
            <ThemedText type="label" themeColor="textSecondary">
              Chế độ xem
            </ThemedText>
            <Segmented
              value={viewMode}
              onChange={(v) => {
                setViewMode(v);
                setPage(1);
              }}
              options={[
                { id: 'grid', label: 'Lưới', icon: 'grid-outline' },
                { id: 'list', label: 'Danh sách', icon: 'list-outline' },
              ]}
            />
          </View>
        </View>

        {/* 7 Cascading Filters */}
        {showFilters ? (
          <View style={[styles.filterBox, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.rowBetween}>
              <ThemedText type="smallBold">Bộ lọc liên kết (Chi nhánh → Tòa nhà → Tầng → Phòng)</ThemedText>
              {activeFilterCount > 0 || allBranchesMode ? (
                <Button title="Đặt lại bộ lọc" icon="close-circle-outline" size="sm" variant="ghost" onPress={handleResetFilters} />
              ) : null}
            </View>

            <View style={styles.filterGrid}>
              {branches.length > 0 ? (
                <View style={styles.filterItem}>
                  <SelectField
                    label="1. Chi nhánh"
                    value={allBranchesMode ? '__all__' : effectiveFilterBranchId}
                    options={[
                      { value: '__all__', label: 'Tất cả chi nhánh' },
                      ...branches.map((b) => ({ value: b.id, label: b.name })),
                    ]}
                    onChange={(val) => {
                      if (val === '__all__') {
                        setAllBranchesMode(true);
                        setFilter((prev) => ({ ...prev, branchId: '', buildingId: '', floorId: '', roomId: '' }));
                      } else {
                        setAllBranchesMode(false);
                        setFilter((prev) => ({ ...prev, branchId: val, buildingId: '', floorId: '', roomId: '' }));
                        onBranchChange?.(val);
                      }
                      onScopeChange?.(ALL_INDOOR_SCOPE);
                      setPage(1);
                    }}
                  />
                </View>
              ) : null}

              <View style={styles.filterItem}>
                <SelectField
                  label="2. Tòa nhà"
                  value={filter.buildingId}
                  options={[
                    { value: '', label: 'Tất cả tòa nhà' },
                    ...filterBuildings.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
                  ]}
                  onChange={(buildingId) => {
                    setFilter((prev) => ({ ...prev, buildingId, floorId: '', roomId: '' }));
                    onScopeChange?.({ ...scope, buildingId, floorId: '' });
                    setPage(1);
                  }}
                />
              </View>

              <View style={styles.filterItem}>
                <SelectField
                  label="3. Tầng"
                  value={filter.floorId}
                  options={[
                    { value: '', label: 'Tất cả tầng' },
                    ...filterFloors.map((f) => ({
                      value: f.id,
                      label: f.name,
                      description: buildings.find((b) => b.id === f.building_id)?.name,
                    })),
                  ]}
                  onChange={(floorId) => {
                    setFilter((prev) => ({ ...prev, floorId, roomId: '' }));
                    onScopeChange?.({ ...scope, floorId });
                    setPage(1);
                  }}
                />
              </View>

              <View style={styles.filterItem}>
                <SelectField
                  label="4. Phòng / Khu vực"
                  value={filter.roomId}
                  options={[
                    { value: '', label: 'Tất cả phòng / khu vực' },
                    ...filterRooms.map((r) => ({ value: r.id, label: `${r.code ? `${r.code} · ` : ''}${r.name}` })),
                  ]}
                  onChange={(roomId) => {
                    setFilter((prev) => ({ ...prev, roomId }));
                    setPage(1);
                  }}
                />
              </View>

              <View style={styles.filterItem}>
                <SelectField
                  label="5. Loại QR"
                  value={filter.qrType}
                  options={[
                    { value: 'all', label: 'Tất cả loại QR' },
                    ...Object.entries(QR_TYPE_LABEL).map(([value, lbl]) => ({ value, label: lbl })),
                  ]}
                  onChange={(qrType) => {
                    setFilter((prev) => ({ ...prev, qrType: qrType as QrFilterCriteria['qrType'] }));
                    setPage(1);
                  }}
                />
              </View>

              <View style={styles.filterItem}>
                <SelectField
                  label="6. Trạng thái QR"
                  value={filter.status}
                  options={[
                    { value: 'all', label: 'Tất cả trạng thái' },
                    ...Object.entries(QR_STATUS_META).map(([value, info]) => ({ value, label: info.label })),
                  ]}
                  onChange={(status) => {
                    setFilter((prev) => ({ ...prev, status: status as QrFilterCriteria['status'] }));
                    setPage(1);
                  }}
                />
              </View>

              <View style={styles.filterItem}>
                <SelectField
                  label="7. Phiên bản QR"
                  value={filter.version}
                  options={[
                    { value: 'all', label: 'Tất cả phiên bản' },
                    ...availableVersions.map((v) => ({ value: String(v), label: `Phiên bản v${v}` })),
                  ]}
                  onChange={(version) => {
                    setFilter((prev) => ({ ...prev, version }));
                    setPage(1);
                  }}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Card>

      {/* Main QR Content: Error / Loading / Empty / Grouped / Paginated Grid or List */}
      {qrsError ? (
        <ErrorState onRetry={reloadQrs} description="Chưa tải được danh sách QR từ Supabase. Thử tải lại." />
      ) : qrsLoading && !qrs ? (
        <SkeletonList count={3} />
      ) : filteredQrs.length === 0 ? (
        <Card style={styles.card}>
          <EmptyState
            icon="qr-code-outline"
            title="Không có QR phù hợp"
            description={
              activeFilterCount > 0
                ? 'Không tìm thấy mã QR nào khớp với bộ lọc hiện tại. Hãy đặt lại bộ lọc hoặc tạo mã QR mới.'
                : 'Chưa có mã QR nào trong khu vực này. Nhấn "Tạo QR mới" để khởi tạo.'
            }
          />
          {activeFilterCount > 0 ? (
            <Button title="Xóa toàn bộ bộ lọc" variant="secondary" onPress={handleResetFilters} />
          ) : null}
        </Card>
      ) : groupBy !== 'none' ? (
        <View style={styles.section}>
          {groupedSections.map((group) => {
            const collapsed = !!collapsedGroups[group.key];
            return (
              <Card key={group.key} style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                  }
                  style={styles.groupHeader}>
                  <Icon name={collapsed ? 'chevron-forward' : 'chevron-down'} size={18} color="primary" />
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">{group.title}</ThemedText>
                    {group.subtitle ? (
                      <ThemedText type="caption" themeColor="textSecondary">
                        {group.subtitle}
                      </ThemedText>
                    ) : null}
                  </View>
                  <StatusBadge label={`${group.items.length} QR`} tone="info" icon="qr-code-outline" />
                </Pressable>
                {!collapsed ? (
                  <View style={viewMode === 'grid' ? styles.qrGridContainer : styles.qrListContainer}>
                    {group.items.map((qr) => renderQrCard(qr))}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      ) : (
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <ThemedText type="caption" themeColor="textSecondary">
              Hiển thị {paged.startIndex}–{paged.endIndex} / {paged.totalItems} mã QR
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Trang {paged.page} / {paged.totalPages}
            </ThemedText>
          </View>

          <View style={viewMode === 'grid' ? styles.qrGridContainer : styles.qrListContainer}>
            {paged.items.map((qr) => renderQrCard(qr))}
          </View>

          {paged.totalPages > 1 ? (
            <View style={styles.paginationBar}>
              <Button
                title="Trang trước"
                icon="chevron-back"
                size="sm"
                variant="secondary"
                disabled={paged.page <= 1}
                onPress={() => setPage((p) => Math.max(1, p - 1))}
              />
              <ThemedText type="smallBold">
                Trang {paged.page} / {paged.totalPages}
              </ThemedText>
              <Button
                title="Trang sau"
                icon="chevron-forward"
                size="sm"
                variant="secondary"
                disabled={paged.page >= paged.totalPages}
                onPress={() => setPage((p) => Math.min(paged.totalPages, p + 1))}
              />
            </View>
          ) : null}
        </Card>
      )}

      {/* Collapsible Audit History */}
      {(qrHistory ?? []).length > 0 ? (
        <Card style={styles.card}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowHistory((v) => !v)}
            style={styles.rowBetween}>
            <ThemedText type="smallBold">
              Lịch sử tạo & thay đổi QR ({qrHistory!.length})
            </ThemedText>
            <Icon name={showHistory ? 'chevron-up' : 'chevron-down'} size={18} color="textSecondary" />
          </Pressable>
          {showHistory ? (
            <FlatList
              data={qrHistory!.slice(0, 30)}
              keyExtractor={(h) => String(h.id)}
              nestedScrollEnabled
              style={styles.historyList}
              renderItem={({ item: h }) => (
                <View style={[styles.historyRow, { borderBottomColor: theme.borderSubtle }]}>
                  <ThemedText type="caption" themeColor="text">
                    [{fmtDateTime(h.created_at)}] {QR_HISTORY_ACTION_LABEL[h.action]} ({h.actor_name || h.actor_role})
                  </ThemedText>
                  {h.reason ? (
                    <ThemedText type="caption" themeColor="textSecondary">
                      {h.reason}
                    </ThemedText>
                  ) : null}
                </View>
              )}
            />
          ) : null}
        </Card>
      ) : null}

      {/* LARGE PRINT-READY QR MODAL */}
      {previewQr ? (
        <Modal visible transparent animationType="fade" onRequestClose={closePreview}>
          <View style={[styles.modalBackdrop, { backgroundColor: theme.overlay }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closePreview} accessibilityLabel="Đóng xem lớn QR" />
            <View style={[styles.largeModalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <ScrollView contentContainerStyle={styles.largeModalContent}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <ThemedText type="subtitle">{previewQr.label}</ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {QR_TYPE_LABEL[previewQr.qr_type] ?? previewQr.qr_type} · Phiên bản v{previewQr.version}
                    </ThemedText>
                  </View>
                  <StatusBadge label={QR_STATUS_META[previewQr.status].label} tone={QR_STATUS_META[previewQr.status].tone} />
                </View>

                <View style={styles.largeQrFrame}>
                  {(() => {
                    const cells = encodeQr(previewQr.token);
                    return cells ? <QrCode cells={cells} cellSize={7} label={previewQr.label} /> : null;
                  })()}
                  <ThemedText type="smallBold" style={styles.printCaption}>
                    {previewQr.label}
                  </ThemedText>
                  <ThemedText type="caption" style={styles.printSubCaption}>
                    {(() => {
                      const m = resolveMeta(previewQr);
                      return `${m.branchName} · ${m.buildingName} · ${m.floorName} · ${m.roomName}`;
                    })()}
                  </ThemedText>
                </View>

                <View style={[styles.metaGrid, { backgroundColor: theme.backgroundElement }]}>
                  {(() => {
                    const m = resolveMeta(previewQr);
                    return (
                      <>
                        <ThemedText type="small">Chi nhánh: {m.branchName}</ThemedText>
                        <ThemedText type="small">Tòa nhà: {m.buildingName}</ThemedText>
                        <ThemedText type="small">Tầng: {m.floorName}</ThemedText>
                        <ThemedText type="small">Phòng / Vị trí: {m.roomName}</ThemedText>
                        {previewQr.location_hint ? (
                          <ThemedText type="small">Vị trí dán: {previewQr.location_hint}</ThemedText>
                        ) : null}
                        <ThemedText type="caption" themeColor="textSecondary" selectable>
                          Nội dung mã: {previewQr.token}
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Ngày tạo: {fmtDateTime(previewQr.created_at)} · Người tạo: {ROLE_LABEL[previewQr.created_by_role] ?? previewQr.created_by_role}
                        </ThemedText>
                      </>
                    );
                  })()}
                </View>

                <View style={styles.cardActions}>
                  <Button
                    title="Tải PNG để in"
                    icon="download-outline"
                    loading={busyKey === `download:${previewQr.id}`}
                    onPress={() => void handleDownloadPng(previewQr)}
                  />
                  <Button
                    title="Sao chép mã"
                    icon="copy-outline"
                    variant="secondary"
                    onPress={() => void handleCopyContent(previewQr)}
                  />
                  <ActionMenu title={previewQr.label} items={buildMenuItems(previewQr)} />
                  <Button title="Đóng" variant="ghost" onPress={closePreview} />
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* CREATE QR DIALOG */}
      <ConfirmDialog
        open={createOpen}
        title="Tạo mã QR định vị mới"
        confirmLabel="Sinh mã QR mới"
        loading={createMut.busy}
        onClose={() => setCreateOpen(false)}
        onConfirm={() => void handleCreate()}>
        <ThemedText type="smallBold">Loại mã QR cần tạo</ThemedText>
        <View style={styles.chipRow}>
          {QR_TYPE_OPTIONS.map((opt) => (
            <Pressable
              key={opt.id}
              accessibilityRole="button"
              disabled={!bundle && opt.id !== 'branch'}
              onPress={() => {
                setQrType(opt.id);
                setCreateRoomId('');
                setCreateNodeId('');
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: qrType === opt.id ? theme.primary : theme.backgroundElement,
                  borderColor: qrType === opt.id ? theme.primary : theme.border,
                  opacity: !bundle && opt.id !== 'branch' ? 0.45 : 1,
                },
              ]}>
              <ThemedText type="caption" style={{ color: qrType === opt.id ? theme.onPrimary : theme.text, fontWeight: '700' }}>
                {opt.label}
              </ThemedText>
            </Pressable>
          ))}
        </View>

        {qrType !== 'branch' ? (
          <SelectField
            label="Tòa nhà của QR"
            value={createBuildingId}
            options={(bundle?.buildings ?? buildings).map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))}
            onChange={(value) => {
              setCreateBuildingId(value);
              setCreateFloorId('');
              setCreateRoomId('');
              setCreateNodeId('');
            }}
          />
        ) : null}
        {qrType !== 'branch' && qrType !== 'building' ? (
          <SelectField
            label="Tầng của QR"
            value={createFloorId}
            options={createFloors.map((f) => ({ value: f.id, label: f.name }))}
            onChange={(value) => {
              setCreateFloorId(value);
              setCreateRoomId('');
              setCreateNodeId('');
            }}
          />
        ) : null}
        {qrType === 'room' || qrType === 'reception' ? (
          <SelectField
            label="Phòng / quầy liên kết QR"
            value={createRoomId}
            options={createRooms.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }))}
            onChange={(value) => {
              setCreateRoomId(value);
              const room = createRooms.find((r) => r.id === value);
              if (room && !label.trim()) setLabel(`${room.code} · ${room.name}`);
            }}
          />
        ) : null}
        {qrType === 'indoor_location' ? (
          <SelectField
            label="Điểm định vị của QR"
            value={createNodeId}
            options={createNodes.map((n) => ({ value: n.id, label: n.label || n.id }))}
            onChange={(value) => {
              setCreateNodeId(value);
              const node = createNodes.find((n) => n.id === value);
              if (node && !label.trim()) setLabel(node.label);
            }}
          />
        ) : null}

        <TextField
          label="Tên điểm / Nhãn QR *"
          value={label}
          onChangeText={setLabel}
          placeholder="VD: QR Phòng khám A201 / Quầy tiếp đón Tầng 1"
        />
        <TextField
          label="Ghi chú vị trí dán QR"
          value={hint}
          onChangeText={setHint}
          placeholder="VD: Dán tại cột bên phải cửa thang máy"
        />
      </ConfirmDialog>

      {/* REVOKE DIALOG */}
      <ConfirmDialog
        open={revokeTarget !== null}
        title="Xác nhận thu hồi mã QR?"
        message={`Mã QR "${revokeTarget?.label ?? ''}" sẽ ngừng hiệu lực ngay lập tức và bệnh nhân không thể dùng mã này để định vị nữa.`}
        confirmLabel="Xác nhận thu hồi"
        cancelLabel="Hủy"
        tone="danger"
        loading={revokeTarget !== null && busyKey === `revoke:${revokeTarget.id}`}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => void handleConfirmRevoke()}>
        <TextField label="Lý do thu hồi (tùy chọn)" value={revokeReason} onChangeText={setRevokeReason} />
      </ConfirmDialog>

      {/* DELETE DIALOG */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Xóa mã QR"
        message={`Xóa “${deleteTarget?.label ?? ''}” khỏi danh sách. Tem đã in sẽ ngừng hiệu lực và không thể kích hoạt lại. Lịch sử vẫn được giữ.`}
        confirmLabel="Xóa mã QR"
        tone="danger"
        loading={deleteMut.busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}>
        <TextField label="Lý do xóa (tùy chọn)" value={revokeReason} onChangeText={setRevokeReason} />
      </ConfirmDialog>

      {/* EDIT DIALOG */}
      <ConfirmDialog
        open={editTarget !== null}
        title="Chỉnh sửa thông tin QR"
        confirmLabel="Lưu thay đổi"
        cancelLabel="Hủy"
        loading={updateMut.busy}
        onClose={() => setEditTarget(null)}
        onConfirm={() => void handleSaveEdit()}>
        <TextField label="Tên điểm / Nhãn QR *" value={editLabel} onChangeText={setEditLabel} />
        <TextField
          label="Ghi chú vị trí dán QR"
          value={editHint}
          onChangeText={setEditHint}
          placeholder="Ví dụ: Cột bên phải cửa thang máy"
        />
      </ConfirmDialog>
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
  toolbarButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    alignItems: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    alignItems: 'flex-end',
  },
  searchFlex: { flexGrow: 2, flexBasis: 240, minWidth: 200 },
  groupField: { flexGrow: 1, flexBasis: 200, minWidth: 180 },
  viewToggleWrap: { gap: Spacing.one + 2, minWidth: 200 },
  filterBox: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: Spacing.sm,
  },
  filterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  filterItem: {
    flexGrow: 1,
    flexBasis: 190,
    minWidth: 170,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: 44,
  },
  qrGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  qrListContainer: {
    gap: Spacing.sm,
  },
  qrGridCard: {
    borderWidth: 1,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  gridCol3: { flexBasis: '31%', flexGrow: 1, minWidth: 290 },
  gridCol2: { flexBasis: '47%', flexGrow: 1, minWidth: 270 },
  gridCol1: { width: '100%' },
  qrListCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderWidth: 1,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.md,
    gap: Spacing.md,
    alignItems: 'center',
  },
  qrThumbWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrThumbGrid: {
    width: '100%',
    paddingVertical: Spacing.xs,
  },
  qrThumbList: {
    minWidth: 180,
  },
  quietZoneFrame: {
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrInvalidBox: {
    width: 168,
    height: 168,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  qrInfoCol: {
    flex: 1,
    minWidth: 220,
    gap: Spacing.xs + 2,
  },
  metaGrid: {
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    gap: 3,
  },
  metaKey: { fontWeight: '700' },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    alignItems: 'center',
    paddingTop: Spacing.xs,
  },
  paginationBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.sm,
  },
  historyList: { maxHeight: 220 },
  historyRow: {
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
    gap: 2,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2, alignItems: 'center' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  largeModalCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '92%',
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  largeModalContent: {
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  largeQrFrame: {
    backgroundColor: '#FFFFFF',
    padding: Spacing.lg,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  printCaption: { color: '#0F172A', textAlign: 'center', marginTop: Spacing.xs },
  printSubCaption: { color: '#475569', textAlign: 'center' },
});
