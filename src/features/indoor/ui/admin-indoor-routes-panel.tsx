import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  analyzeInterFloorConnectivity,
  DEFAULT_PATHWAY_FILTER,
  filterPathways,
  floorsForScope,
  paginateList,
  type PathwayCategory,
  type PathwayFilterCriteria,
} from '@/core/domain/indoor-admin-filters';
import { computeIndoorRoute } from '@/core/domain/indoor-routing';
import type {
  IndoorMapBundle,
  IndoorNavEdge,
  IndoorNavEdgeType,
  IndoorNavNode,
  IndoorRoute,
  IndoorRouteCriteria,
  IndoorValidationReport,
} from '@/core/domain/indoor-types';
import { validateIndoorMapBundle } from '@/core/domain/indoor-validation';
import { useAdminToggleEdgeStatus } from '@/features/indoor/hooks/use-indoor';
import { INDOOR_EDGE_LABEL } from '@/features/indoor/ui/indoor-labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ActionMenu } from '@/shared/ui/action-menu';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox } from '@/shared/ui/checkbox';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { SelectField } from '@/shared/ui/select-field';
import { StatusBadge } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const EDGE_TYPE_OPTIONS: { value: IndoorNavEdgeType; label: string }[] = [
  { value: 'corridor', label: 'Hành lang (Đường đi bộ)' },
  { value: 'doorway', label: 'Cửa ra vào' },
  { value: 'stairs', label: 'Cầu thang bộ (Liên tầng)' },
  { value: 'elevator', label: 'Thang máy (Liên tầng · Xe lăn)' },
  { value: 'escalator', label: 'Thang cuốn (Liên tầng)' },
  { value: 'bridge', label: 'Cầu nối tòa nhà' },
  { value: 'outdoor_link', label: 'Lối đi bộ ngoài trời' },
];

const CATEGORY_OPTIONS: { id: PathwayCategory; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'walkway', label: 'Đường đi bộ' },
  { id: 'stairs', label: 'Cầu thang' },
  { id: 'elevator', label: 'Thang máy' },
  { id: 'wheelchair', label: 'Xe lăn' },
  { id: 'connector', label: 'Chuyển tầng / Cầu nối' },
];

function computeNodeDistance(a: IndoorNavNode, b: IndoorNavNode): number {
  if (a.floor_id !== b.floor_id) return 6;
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  return Math.max(0.5, Math.round(dist * 10) / 10);
}

export function AdminIndoorRoutesPanel({
  adminId,
  bundle,
  dirty,
  isEditable,
  onChanged,
  onMutateGraph,
}: {
  adminId: string;
  bundle: IndoorMapBundle;
  dirty: boolean;
  isEditable: boolean;
  onChanged: () => void;
  onMutateGraph?: (next: { nodes: IndoorNavNode[]; edges: IndoorNavEdge[] }) => void;
}) {
  const theme = useTheme();
  const toast = useToast();
  const toggleMut = useAdminToggleEdgeStatus();

  const [filter, setFilter] = useState<PathwayFilterCriteria>(DEFAULT_PATHWAY_FILTER);
  const [page, setPage] = useState(1);
  const [reason, setReason] = useState('');
  const [changingId, setChangingId] = useState('');

  // Add / Edit edge modal
  const [edgeModalOpen, setEdgeModalOpen] = useState(false);
  const [editingEdge, setEditingEdge] = useState<IndoorNavEdge | null>(null);
  const [formFromId, setFormFromId] = useState('');
  const [formToId, setFormToId] = useState('');
  const [formType, setFormType] = useState<IndoorNavEdgeType>('corridor');
  const [formWheelchair, setFormWheelchair] = useState(true);
  const [formBidirectional, setFormBidirectional] = useState(true);
  const [formFromX, setFormFromX] = useState('');
  const [formFromY, setFormFromY] = useState('');
  const [formToX, setFormToX] = useState('');
  const [formToY, setFormToY] = useState('');
  const [formError, setFormError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<IndoorNavEdge | null>(null);

  // Interactive connectivity tester
  const [testStartId, setTestStartId] = useState('');
  const [testEndId, setTestEndId] = useState('');
  const [testCriteria, setTestCriteria] = useState<IndoorRouteCriteria>('shortest');
  const [testResult, setTestResult] = useState<{ ok: true; route: IndoorRoute } | { ok: false; detail: string } | null>(null);
  const [diagReport, setDiagReport] = useState<IndoorValidationReport | null>(null);

  const nodeById = useMemo(() => new Map(bundle.nodes.map((n) => [n.id, n])), [bundle.nodes]);
  const bldById = useMemo(() => new Map(bundle.buildings.map((b) => [b.id, b])), [bundle.buildings]);
  const flById = useMemo(() => new Map(bundle.floors.map((f) => [f.id, f])), [bundle.floors]);

  const formatNodeLocation = (id: string) => {
    const node = nodeById.get(id);
    if (!node) return id;
    return [bldById.get(node.building_id)?.code, flById.get(node.floor_id)?.name, node.label || node.id]
      .filter(Boolean)
      .join(' · ');
  };

  const scopedFloors = useMemo(
    () => floorsForScope(bundle.floors, bundle.buildings, bundle.branchId, filter.buildingId),
    [bundle.floors, bundle.buildings, bundle.branchId, filter.buildingId],
  );

  const nodeOptions = useMemo(
    () =>
      bundle.nodes
        .filter((n) => n.is_active)
        .filter((n) => !filter.buildingId || n.building_id === filter.buildingId)
        .filter((n) => !filter.floorId || n.floor_id === filter.floorId)
        .map((n) => ({
          value: n.id,
          label: n.label || n.id,
          description: `${bldById.get(n.building_id)?.code ?? ''} · ${flById.get(n.floor_id)?.name ?? ''} (${n.x}m, ${n.y}m)`,
        })),
    [bundle.nodes, filter.buildingId, filter.floorId, bldById, flById],
  );

  const allNodeOptions = useMemo(
    () =>
      bundle.nodes
        .filter((n) => n.is_active)
        .map((n) => ({
          value: n.id,
          label: n.label || n.id,
          description: `${bldById.get(n.building_id)?.code ?? ''} · ${flById.get(n.floor_id)?.name ?? ''} (${n.x}m, ${n.y}m)`,
        })),
    [bundle.nodes, bldById, flById],
  );

  const filteredEdges = useMemo(
    () => filterPathways(bundle.edges, bundle.nodes, bundle.buildings, bundle.floors, filter),
    [bundle.edges, bundle.nodes, bundle.buildings, bundle.floors, filter],
  );

  const paged = useMemo(() => paginateList(filteredEdges, page, 10), [filteredEdges, page]);

  const interFloor = useMemo(
    () => analyzeInterFloorConnectivity(bundle.floors, bundle.nodes, bundle.edges),
    [bundle.floors, bundle.nodes, bundle.edges],
  );

  const openCount = useMemo(() => bundle.edges.filter((e) => e.is_open).length, [bundle.edges]);
  const closedCount = bundle.edges.length - openCount;
  const wheelchairCount = useMemo(() => bundle.edges.filter((e) => e.wheelchair_accessible).length, [bundle.edges]);

  const openAddModal = () => {
    setEditingEdge(null);
    setFormFromId('');
    setFormToId('');
    setFormType('corridor');
    setFormWheelchair(true);
    setFormBidirectional(true);
    setFormFromX('');
    setFormFromY('');
    setFormToX('');
    setFormToY('');
    setFormError('');
    setEdgeModalOpen(true);
  };

  const openEditModal = (edge: IndoorNavEdge) => {
    const a = nodeById.get(edge.from_node_id);
    const b = nodeById.get(edge.to_node_id);
    setEditingEdge(edge);
    setFormFromId(edge.from_node_id);
    setFormToId(edge.to_node_id);
    setFormType(edge.edge_type);
    setFormWheelchair(edge.wheelchair_accessible);
    setFormBidirectional(edge.is_bidirectional);
    setFormFromX(a ? String(a.x) : '');
    setFormFromY(a ? String(a.y) : '');
    setFormToX(b ? String(b.x) : '');
    setFormToY(b ? String(b.y) : '');
    setFormError('');
    setEdgeModalOpen(true);
  };

  const handleSaveEdge = () => {
    if (!onMutateGraph || !isEditable) return;
    setFormError('');
    if (!formFromId || !formToId) {
      setFormError('Vui lòng chọn cả điểm bắt đầu và điểm kết thúc.');
      return;
    }
    if (formFromId === formToId) {
      setFormError('Điểm bắt đầu và điểm kết thúc phải khác nhau.');
      return;
    }

    const updatedNodes = bundle.nodes.map((n) => {
      if (editingEdge && n.id === formFromId && formFromX.trim() && formFromY.trim()) {
        const nx = Number(formFromX.replace(',', '.'));
        const ny = Number(formFromY.replace(',', '.'));
        if (Number.isFinite(nx) && Number.isFinite(ny)) return { ...n, x: nx, y: ny };
      }
      if (editingEdge && n.id === formToId && formToX.trim() && formToY.trim()) {
        const nx = Number(formToX.replace(',', '.'));
        const ny = Number(formToY.replace(',', '.'));
        if (Number.isFinite(nx) && Number.isFinite(ny)) return { ...n, x: nx, y: ny };
      }
      return n;
    });

    const nodeA = updatedNodes.find((n) => n.id === formFromId);
    const nodeB = updatedNodes.find((n) => n.id === formToId);
    if (!nodeA || !nodeB) {
      setFormError('Không tìm thấy điểm định vị đã chọn.');
      return;
    }

    // Enforce inter-floor rule: different floors must use stairs, elevator, or escalator
    if (nodeA.floor_id !== nodeB.floor_id && !['stairs', 'elevator', 'escalator'].includes(formType)) {
      setFormError('Tuyến nối giữa 2 tầng khác nhau phải là Cầu thang bộ, Thang máy hoặc Thang cuốn.');
      return;
    }

    const nextEdge: IndoorNavEdge = editingEdge
      ? {
          ...editingEdge,
          from_node_id: formFromId,
          to_node_id: formToId,
          edge_type: formType,
          distance_meters: computeNodeDistance(nodeA, nodeB),
          wheelchair_accessible: formType === 'stairs' ? false : formWheelchair,
          is_bidirectional: formBidirectional,
        }
      : {
          id: `edge-${Math.random().toString(36).slice(2, 8)}`,
          map_version_id: bundle.version.id,
          branch_id: bundle.branchId,
          from_node_id: formFromId,
          to_node_id: formToId,
          edge_type: formType,
          distance_meters: computeNodeDistance(nodeA, nodeB),
          is_bidirectional: formBidirectional,
          wheelchair_accessible: formType === 'stairs' ? false : formWheelchair,
          is_open: true,
          closed_reason: '',
          is_restricted: false,
          restriction_note: '',
        };

    const nextEdges = editingEdge
      ? bundle.edges.map((e) => (e.id === editingEdge.id ? nextEdge : e))
      : [...bundle.edges, nextEdge];

    // Check wall/restricted-area crossing before applying
    const previewReport = validateIndoorMapBundle({
      ...bundle,
      nodes: updatedNodes,
      edges: nextEdges,
    });
    const blockingCollision = previewReport.issues.find(
      (i) =>
        i.severity === 'error' &&
        (i.code.includes('WALL') || i.code.includes('RESTRICTED')) &&
        i.entityId === nextEdge.id,
    );
    if (blockingCollision) {
      setFormError(`Không thể lưu: ${blockingCollision.detail}`);
      return;
    }

    onMutateGraph({ nodes: updatedNodes, edges: nextEdges });
    setEdgeModalOpen(false);
    toast({
      tone: 'success',
      title: editingEdge ? 'Đã cập nhật lối đi' : 'Đã thêm lối đi mới',
      description: 'Nhấn "Lưu" trên thanh bản đồ để đồng bộ lên Supabase.',
    });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget || !onMutateGraph || !isEditable) return;
    onMutateGraph({
      nodes: bundle.nodes,
      edges: bundle.edges.filter((e) => e.id !== deleteTarget.id),
    });
    setDeleteTarget(null);
    toast({
      tone: 'success',
      title: 'Đã xóa lối đi khỏi bản nháp',
      description: 'Nhấn "Lưu" để cập nhật thay đổi lên Supabase.',
    });
  };

  const handleToggleOpen = async (edge: IndoorNavEdge) => {
    if (toggleMut.busy || dirty) return;
    setChangingId(edge.id);
    const result = await toggleMut.run(adminId, edge.id, !edge.is_open, reason.trim() || 'Tạm đóng để bảo trì');
    setChangingId('');
    if (!result.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
      return;
    }
    onChanged();
    toast({
      tone: 'success',
      title: result.value.is_open ? 'Đã khôi phục lối đi' : 'Đã tạm ngừng lối đi',
      description:
        bundle.version.status === 'published'
          ? 'Đã lưu vào Supabase và cập nhật chỉ đường cho bệnh nhân.'
          : 'Đã lưu vào phiên bản đang xem.',
    });
  };

  const handleTestRoute = () => {
    if (!testStartId || !testEndId) {
      toast({ tone: 'info', title: 'Chọn điểm bắt đầu và điểm kết thúc để kiểm tra kết nối.' });
      return;
    }
    const res = computeIndoorRoute(bundle, {
      startNodeId: testStartId,
      destinationNodeId: testEndId,
      criteria: testCriteria,
    });
    if (res.ok) {
      setTestResult({ ok: true, route: res.route });
    } else {
      setTestResult({ ok: false, detail: res.detail ?? 'Không tìm thấy tuyến đường kết nối giữa hai điểm này.' });
    }
  };

  const handleRunDiagnostics = () => {
    const report = validateIndoorMapBundle(bundle);
    setDiagReport(report);
    toast({
      tone: report.isValid ? 'success' : 'info',
      title: report.isValid
        ? 'Mạng lưới lối đi hợp lệ'
        : `Phát hiện ${report.errorCount} lỗi và ${report.warningCount} cảnh báo`,
    });
  };

  return (
    <View style={styles.section}>
      {/* Summary & Quick Actions */}
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Quản lý Lối đi & Tuyến đường ({filteredEdges.length}/{bundle.edges.length})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Đang mở: {openCount} · Tạm đóng: {closedCount} · Hỗ trợ xe lăn: {wheelchairCount} · Liên tầng: {interFloor.totalVerticalEdges} (Thang máy: {interFloor.elevatorEdges}, Cầu thang: {interFloor.stairsEdges})
            </ThemedText>
          </View>
          <View style={styles.chipRow}>
            {isEditable && onMutateGraph ? (
              <Button title="Thêm lối đi" icon="add-circle-outline" size="sm" onPress={openAddModal} />
            ) : null}
            <Button
              title="Kiểm tra tuyến bị đứt"
              icon="shield-checkmark-outline"
              size="sm"
              variant="secondary"
              onPress={handleRunDiagnostics}
            />
          </View>
        </View>

        <Notice tone="info">
          {bundle.version.status === 'published'
            ? 'Đang quản lý bản chính thức. Tạm ngừng hoặc khôi phục lối đi sẽ đồng bộ ngay lên Supabase.'
            : 'Đang xem phiên bản chưa xuất bản. Thay đổi lối đi được lưu vào phiên bản này.'}
        </Notice>
        {dirty ? (
          <Notice tone="warning">
            Bản đồ đang có thay đổi chưa lưu. Hãy lưu bản đồ trước khi tạm ngừng hoặc mở lại lối đi trực tiếp.
          </Notice>
        ) : null}

        {interFloor.isolatedFloorIds.length > 0 ? (
          <Notice tone="warning">
            Cảnh báo kết nối liên tầng: {interFloor.isolatedFloorIds.length} tầng chưa có lối đi liên tầng đang mở (
            {interFloor.isolatedFloorIds.map((id) => flById.get(id)?.name ?? id).join(', ')}). Hãy nối cầu thang hoặc thang máy.
          </Notice>
        ) : null}

        {/* Category quick tabs (Đường đi bộ / Cầu thang / Thang máy / Xe lăn / Liên tầng) */}
        <View style={styles.chipRow}>
          {CATEGORY_OPTIONS.map((cat) => {
            const active = filter.category === cat.id;
            return (
              <Pressable
                key={cat.id}
                accessibilityRole="button"
                onPress={() => {
                  setFilter((prev) => ({ ...prev, category: cat.id }));
                  setPage(1);
                }}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.primary : theme.backgroundElement,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}>
                <ThemedText type="caption" style={{ color: active ? theme.onPrimary : theme.text, fontWeight: '700' }}>
                  {cat.label}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>

        {/* Cascading Filters */}
        <View style={styles.filterGrid}>
          <View style={styles.filterItem}>
            <SelectField
              label="Tòa nhà"
              value={filter.buildingId}
              options={[
                { value: '', label: 'Tất cả tòa nhà' },
                ...bundle.buildings.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
              ]}
              onChange={(buildingId) => {
                setFilter((prev) => ({ ...prev, buildingId, floorId: '', fromNodeId: '', toNodeId: '' }));
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Tầng"
              value={filter.floorId}
              options={[
                { value: '', label: 'Tất cả tầng' },
                ...scopedFloors.map((f) => ({ value: f.id, label: f.name })),
              ]}
              onChange={(floorId) => {
                setFilter((prev) => ({ ...prev, floorId, fromNodeId: '', toNodeId: '' }));
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Loại đường"
              value={filter.edgeType}
              options={[{ value: 'all', label: 'Tất cả loại đường' }, ...EDGE_TYPE_OPTIONS]}
              onChange={(edgeType) => {
                setFilter((prev) => ({ ...prev, edgeType: edgeType as PathwayFilterCriteria['edgeType'] }));
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Trạng thái"
              value={filter.status}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'open', label: 'Đang mở' },
                { value: 'closed', label: 'Tạm đóng' },
              ]}
              onChange={(status) => {
                setFilter((prev) => ({ ...prev, status: status as PathwayFilterCriteria['status'] }));
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Điểm bắt đầu"
              value={filter.fromNodeId}
              options={[{ value: '', label: 'Tất cả điểm bắt đầu' }, ...nodeOptions]}
              onChange={(fromNodeId) => {
                setFilter((prev) => ({ ...prev, fromNodeId }));
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Điểm kết thúc"
              value={filter.toNodeId}
              options={[{ value: '', label: 'Tất cả điểm kết thúc' }, ...nodeOptions]}
              onChange={(toNodeId) => {
                setFilter((prev) => ({ ...prev, toNodeId }));
                setPage(1);
              }}
            />
          </View>
        </View>

        <View style={styles.filterGrid}>
          <View style={styles.filterItemWide}>
            <TextField
              label="Tìm kiếm lối đi"
              icon="search-outline"
              value={filter.query}
              onChangeText={(query) => {
                setFilter((prev) => ({ ...prev, query }));
                setPage(1);
              }}
              placeholder="Tên điểm, phòng, cầu thang, thang máy, lý do đóng…"
            />
          </View>
          <View style={styles.filterItemWide}>
            <TextField
              label="Lý do tạm đóng (áp dụng khi bấm Tạm ngừng)"
              value={reason}
              onChangeText={setReason}
              placeholder="VD: Bảo trì thang máy, vệ sinh hành lang"
            />
          </View>
        </View>

        <View style={styles.rowBetween}>
          <ThemedText type="smallBold">
            Hiển thị {paged.startIndex}–{paged.endIndex} / {paged.totalItems} lối đi
          </ThemedText>
          <Button
            title="Đặt lại bộ lọc"
            size="sm"
            variant="ghost"
            onPress={() => {
              setFilter(DEFAULT_PATHWAY_FILTER);
              setPage(1);
            }}
          />
        </View>
      </Card>

      {/* Diagnostics Report (when run) */}
      {diagReport ? (
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <ThemedText type="smallBold">
              Kết quả kiểm tra tuyến đường bị đứt & hợp lệ ({diagReport.errorCount} lỗi · {diagReport.warningCount} cảnh báo)
            </ThemedText>
            <Button title="Ẩn" size="sm" variant="ghost" onPress={() => setDiagReport(null)} />
          </View>
          {diagReport.issues.length === 0 ? (
            <Notice tone="success">
              Toàn bộ lối đi đều kết nối thông suốt, không xuyên tường, không đi qua khu vực hạn chế và liên kết đúng giữa các tầng.
            </Notice>
          ) : (
            <View style={styles.diagList}>
              {diagReport.issues.slice(0, 12).map((issue, idx) => (
                <View key={`${issue.code}-${idx}`} style={[styles.diagRow, { borderColor: theme.borderSubtle }]}>
                  <StatusBadge
                    label={issue.severity === 'error' ? 'Lỗi' : 'Cảnh báo'}
                    tone={issue.severity === 'error' ? 'danger' : 'warning'}
                  />
                  <ThemedText type="caption" style={styles.flex}>
                    {issue.detail}
                  </ThemedText>
                </View>
              ))}
            </View>
          )}
        </Card>
      ) : null}

      {/* Point-to-Point Connectivity Tester */}
      <Card style={styles.card}>
        <ThemedText type="smallBold">Kiểm tra kết nối giữa hai điểm</ThemedText>
        <View style={styles.filterGrid}>
          <View style={styles.filterItem}>
            <SelectField label="Từ điểm" value={testStartId} options={allNodeOptions} onChange={setTestStartId} />
          </View>
          <View style={styles.filterItem}>
            <SelectField label="Đến điểm" value={testEndId} options={allNodeOptions} onChange={setTestEndId} />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Chế độ di chuyển"
              value={testCriteria}
              onChange={(v) => setTestCriteria(v as IndoorRouteCriteria)}
              options={[
                { value: 'shortest', label: 'Đi bộ ngắn nhất' },
                { value: 'wheelchair', label: 'Đường dành cho xe lăn' },
                { value: 'prefer_elevator', label: 'Ưu tiên thang máy' },
                { value: 'fewest_floor_changes', label: 'Ít đổi tầng nhất' },
              ]}
            />
          </View>
        </View>
        <View style={styles.chipRow}>
          <Button title="Kiểm tra kết nối" icon="navigate-outline" size="sm" onPress={handleTestRoute} />
          {testResult ? (
            <Button title="Xóa kết quả" size="sm" variant="ghost" onPress={() => setTestResult(null)} />
          ) : null}
        </View>
        {testResult ? (
          testResult.ok ? (
            <Notice tone="success">
              Kết nối thông suốt: Tổng chiều dài {testResult.route.totalDistanceMeters}m · {testResult.route.steps.length} bước
              {testResult.route.floorChanges > 0 ? ` · Chuyển ${testResult.route.floorChanges} tầng` : ' · Cùng tầng'}.
            </Notice>
          ) : (
            <Notice tone="danger">Tuyến đường bị đứt hoặc không thể đi qua: {testResult.detail}</Notice>
          )
        ) : null}
      </Card>

      {/* Pathway List */}
      <Card style={styles.card}>
        {paged.items.length === 0 ? (
          <EmptyState
            icon="git-branch-outline"
            title="Không có lối đi phù hợp"
            description="Đổi bộ lọc hoặc nhấn Thêm lối đi để nối các điểm trên bản đồ."
          />
        ) : (
          <View style={styles.edgeList}>
            {paged.items.map((edge) => {
              const fromNode = nodeById.get(edge.from_node_id);
              const toNode = nodeById.get(edge.to_node_id);
              const isInterFloor = !!(fromNode && toNode && fromNode.floor_id !== toNode.floor_id);
              return (
                <View
                  key={edge.id}
                  testID={`indoor-edge-row-${edge.id}`}
                  style={[styles.edgeCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        {formatNodeLocation(edge.from_node_id)} {edge.is_bidirectional ? '↔' : '→'}{' '}
                        {formatNodeLocation(edge.to_node_id)}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {INDOOR_EDGE_LABEL[edge.edge_type]} · Dài {edge.distance_meters}m
                        {!edge.is_open && edge.closed_reason ? ` · Lý do đóng: ${edge.closed_reason}` : ''}
                      </ThemedText>
                    </View>
                    <View style={styles.chipRow}>
                      <StatusBadge
                        label={edge.is_open ? 'Đang mở' : 'Tạm đóng'}
                        tone={edge.is_open ? 'success' : 'danger'}
                      />
                      {edge.wheelchair_accessible ? (
                        <StatusBadge label="Xe lăn" tone="info" icon="accessibility-outline" />
                      ) : null}
                      {isInterFloor ? (
                        <StatusBadge label="Liên tầng" tone="warning" icon="layers-outline" />
                      ) : null}
                    </View>
                  </View>

                  <View style={styles.rowBetween}>
                    <View style={styles.chipRow}>
                      <Button
                        title={edge.is_open ? 'Đóng lối đi' : 'Mở lại lối đi'}
                        size="sm"
                        variant={edge.is_open ? 'danger' : 'secondary'}
                        loading={changingId === edge.id}
                        disabled={dirty || toggleMut.busy || bundle.version.status === 'archived'}
                        onPress={() => void handleToggleOpen(edge)}
                      />
                      {isEditable && onMutateGraph ? (
                        <ActionMenu
                          compact
                          title="Thao tác lối đi"
                          items={[
                            {
                              id: 'edit',
                              label: 'Sửa lối đi & tọa độ',
                              icon: 'create-outline',
                              onPress: () => openEditModal(edge),
                            },
                            {
                              id: 'delete',
                              label: 'Xóa lối đi',
                              icon: 'trash-outline',
                              tone: 'danger',
                              onPress: () => setDeleteTarget(edge),
                            },
                          ]}
                        />
                      ) : null}
                    </View>
                    <Icon name={edge.edge_type === 'elevator' ? 'swap-vertical-outline' : edge.edge_type === 'stairs' ? 'trending-up-outline' : 'walk-outline'} size={18} color="textTertiary" />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {paged.totalPages > 1 ? (
          <View style={styles.rowBetween}>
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

      {/* ADD / EDIT EDGE DIALOG */}
      <ConfirmDialog
        open={edgeModalOpen}
        title={editingEdge ? 'Chỉnh sửa lối đi' : 'Thêm lối đi mới'}
        confirmLabel={editingEdge ? 'Cập nhật lối đi' : 'Thêm lối đi'}
        onClose={() => setEdgeModalOpen(false)}
        onConfirm={handleSaveEdge}>
        <SelectField label="Điểm bắt đầu *" value={formFromId} options={allNodeOptions} onChange={setFormFromId} />
        <SelectField label="Điểm kết thúc *" value={formToId} options={allNodeOptions} onChange={setFormToId} />
        <SelectField
          label="Loại đường *"
          value={formType}
          options={EDGE_TYPE_OPTIONS}
          onChange={(v) => {
            const next = v as IndoorNavEdgeType;
            setFormType(next);
            if (next === 'stairs') setFormWheelchair(false);
            if (next === 'elevator') setFormWheelchair(true);
          }}
        />
        <Checkbox
          checked={formType === 'stairs' ? false : formWheelchair}
          onChange={(v) => {
            if (formType !== 'stairs') setFormWheelchair(v);
          }}
          label="Hỗ trợ xe lăn (không áp dụng cho cầu thang bộ)"
        />
        <Checkbox checked={formBidirectional} onChange={setFormBidirectional} label="Cho phép di chuyển hai chiều" />

        {editingEdge ? (
          <View style={styles.coordSection}>
            <ThemedText type="smallBold">Điều chỉnh tọa độ hai đầu mút (m)</ThemedText>
            <View style={styles.filterGrid}>
              <View style={styles.filterItem}>
                <TextField label="Điểm đầu X (m)" value={formFromX} onChangeText={setFormFromX} keyboardType="decimal-pad" />
              </View>
              <View style={styles.filterItem}>
                <TextField label="Điểm đầu Y (m)" value={formFromY} onChangeText={setFormFromY} keyboardType="decimal-pad" />
              </View>
              <View style={styles.filterItem}>
                <TextField label="Điểm cuối X (m)" value={formToX} onChangeText={setFormToX} keyboardType="decimal-pad" />
              </View>
              <View style={styles.filterItem}>
                <TextField label="Điểm cuối Y (m)" value={formToY} onChangeText={setFormToY} keyboardType="decimal-pad" />
              </View>
            </View>
          </View>
        ) : null}

        {formError ? <Notice tone="danger">{formError}</Notice> : null}
      </ConfirmDialog>

      {/* DELETE EDGE CONFIRM */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Xác nhận xóa lối đi?"
        message="Xóa lối đi này có thể làm gián đoạn đường đi giữa các phòng. Bạn cần bấm Lưu bản đồ sau khi xóa."
        confirmLabel="Xóa lối đi"
        cancelLabel="Hủy"
        tone="danger"
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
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
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2, alignItems: 'center' },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
  },
  filterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  filterItem: { flexGrow: 1, flexBasis: 190, minWidth: 170 },
  filterItemWide: { flexGrow: 1, flexBasis: 260, minWidth: 220 },
  diagList: { gap: Spacing.xs + 2 },
  diagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderBottomWidth: 1,
  },
  edgeList: { gap: Spacing.sm },
  edgeCard: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  coordSection: { gap: Spacing.sm, paddingTop: Spacing.xs },
});
