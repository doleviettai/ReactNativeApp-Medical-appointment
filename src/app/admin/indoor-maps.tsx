import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type {
  IndoorMapBundle,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
  IndoorObjectType,
  IndoorValidationReport,
} from '@/core/domain/indoor-types';
import { validateIndoorMapBundle } from '@/core/domain/indoor-validation';
import { fmtDateTime, searchText } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import { useBranches } from '@/features/branches/hooks/use-branches';
import {
  useAdminCreateDraftMap,
  useAdminCreateQr,
  useAdminIndoorBundle,
  useAdminIndoorOverview,
  useAdminPublishMap,
  useAdminRollbackMap,
  useAdminSaveBuilding,
  useAdminSaveDraftContents,
  useAdminSaveFloor,
  useAdminToggleEdgeStatus,
} from '@/features/indoor/hooks/use-indoor';
import { FloorPlan2D } from '@/features/indoor/ui/floor-plan-2d';
import { FloorPlan3D } from '@/features/indoor/ui/floor-plan-3d';
import {
  INDOOR_EDGE_LABEL,
  INDOOR_NODE_LABEL,
  INDOOR_OBJECT_META,
  INDOOR_STATUS_LABEL,
} from '@/features/indoor/ui/indoor-labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { savePng } from '@/shared/platform/save-image';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type AdminTab = 'editor' | 'structure' | 'edges_qr' | 'versions';
type EditorTool =
  | 'select'
  | 'add_room'
  | 'add_entrance'
  | 'add_reception'
  | 'add_pharmacy'
  | 'add_lab'
  | 'add_waiting'
  | 'add_wall'
  | 'add_corridor'
  | 'add_elevator'
  | 'add_stairs'
  | 'add_restroom'
  | 'add_restricted'
  | 'add_node'
  | 'connect_edge';

interface DraftSnapshot {
  objects: IndoorMapObject[];
  nodes: IndoorNavNode[];
  edges: IndoorNavEdge[];
}

function makeTempId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

const doorLabel = (o: Pick<IndoorMapObject, 'object_type' | 'code' | 'name'>) => (o.object_type === 'room' ? `Cửa ${o.code}` : o.name);

export default function AdminIndoorMapsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();

  const { data: branches } = useBranches({ includeInactive: true });
  const [pickedBranchId, setSelectedBranchId] = useState<string>('');
  const selectedBranchId = pickedBranchId || (branches?.[0]?.id ?? '');
  const [tab, setTab] = useState<AdminTab>('editor');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');

  const { data: overview, error: overviewError, reload: reloadOverview } = useAdminIndoorOverview(user?.id, selectedBranchId);
  const [selectedVersionId, setSelectedVersionId] = useState<string | undefined>(undefined);

  const effectiveVersionId = useMemo(() => {
    if (!overview || overview.versions.length === 0) return undefined;
    if (selectedVersionId && overview.versions.some((v) => v.id === selectedVersionId)) {
      return selectedVersionId;
    }
    const draft = overview.versions.find((v) => v.status === 'draft');
    const published = overview.versions.find((v) => v.status === 'published');
    return (draft ?? published ?? overview.versions[0]).id;
  }, [overview, selectedVersionId]);

  const { data: loadedBundle, loading: bundleLoading, error: bundleError, reload: reloadBundle } = useAdminIndoorBundle(user?.id, effectiveVersionId);

  // Mutations
  const saveBuildingMut = useAdminSaveBuilding();
  const saveFloorMut = useAdminSaveFloor();
  const createDraftMut = useAdminCreateDraftMap();
  const saveDraftMut = useAdminSaveDraftContents();
  const publishMut = useAdminPublishMap();
  const rollbackMut = useAdminRollbackMap();
  const toggleEdgeMut = useAdminToggleEdgeStatus();
  const createQrMut = useAdminCreateQr();

  // Local editable draft state + undo/redo stacks
  const [draftObjects, setDraftObjects] = useState<IndoorMapObject[]>([]);
  const [draftNodes, setDraftNodes] = useState<IndoorNavNode[]>([]);
  const [draftEdges, setDraftEdges] = useState<IndoorNavEdge[]>([]);
  const [dirty, setDirty] = useState(false);
  /** Which saved content the drawing on screen started from. */
  const [base, setBase] = useState<{ id: string; updatedAt: string } | null>(null);
  const [undoStack, setUndoStack] = useState<DraftSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<DraftSnapshot[]>([]);

  // Every change in the clinic (a new booking, for example) reloads the open screens. The drawing is replaced only
  // by another version, or by newer content when nothing here is unsaved.
  useEffect(() => {
    if (!loadedBundle) return;
    const { id, updated_at: updatedAt } = loadedBundle.version;
    if (base?.id === id && (dirty || base.updatedAt === updatedAt)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      setBase({ id, updatedAt });
      setDraftObjects(loadedBundle.objects);
      setDraftNodes(loadedBundle.nodes);
      setDraftEdges(loadedBundle.edges);
      setDirty(false);
      setUndoStack([]);
      setRedoStack([]);
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [loadedBundle, base, dirty]);

  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('');
  const [selectedFloorId, setSelectedFloorId] = useState<string>('');

  const buildings = useMemo(() => overview?.buildings ?? [], [overview]);
  const effectiveBuildingId = useMemo(() => {
    if (selectedBuildingId && buildings.some((b) => b.id === selectedBuildingId)) return selectedBuildingId;
    return buildings[0]?.id ?? '';
  }, [buildings, selectedBuildingId]);

  const floors = useMemo(
    () => (overview?.floors ?? []).filter((f) => !effectiveBuildingId || f.building_id === effectiveBuildingId),
    [overview, effectiveBuildingId],
  );

  const effectiveFloorId = useMemo(() => {
    if (selectedFloorId && floors.some((f) => f.id === selectedFloorId)) return selectedFloorId;
    return floors[0]?.id ?? '';
  }, [floors, selectedFloorId]);

  const currentFloor = useMemo(
    () => (overview?.floors ?? []).find((f) => f.id === effectiveFloorId) ?? null,
    [overview, effectiveFloorId],
  );

  // Editor selection & tools
  const [tool, setTool] = useState<EditorTool>('select');
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectFromNodeId, setConnectFromNodeId] = useState<string | null>(null);
  const [validationReport, setValidationReport] = useState<IndoorValidationReport | null>(null);

  // Structure creation forms
  const [newBldCode, setNewBldCode] = useState('');
  const [newBldName, setNewBldName] = useState('');
  const [newBldZone, setNewBldZone] = useState('');
  const [newFloorNum, setNewFloorNum] = useState('1');
  const [newFloorName, setNewFloorName] = useState('');
  const [newFloorW, setNewFloorW] = useState('40');
  const [newFloorH, setNewFloorH] = useState('24');
  const [refImageUri, setRefImageUri] = useState('');
  const [refOpacity, setRefOpacity] = useState('0.45');

  // QR creation form
  const [qrNodeId, setQrNodeId] = useState('');
  const [qrLabel, setQrLabel] = useState('');
  const [qrHint, setQrHint] = useState('');
  const [edgeCloseReason, setEdgeCloseReason] = useState('Bảo trì / sửa chữa hành lang');

  const [placeQuery, setPlaceQuery] = useState('');

  // Vertical link helper
  const [verticalTargetNodeId, setVerticalTargetNodeId] = useState('');

  useEffect(() => {
    if (!currentFloor) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      setRefImageUri(currentFloor.reference_image_uri);
      setRefOpacity(String(currentFloor.reference_image_opacity || 0.45));
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentFloor]);

  const isDraft = loadedBundle?.version.status === 'draft';

  const workingBundle = useMemo<IndoorMapBundle | null>(() => {
    if (!loadedBundle) return null;
    return {
      ...loadedBundle,
      objects: draftObjects,
      nodes: draftNodes,
      edges: draftEdges,
    };
  }, [loadedBundle, draftObjects, draftNodes, draftEdges]);

  /** Counts drawing changes, so a change made while a save is running is still marked as unsaved. */
  const edits = useRef(0);

  const pushUndo = useCallback(() => {
    edits.current += 1;
    setUndoStack((prev) => [
      ...prev.slice(-24),
      { objects: draftObjects, nodes: draftNodes, edges: draftEdges },
    ]);
    setRedoStack([]);
    setDirty(true);
  }, [draftObjects, draftNodes, draftEdges]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    edits.current += 1;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, { objects: draftObjects, nodes: draftNodes, edges: draftEdges }]);
    setUndoStack((u) => u.slice(0, -1));
    setDraftObjects(prev.objects);
    setDraftNodes(prev.nodes);
    setDraftEdges(prev.edges);
    setDirty(true);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    edits.current += 1;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, { objects: draftObjects, nodes: draftNodes, edges: draftEdges }]);
    setRedoStack((r) => r.slice(0, -1));
    setDraftObjects(next.objects);
    setDraftNodes(next.nodes);
    setDraftEdges(next.edges);
    setDirty(true);
  };

  const handleCreateDraft = async (empty = false) => {
    if (!user) return;
    const res = await createDraftMut.run(user.id, selectedBranchId, { empty });
    if (res.ok) {
      setSelectedVersionId(res.value.version.id);
      setValidationReport(null);
      reloadOverview();
      toast({ tone: 'success', title: `Đã tạo bản nháp v${res.value.version.version_number}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    if (!user || !loadedBundle || !isDraft) return false;
    const editsAtSave = edits.current;
    const res = await saveDraftMut.run(user.id, loadedBundle.version.id, {
      objects: draftObjects,
      nodes: draftNodes,
      edges: draftEdges,
      expectedUpdatedAt: base?.updatedAt,
    });
    if (res.ok) {
      setBase({ id: res.value.version.id, updatedAt: res.value.version.updated_at });
      if (edits.current === editsAtSave) setDirty(false);
      reloadBundle();
      toast({ tone: 'success', title: 'Đã lưu bản nháp sơ đồ' });
    } else if (res.code === 'CONFLICT') {
      toast({ tone: 'error', title: 'Bản nháp vừa được lưu ở nơi khác', description: 'Rời màn hình này rồi mở lại để lấy bản mới nhất. Phần chưa lưu ở đây sẽ mất.' });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
    return res.ok;
  };

  const handleValidate = () => {
    if (!workingBundle) return;
    const report = validateIndoorMapBundle(workingBundle);
    setValidationReport(report);
    toast({
      tone: report.isValid ? 'success' : 'error',
      title: report.isValid ? 'Sơ đồ hợp lệ!' : `Phát hiện ${report.errorCount} lỗi nghiêm trọng`,
      description: report.isValid
        ? 'Sẵn sàng xuất bản cho bệnh nhân và bác sĩ.'
        : 'Vui lòng khắc phục các lỗi định tuyến trước khi xuất bản.',
    });
  };

  const handlePublish = async () => {
    if (!user || !loadedBundle || !isDraft) return;
    // Publishing after a failed save would send out the older drawing.
    if (dirty && !(await handleSaveDraft())) return;
    const res = await publishMut.run(user.id, loadedBundle.version.id);
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setValidationReport(res.value.report);
    if (!res.value.published) {
      toast({
        tone: 'error',
        title: 'Bị chặn xuất bản do sơ đồ có lỗi',
        description: `Cần sửa ${res.value.report.errorCount} lỗi trước khi xuất bản.`,
      });
      return;
    }
    reloadOverview();
    reloadBundle();
    toast({
      tone: 'success',
      title: `Đã xuất bản sơ đồ v${res.value.version.version_number}`,
      description: 'Bệnh nhân và bác sĩ đã nhận bản đồ mới nhất.',
    });
  };

  const handleRollback = async (versionId: string) => {
    if (!user) return;
    const res = await rollbackMut.run(user.id, versionId);
    if (res.ok) {
      setSelectedVersionId(res.value.id);
      reloadOverview();
      reloadBundle();
      toast({ tone: 'success', title: `Đã khôi phục về phiên bản v${res.value.version_number}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleCanvasTap = (mx: number, my: number) => {
    if (!isDraft || !loadedBundle || !currentFloor || tool === 'select' || tool === 'connect_edge') return;
    pushUndo();
    const verId = loadedBundle.version.id;

    if (tool === 'add_node') {
      const nodeId = makeTempId('n');
      const newNode: IndoorNavNode = {
        id: nodeId,
        map_version_id: verId,
        branch_id: selectedBranchId,
        building_id: currentFloor.building_id,
        floor_id: currentFloor.id,
        x: mx,
        y: my,
        node_type: 'corridor',
        label: `Điểm (${mx}, ${my})`,
        room_id: null,
        connector_group_id: null,
        is_public_start: false,
        is_active: true,
      };
      setDraftNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(nodeId);
      setSelectedObjectId(null);
      return;
    }

    const typeMap: Record<string, { type: IndoorObjectType; w: number; h: number; code: string; name: string; walkable: boolean; restricted: boolean }> = {
      add_room: { type: 'room', w: 6, h: 5, code: `P.${currentFloor.floor_number}0${draftObjects.length % 9 + 1}`, name: 'Phòng khám mới', walkable: false, restricted: false },
      // Publishing requires an entrance: every route is checked from there.
      add_entrance: { type: 'entrance', w: 5, h: 3, code: 'CONG', name: 'Cổng chính', walkable: true, restricted: false },
      add_reception: { type: 'reception', w: 6, h: 4, code: 'TN', name: 'Quầy tiếp nhận', walkable: false, restricted: false },
      add_pharmacy: { type: 'pharmacy', w: 6, h: 5, code: 'NT', name: 'Nhà thuốc', walkable: false, restricted: false },
      add_lab: { type: 'lab', w: 7, h: 5, code: 'XN', name: 'Khu xét nghiệm', walkable: false, restricted: false },
      add_waiting: { type: 'waiting_area', w: 7, h: 4, code: 'KC', name: 'Khu chờ', walkable: true, restricted: false },
      add_wall: { type: 'wall', w: 8, h: 0.6, code: '', name: 'Tường ngăn', walkable: false, restricted: false },
      add_corridor: { type: 'corridor', w: 10, h: 3.5, code: '', name: 'Hành lang', walkable: true, restricted: false },
      add_elevator: { type: 'elevator', w: 3.5, h: 3.5, code: 'TM-NEW', name: 'Thang máy mới', walkable: true, restricted: false },
      add_stairs: { type: 'stairs', w: 3.5, h: 3.5, code: 'CT-NEW', name: 'Cầu thang bộ', walkable: true, restricted: false },
      add_restroom: { type: 'restroom', w: 4, h: 3.5, code: 'WC', name: 'Nhà vệ sinh', walkable: false, restricted: false },
      add_restricted: { type: 'restricted_area', w: 5, h: 4, code: 'CAM', name: 'Khu vực hạn chế', walkable: false, restricted: true },
    };
    const cfg = typeMap[tool];
    if (!cfg) return;

    const clampedX = Math.max(0, Math.min(currentFloor.width_meters - cfg.w, mx - cfg.w / 2));
    const clampedY = Math.max(0, Math.min(currentFloor.height_meters - cfg.h, my - cfg.h / 2));
    const objId = makeTempId('obj');
    let entryNodeId: string | null = null;

    if (cfg.type !== 'wall' && cfg.type !== 'corridor' && cfg.type !== 'restricted_area') {
      entryNodeId = makeTempId('n');
      const nodeY = Math.min(currentFloor.height_meters - 0.5, clampedY + cfg.h + 1);
      const autoNode: IndoorNavNode = {
        id: entryNodeId,
        map_version_id: verId,
        branch_id: selectedBranchId,
        building_id: currentFloor.building_id,
        floor_id: currentFloor.id,
        x: Math.round((clampedX + cfg.w / 2) * 2) / 2,
        y: Math.round(nodeY * 2) / 2,
        node_type: cfg.type === 'elevator' || cfg.type === 'stairs' || cfg.type === 'entrance' ? cfg.type : 'room_door',
        label: doorLabel({ object_type: cfg.type, code: cfg.code, name: cfg.name }),
        room_id: objId,
        connector_group_id: null,
        is_public_start: cfg.type === 'elevator' || cfg.type === 'entrance' || cfg.type === 'reception',
        is_active: true,
      };
      setDraftNodes((prev) => [...prev, autoNode]);
    }

    const newObj: IndoorMapObject = {
      id: objId,
      map_version_id: verId,
      branch_id: selectedBranchId,
      building_id: currentFloor.building_id,
      floor_id: currentFloor.id,
      object_type: cfg.type,
      x: Math.round(clampedX * 2) / 2,
      y: Math.round(clampedY * 2) / 2,
      width: cfg.w,
      height: cfg.h,
      code: cfg.code,
      name: cfg.name,
      department: '',
      specialty_id: null,
      doctor_ids: [],
      service_tags: [],
      description: '',
      is_walkable: cfg.walkable,
      is_restricted: cfg.restricted,
      is_active: true,
      is_visible: true,
      entry_node_id: entryNodeId,
      sort_order: draftObjects.length + 1,
    };
    setDraftObjects((prev) => [...prev, newObj]);
    setSelectedObjectId(objId);
    setSelectedNodeId(null);
    setTool('select');
  };

  const handleNodePress = (node: IndoorNavNode) => {
    if (tool === 'connect_edge' && isDraft && loadedBundle) {
      if (!connectFromNodeId) {
        setConnectFromNodeId(node.id);
        toast({ tone: 'info', title: `Đã chọn điểm đầu: ${node.label || node.id}`, description: 'Chạm điểm thứ 2 để nối đoạn đường.' });
        return;
      }
      if (connectFromNodeId === node.id) {
        setConnectFromNodeId(null);
        return;
      }
      const fromNode = draftNodes.find((n) => n.id === connectFromNodeId);
      if (fromNode) {
        pushUndo();
        // Buildings and floors have separate coordinates, so these lengths are typical values, not measured ones.
        let edgeType: IndoorNavEdge['edge_type'] = 'corridor';
        let distMeters = Math.max(0.5, Math.round(Math.hypot(node.x - fromNode.x, node.y - fromNode.y) * 10) / 10);
        if (fromNode.building_id !== node.building_id) {
          edgeType = 'bridge';
          distMeters = 12;
        } else if (fromNode.floor_id !== node.floor_id) {
          edgeType = fromNode.node_type === 'elevator' || node.node_type === 'elevator' ? 'elevator' : 'stairs';
          distMeters = 6;
        }
        const newEdge: IndoorNavEdge = {
          id: makeTempId('e'),
          map_version_id: loadedBundle.version.id,
          branch_id: selectedBranchId,
          from_node_id: fromNode.id,
          to_node_id: node.id,
          distance_meters: distMeters,
          edge_type: edgeType,
          is_bidirectional: true,
          is_open: true,
          closed_reason: '',
          wheelchair_accessible: edgeType !== 'stairs',
          is_restricted: false,
          restriction_note: '',
        };
        setDraftEdges((prev) => [...prev, newEdge]);
        setSelectedEdgeId(newEdge.id);
        toast({ tone: 'success', title: 'Đã nối đoạn đường mới' });
      }
      setConnectFromNodeId(null);
      return;
    }
    setSelectedNodeId(node.id);
    setSelectedObjectId(null);
    setSelectedEdgeId(null);
  };

  const selectedObject = useMemo(
    () => draftObjects.find((o) => o.id === selectedObjectId) ?? null,
    [draftObjects, selectedObjectId],
  );
  const selectedNode = useMemo(
    () => draftNodes.find((n) => n.id === selectedNodeId) ?? null,
    [draftNodes, selectedNodeId],
  );
  const selectedEdge = useMemo(
    () => draftEdges.find((e) => e.id === selectedEdgeId) ?? null,
    [draftEdges, selectedEdgeId],
  );

  const updateSelectedObject = (patch: Partial<IndoorMapObject>) => {
    if (!selectedObjectId || !isDraft) return;
    pushUndo();
    setDraftObjects((prev) => prev.map((o) => (o.id === selectedObjectId ? { ...o, ...patch } : o)));
    // The door keeps its automatic name in step with the room; a name typed by hand is left alone.
    if (selectedObject && (patch.code !== undefined || patch.name !== undefined)) {
      const before = doorLabel(selectedObject);
      const after = doorLabel({ ...selectedObject, ...patch });
      setDraftNodes((prev) => prev.map((n) => (n.room_id === selectedObjectId && n.label === before ? { ...n, label: after } : n)));
    }
  };

  const deleteSelectedObject = () => {
    if (!selectedObjectId || !isDraft) return;
    pushUndo();
    setDraftObjects((prev) => prev.filter((o) => o.id !== selectedObjectId));
    setDraftNodes((prev) => prev.map((n) => (n.room_id === selectedObjectId ? { ...n, room_id: null } : n)));
    setSelectedObjectId(null);
  };

  const updateSelectedNode = (patch: Partial<IndoorNavNode>) => {
    if (!selectedNodeId || !isDraft) return;
    pushUndo();
    setDraftNodes((prev) => prev.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n)));
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId || !isDraft) return;
    pushUndo();
    setDraftNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
    setDraftObjects((prev) => prev.map((o) => (o.entry_node_id === selectedNodeId ? { ...o, entry_node_id: null } : o)));
    setDraftEdges((prev) => prev.filter((e) => e.from_node_id !== selectedNodeId && e.to_node_id !== selectedNodeId));
    setSelectedNodeId(null);
  };

  const handleLinkVerticalNode = () => {
    if (!selectedNode || !verticalTargetNodeId || !loadedBundle || !isDraft) return;
    const target = draftNodes.find((n) => n.id === verticalTargetNodeId);
    if (!target || target.id === selectedNode.id) return;
    pushUndo();
    const edgeType: IndoorNavEdge['edge_type'] =
      selectedNode.node_type === 'elevator' || target.node_type === 'elevator' ? 'elevator' : 'stairs';
    setDraftEdges((prev) => [
      ...prev,
      {
        id: makeTempId('e'),
        map_version_id: loadedBundle.version.id,
        branch_id: selectedBranchId,
        from_node_id: selectedNode.id,
        to_node_id: target.id,
        distance_meters: edgeType === 'elevator' ? 6 : 8,
        edge_type: edgeType,
        is_bidirectional: true,
        is_open: true,
        closed_reason: '',
        wheelchair_accessible: edgeType === 'elevator',
        is_restricted: false,
        restriction_note: '',
      },
    ]);
    setVerticalTargetNodeId('');
    toast({ tone: 'success', title: 'Đã liên kết liên tầng thành công' });
  };

  const handleAddBuilding = async () => {
    if (!user) return;
    const res = await saveBuildingMut.run(user.id, {
      branch_id: selectedBranchId,
      code: newBldCode,
      name: newBldName,
      zone_name: newBldZone,
    });
    if (res.ok) {
      setNewBldCode('');
      setNewBldName('');
      setNewBldZone('');
      setSelectedBuildingId(res.value.id);
      reloadOverview();
      toast({ tone: 'success', title: `Đã thêm tòa nhà ${res.value.name}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleAddFloor = async () => {
    if (!user || !effectiveBuildingId) return;
    const res = await saveFloorMut.run(user.id, {
      branch_id: selectedBranchId,
      building_id: effectiveBuildingId,
      floor_number: Number(newFloorNum) || 1,
      name: newFloorName || `Tầng ${newFloorNum}`,
      width_meters: Number(newFloorW) || 40,
      height_meters: Number(newFloorH) || 24,
    });
    if (res.ok) {
      setNewFloorName('');
      setSelectedFloorId(res.value.id);
      reloadOverview();
      toast({ tone: 'success', title: `Đã thêm ${res.value.name}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleSaveReferenceBlueprint = async () => {
    if (!user || !currentFloor) return;
    const op = Math.max(0.1, Math.min(1, Number(refOpacity) || 0.45));
    const res = await saveFloorMut.run(user.id, {
      id: currentFloor.id,
      branch_id: selectedBranchId,
      building_id: currentFloor.building_id,
      floor_number: currentFloor.floor_number,
      name: currentFloor.name,
      width_meters: currentFloor.width_meters,
      height_meters: currentFloor.height_meters,
      reference_image_uri: refImageUri.trim(),
      reference_image_opacity: op,
    });
    if (res.ok) {
      reloadOverview();
      reloadBundle();
      toast({ tone: 'success', title: 'Đã cập nhật lớp nền bản vẽ tham chiếu' });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleToggleEdgeLive = async (edge: IndoorNavEdge) => {
    if (!user) return;
    if (isDraft) {
      pushUndo();
      const reason = edgeCloseReason.trim() || 'Đang sửa chữa / tạm đóng';
      setDraftEdges((prev) =>
        prev.map((e) => (e.id === edge.id ? { ...e, is_open: !e.is_open, closed_reason: e.is_open ? reason : '' } : e)),
      );
      toast({ tone: 'info', title: edge.is_open ? 'Đã đóng lối đi trong bản nháp' : 'Đã mở lối đi trong bản nháp', description: 'Lưu và xuất bản để bệnh nhân thấy thay đổi.' });
      return;
    }
    const res = await toggleEdgeMut.run(user.id, edge.id, !edge.is_open, edgeCloseReason);
    if (res.ok) {
      reloadBundle();
      toast({
        tone: 'info',
        title: res.value.is_open ? 'Đã mở lại lối đi' : 'Đã đóng tạm thời đoạn đường',
        description: res.value.is_open ? 'Tuyến đường có thể đi qua lại bình thường.' : res.value.closed_reason,
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleCreateQr = async () => {
    if (!user || !loadedBundle || !qrNodeId) return;
    // The chosen point may exist only in the unsaved drawing.
    if (dirty && !(await handleSaveDraft())) return;
    const res = await createQrMut.run(user.id, {
      map_version_id: loadedBundle.version.id,
      node_id: qrNodeId,
      label: qrLabel,
      location_hint: qrHint,
    });
    if (res.ok) {
      setQrLabel('');
      setQrHint('');
      reloadBundle();
      toast({ tone: 'success', title: 'Đã tạo mã QR định vị', description: res.value.qr_code });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleSaveQrImage = async (label: string, code: string) => {
    const cells = encodeQr(code);
    const result = cells ? await savePng(`qr-${searchText(label).replace(/[^a-z0-9]+/g, '-')}.png`, qrToPng(cells)) : 'failed';
    if (result === 'saved' || result === 'downloaded') {
      toast({ tone: 'success', title: 'Đã lưu ảnh mã QR', description: 'In ảnh này và dán đúng vị trí đã đặt tên.' });
    } else {
      toast({ tone: 'error', title: result === 'denied' ? 'Chưa có quyền lưu ảnh' : 'Không lưu được ảnh' });
    }
  };

  const nodeLabel = (id: string) => draftNodes.find((n) => n.id === id)?.label || id;
  const wanted = searchText(placeQuery);
  const matchingEdges = draftEdges.filter((e) => searchText(`${nodeLabel(e.from_node_id)} ${nodeLabel(e.to_node_id)} ${INDOOR_EDGE_LABEL[e.edge_type]}`).includes(wanted));
  const matchingNodes = draftNodes.filter((n) => searchText(n.label || n.id).includes(wanted));

  if (!user || user.role !== 'admin') {
    return (
      <Screen scroll>
        <EmptyState
          icon="shield-outline"
          title="Không có quyền truy cập"
          description="Chỉ Quản trị viên mới được xây dựng và xuất bản sơ đồ nội viện."
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <PageHeader
        title="Bản đồ nội viện (2D/3D)"
        subtitle="Quản trị tòa nhà, tầng, sơ đồ mặt bằng, mạng lưới định tuyến, QR và xuất bản phiên bản"
        action={
          <Button
            title="Tạo bản nháp mới"
            icon="add-circle-outline"
            size="sm"
            loading={createDraftMut.busy}
            onPress={() => void handleCreateDraft(false)}
          />
        }
      />

      {/* Branch Selector */}
      <Card style={styles.card}>
        <ThemedText type="smallBold">Chọn chi nhánh quản lý</ThemedText>
        <View style={styles.chipRow}>
          {(branches ?? []).map((b) => {
            const active = b.id === selectedBranchId;
            return (
              <Pressable
                key={b.id}
                accessibilityRole="button"
                onPress={() => {
                  setSelectedBranchId(b.id);
                  setValidationReport(null);
                }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.primary : theme.backgroundElement,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}>
                <ThemedText type="small" style={{ color: active ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                  {b.name}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { id: 'editor', label: 'Trình sửa 2D/3D' },
          { id: 'structure', label: 'Tòa nhà & Tầng' },
          { id: 'edges_qr', label: 'Lối đi & QR' },
          { id: 'versions', label: 'Phiên bản', count: overview?.versions.length ?? 0 },
        ]}
      />

      {/* ================================================================= */}
      {/* TAB 1: VISUAL 2D/3D MAP EDITOR                                    */}
      {/* ================================================================= */}
      {tab === 'editor' ? (
        <View style={styles.section}>
          {loadedBundle ? (
            <>
              {/* Active Version Header & Publish Bar */}
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <ThemedText type="heading">
                      {loadedBundle.version.title} (v{loadedBundle.version.version_number})
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {draftObjects.length} đối tượng · {draftNodes.length} điểm định tuyến · {draftEdges.length} đoạn đường
                    </ThemedText>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: INDOOR_STATUS_LABEL[loadedBundle.version.status].bg },
                    ]}>
                    <ThemedText
                      type="caption"
                      style={{ color: INDOOR_STATUS_LABEL[loadedBundle.version.status].color, fontWeight: '700' }}>
                      {INDOOR_STATUS_LABEL[loadedBundle.version.status].label}
                    </ThemedText>
                  </View>
                </View>

                {!isDraft ? (
                  <Notice tone="info">
                    Phiên bản này đang ở trạng thái “{INDOOR_STATUS_LABEL[loadedBundle.version.status].label}” nên không sửa trực tiếp để tránh làm hỏng bản đồ bệnh nhân đang xem. Bấm “Tạo bản nháp mới” để nhân bản và chỉnh sửa an toàn.
                  </Notice>
                ) : null}

                <View style={styles.chipRow}>
                  {isDraft ? (
                    <>
                      <Button
                        title={dirty ? 'Lưu bản nháp *' : 'Lưu bản nháp'}
                        icon="save-outline"
                        size="sm"
                        loading={saveDraftMut.busy}
                        onPress={() => void handleSaveDraft()}
                      />
                      <Button
                        title="Hoàn tác"
                        icon="arrow-undo-outline"
                        size="sm"
                        variant="secondary"
                        disabled={undoStack.length === 0}
                        onPress={handleUndo}
                      />
                      <Button
                        title="Làm lại"
                        icon="arrow-redo-outline"
                        size="sm"
                        variant="secondary"
                        disabled={redoStack.length === 0}
                        onPress={handleRedo}
                      />
                    </>
                  ) : null}
                  <Button
                    title="Kiểm tra hợp lệ"
                    icon="checkmark-done-outline"
                    size="sm"
                    variant="secondary"
                    onPress={handleValidate}
                  />
                  {isDraft ? (
                    <Button
                      title="Xuất bản sơ đồ"
                      icon="cloud-upload-outline"
                      size="sm"
                      loading={publishMut.busy}
                      onPress={() => void handlePublish()}
                    />
                  ) : null}
                </View>
              </Card>

              {/* Validation Report */}
              {validationReport ? (
                <Card accent={validationReport.isValid ? theme.success : theme.danger} style={styles.card}>
                  <ThemedText type="heading" themeColor={validationReport.isValid ? 'success' : 'danger'}>
                    {validationReport.isValid
                      ? 'Kiểm tra hợp lệ: ĐẠT (0 lỗi nghiêm trọng)'
                      : `Chặn xuất bản: ${validationReport.errorCount} lỗi, ${validationReport.warningCount} cảnh báo`}
                  </ThemedText>
                  {validationReport.issues.map((issue) => (
                    <View
                      key={issue.id}
                      style={[
                        styles.issueRow,
                        { backgroundColor: issue.severity === 'error' ? theme.dangerSoft : theme.warningSoft },
                      ]}>
                      <Icon
                        name={issue.severity === 'error' ? 'close-circle' : 'warning'}
                        size={16}
                        color={issue.severity === 'error' ? 'danger' : 'warning'}
                      />
                      <ThemedText type="caption" style={styles.flex}>
                        [{issue.code}] {issue.detail}
                      </ThemedText>
                    </View>
                  ))}
                </Card>
              ) : null}

              {/* Building + Floor Selector & 2D/3D Switch */}
              <Card style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={styles.chipRow}>
                    {buildings.map((b) => (
                      <Pressable
                        key={b.id}
                        accessibilityRole="button"
                        onPress={() => setSelectedBuildingId(b.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: b.id === effectiveBuildingId ? theme.primary : theme.backgroundElement,
                            borderColor: b.id === effectiveBuildingId ? theme.primary : theme.border,
                          },
                        ]}>
                        <ThemedText
                          type="caption"
                          style={{ color: b.id === effectiveBuildingId ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                          {b.name}
                        </ThemedText>
                      </Pressable>
                    ))}
                  </View>
                  <Segmented
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { id: '2d', label: '2D' },
                      { id: '3d', label: '3D' },
                    ]}
                  />
                </View>

                <View style={styles.chipRow}>
                  {floors.map((f) => (
                    <Pressable
                      key={f.id}
                      accessibilityRole="button"
                      onPress={() => setSelectedFloorId(f.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: f.id === effectiveFloorId ? theme.primarySoft : theme.backgroundElement,
                          borderColor: f.id === effectiveFloorId ? theme.primary : theme.border,
                        },
                      ]}>
                      <ThemedText
                        type="caption"
                        style={{ color: f.id === effectiveFloorId ? theme.primary : theme.text, fontWeight: '700' }}>
                        {f.name}
                      </ThemedText>
                    </Pressable>
                  ))}
                </View>

                {/* Tool Palette (Draft Only) */}
                {isDraft && viewMode === '2d' ? (
                  <View style={styles.toolSection}>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Công cụ vẽ (chạm vào bản đồ để đặt đối tượng):
                    </ThemedText>
                    <View style={styles.chipRow}>
                      {(
                        [
                          ['select', 'Chọn / Sửa'],
                          ['add_room', '+ Phòng khám'],
                          ['add_entrance', '+ Lối vào chính'],
                          ['add_reception', '+ Quầy tiếp nhận'],
                          ['add_pharmacy', '+ Nhà thuốc'],
                          ['add_lab', '+ Xét nghiệm'],
                          ['add_waiting', '+ Khu chờ'],
                          ['add_wall', '+ Tường'],
                          ['add_corridor', '+ Hành lang'],
                          ['add_elevator', '+ Thang máy'],
                          ['add_stairs', '+ Cầu thang'],
                          ['add_restroom', '+ Nhà VS'],
                          ['add_restricted', '+ Khu cấm'],
                          ['add_node', '+ Điểm nối'],
                          ['connect_edge', 'Nối 2 điểm'],
                        ] as [EditorTool, string][]
                      ).map(([id, label]) => (
                        <Pressable
                          key={id}
                          accessibilityRole="button"
                          onPress={() => {
                            setTool(id);
                            setConnectFromNodeId(null);
                          }}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: tool === id ? theme.primary : theme.surfaceSubtle,
                              borderColor: tool === id ? theme.primary : theme.border,
                            },
                          ]}>
                          <ThemedText type="caption" style={{ color: tool === id ? '#FFFFFF' : theme.text, fontWeight: '600' }}>
                            {label}
                          </ThemedText>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
              </Card>

              {/* Map Canvas (2D or 3D) */}
              {viewMode === '2d' && currentFloor ? (
                <FloorPlan2D
                  floor={currentFloor}
                  objects={draftObjects}
                  nodes={draftNodes}
                  edges={draftEdges}
                  qrLocations={loadedBundle.qrLocations}
                  editorMode
                  selectedObjectId={selectedObjectId}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  connectFromNodeId={connectFromNodeId}
                  onSelectObject={(o) => {
                    setSelectedObjectId(o.id);
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                  }}
                  onSelectNode={handleNodePress}
                  onSelectEdge={(e) => {
                    setSelectedEdgeId(e.id);
                    setSelectedObjectId(null);
                    setSelectedNodeId(null);
                  }}
                  onCanvasTap={handleCanvasTap}
                  height={400}
                />
              ) : viewMode === '3d' && workingBundle && effectiveBuildingId ? (
                <FloorPlan3D
                  bundle={workingBundle}
                  buildingId={effectiveBuildingId}
                  currentFloorId={effectiveFloorId}
                  onSelectRoom={(room, bld, fl) => {
                    setSelectedObjectId(room.id);
                    toast({ tone: 'info', title: `${room.name} (${room.code})`, description: `${bld.name} · ${fl.name}` });
                  }}
                  height={400}
                />
              ) : null}

              {/* Selected Object Inspector */}
              {selectedObject ? (
                <Card style={styles.card}>
                  <View style={styles.rowBetween}>
                    <ThemedText type="heading">
                      Thuộc tính: {INDOOR_OBJECT_META[selectedObject.object_type].label}
                    </ThemedText>
                    {isDraft ? (
                      <Button title="Xóa" size="sm" variant="danger" onPress={deleteSelectedObject} />
                    ) : null}
                  </View>
                  <View style={styles.grid2}>
                    <View style={styles.flex}>
                      <TextField
                        label="Mã phòng / ký hiệu"
                        value={selectedObject.code}
                        editable={isDraft}
                        onChangeText={(v) => updateSelectedObject({ code: v })}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label="Tên hiển thị"
                        value={selectedObject.name}
                        editable={isDraft}
                        onChangeText={(v) => updateSelectedObject({ name: v })}
                      />
                    </View>
                  </View>
                  <View style={styles.grid2}>
                    <View style={styles.flex}>
                      <TextField
                        label="Khoa / Khu chức năng"
                        value={selectedObject.department}
                        editable={isDraft}
                        onChangeText={(v) => updateSelectedObject({ department: v })}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label="Tọa độ X, Y (m)"
                        value={`${selectedObject.x}, ${selectedObject.y}`}
                        editable={false}
                      />
                    </View>
                  </View>
                  {selectedObject.object_type === 'room' ? (
                    <ThemedText type="caption" themeColor="textSecondary">
                      Đặt mã phòng trùng với số phòng trong hồ sơ bác sĩ để lịch hẹn của bác sĩ đó dẫn tới đúng phòng này.
                    </ThemedText>
                  ) : null}
                  {isDraft ? (
                    <View style={styles.chipRow}>
                      <Button title="← X-1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ x: Math.max(0, selectedObject.x - 1) })} />
                      <Button title="→ X+1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ x: selectedObject.x + 1 })} />
                      <Button title="↑ Y-1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ y: Math.max(0, selectedObject.y - 1) })} />
                      <Button title="↓ Y+1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ y: selectedObject.y + 1 })} />
                      <Button title="Rộng +1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ width: selectedObject.width + 1 })} />
                      <Button title="Cao +1m" size="sm" variant="secondary" onPress={() => updateSelectedObject({ height: selectedObject.height + 1 })} />
                    </View>
                  ) : null}
                </Card>
              ) : null}

              {/* Selected Node Inspector */}
              {selectedNode ? (
                <Card style={styles.card}>
                  <View style={styles.rowBetween}>
                    <ThemedText type="heading">
                      Điểm định tuyến: {INDOOR_NODE_LABEL[selectedNode.node_type]}
                    </ThemedText>
                    {isDraft ? (
                      <Button title="Xóa điểm" size="sm" variant="danger" onPress={deleteSelectedNode} />
                    ) : null}
                  </View>
                  <TextField
                    label="Nhãn mốc nhận biết"
                    value={selectedNode.label}
                    editable={isDraft}
                    onChangeText={(v) => updateSelectedNode({ label: v })}
                  />
                  {isDraft ? (
                    <>
                      <View style={styles.chipRow}>
                        <Button
                          title={selectedNode.is_public_start ? 'Điểm xuất phát công cộng: BẬT' : 'Điểm xuất phát công cộng: TẮT'}
                          size="sm"
                          variant="secondary"
                          onPress={() => updateSelectedNode({ is_public_start: !selectedNode.is_public_start })}
                        />
                      </View>
                      {/* Cross-floor vertical linking */}
                      {(selectedNode.node_type === 'elevator' || selectedNode.node_type === 'stairs') ? (
                        <View style={styles.section}>
                          <ThemedText type="caption" themeColor="textSecondary">
                            Liên kết thang máy / cầu thang với tầng khác:
                          </ThemedText>
                          <View style={styles.chipRow}>
                            {draftNodes
                              .filter(
                                (n) =>
                                  n.id !== selectedNode.id &&
                                  n.floor_id !== selectedNode.floor_id &&
                                  n.node_type === selectedNode.node_type,
                              )
                              .map((target) => (
                                <Pressable
                                  key={target.id}
                                  accessibilityRole="button"
                                  onPress={() => setVerticalTargetNodeId(target.id)}
                                  style={[
                                    styles.chip,
                                    {
                                      backgroundColor: verticalTargetNodeId === target.id ? theme.primary : theme.backgroundElement,
                                      borderColor: theme.border,
                                    },
                                  ]}>
                                  <ThemedText
                                    type="caption"
                                    style={{ color: verticalTargetNodeId === target.id ? '#FFFFFF' : theme.text }}>
                                    {target.label || target.id}
                                  </ThemedText>
                                </Pressable>
                              ))}
                          </View>
                          {verticalTargetNodeId ? (
                            <Button title="Tạo kết nối liên tầng" size="sm" onPress={handleLinkVerticalNode} />
                          ) : null}
                        </View>
                      ) : null}
                    </>
                  ) : null}
                </Card>
              ) : null}

              {/* Selected Edge Inspector */}
              {selectedEdge ? (
                <Card style={styles.card}>
                  <ThemedText type="heading">
                    Đoạn đường ({INDOOR_EDGE_LABEL[selectedEdge.edge_type]}) · {selectedEdge.distance_meters} m
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Trạng thái: {selectedEdge.is_open ? 'Đang mở' : `Đang đóng (${selectedEdge.closed_reason})`} · Xe lăn:{' '}
                    {selectedEdge.wheelchair_accessible ? 'Phù hợp' : 'Không phù hợp'}
                  </ThemedText>
                  {isDraft ? (
                    <View style={styles.chipRow}>
                      <Button
                        title={selectedEdge.wheelchair_accessible ? 'Tắt hỗ trợ xe lăn' : 'Bật hỗ trợ xe lăn'}
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          pushUndo();
                          setDraftEdges((prev) =>
                            prev.map((e) =>
                              e.id === selectedEdge.id ? { ...e, wheelchair_accessible: !e.wheelchair_accessible } : e,
                            ),
                          );
                        }}
                      />
                      <Button
                        title="Xóa đoạn đường"
                        size="sm"
                        variant="danger"
                        onPress={() => {
                          pushUndo();
                          setDraftEdges((prev) => prev.filter((e) => e.id !== selectedEdge.id));
                          setSelectedEdgeId(null);
                        }}
                      />
                    </View>
                  ) : null}
                </Card>
              ) : null}
            </>
          ) : overviewError || bundleError ? (
            <ErrorState
              onRetry={() => {
                reloadOverview();
                reloadBundle();
              }}
            />
          ) : !overview || bundleLoading ? (
            <SkeletonList count={2} height={160} />
          ) : (
            <EmptyState
              icon="map-outline"
              title="Chi nhánh chưa có sơ đồ nội viện"
              description="Tạo tòa nhà, tầng ở tab 'Tòa nhà & Tầng', sau đó bấm 'Tạo bản nháp mới' để bắt đầu."
              action={<Button title="Tạo bản nháp trống" onPress={() => void handleCreateDraft(true)} />}
            />
          )}
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 2: HOSPITAL STRUCTURE & REFERENCE BLUEPRINT LAYER             */}
      {/* ================================================================= */}
      {tab === 'structure' ? (
        <View style={styles.section}>
          <Card style={styles.card}>
            <ThemedText type="heading">Thêm Tòa nhà / Khu vực mới</ThemedText>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Mã tòa nhà" value={newBldCode} onChangeText={setNewBldCode} placeholder="VD: C" />
              </View>
              <View style={styles.flex}>
                <TextField label="Khu vực" value={newBldZone} onChangeText={setNewBldZone} placeholder="VD: Khu Tây" />
              </View>
            </View>
            <TextField label="Tên tòa nhà" value={newBldName} onChangeText={setNewBldName} placeholder="VD: Tòa nhà C (Khoa Ngoại)" />
            <Button title="Thêm tòa nhà" loading={saveBuildingMut.busy} onPress={() => void handleAddBuilding()} />
          </Card>

          <Card style={styles.card}>
            <ThemedText type="heading">Thêm Tầng cho Tòa nhà đang chọn</ThemedText>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Số tầng" value={newFloorNum} onChangeText={setNewFloorNum} keyboardType="number-pad" />
              </View>
              <View style={styles.flex}>
                <TextField label="Tên tầng" value={newFloorName} onChangeText={setNewFloorName} placeholder="VD: Tầng 4" />
              </View>
            </View>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Chiều rộng (m)" value={newFloorW} onChangeText={setNewFloorW} keyboardType="number-pad" />
              </View>
              <View style={styles.flex}>
                <TextField label="Chiều sâu (m)" value={newFloorH} onChangeText={setNewFloorH} keyboardType="number-pad" />
              </View>
            </View>
            <Button title="Thêm tầng mới" loading={saveFloorMut.busy} onPress={() => void handleAddFloor()} />
          </Card>

          {currentFloor ? (
            <Card style={styles.card}>
              <ThemedText type="heading">Nhập ảnh sơ đồ / Bản vẽ tham chiếu ({currentFloor.name})</ThemedText>
              <Notice tone="info">
                Ảnh sơ đồ chỉ là lớp nền tham chiếu để Admin căn chỉnh tỷ lệ và số hóa phòng, hành lang, điểm định tuyến lên trên. Không thể xuất bản bản đồ nếu chưa có mạng lưới định tuyến hợp lệ.
              </Notice>
              <TextField
                label="URL ảnh sơ đồ mặt bằng (PNG/JPG/SVG)"
                value={refImageUri}
                onChangeText={setRefImageUri}
                placeholder="https://example.com/floor-plan.png"
              />
              <TextField
                label="Độ mờ lớp nền (0.1 – 1.0)"
                value={refOpacity}
                onChangeText={setRefOpacity}
                keyboardType="decimal-pad"
              />
              <Button title="Lưu lớp nền tham chiếu" loading={saveFloorMut.busy} onPress={() => void handleSaveReferenceBlueprint()} />
            </Card>
          ) : null}
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 3: LIVE CORRIDOR / ELEVATOR CLOSURE & QR MANAGER              */}
      {/* ================================================================= */}
      {tab === 'edges_qr' && loadedBundle ? (
        <View style={styles.section}>
          <TextField
            icon="search-outline"
            label="Tìm lối đi hoặc điểm trên sơ đồ"
            value={placeQuery}
            onChangeText={setPlaceQuery}
            placeholder="VD: thang máy, P.201, sảnh"
            autoCorrect={false}
          />
          <Card style={styles.card}>
            <ThemedText type="heading">Đóng / Mở lối đi & Thang máy (cập nhật định tuyến ngay)</ThemedText>
            <TextField
              label="Lý do tạm đóng (khi đóng lối đi)"
              value={edgeCloseReason}
              onChangeText={setEdgeCloseReason}
            />
            {matchingEdges.slice(0, 14).map((edge) => {
              return (
                <View key={edge.id} style={[styles.listRow, { borderColor: theme.borderSubtle }]}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">
                      {nodeLabel(edge.from_node_id)} ↔ {nodeLabel(edge.to_node_id)}
                    </ThemedText>
                    <ThemedText type="caption" themeColor={edge.is_open ? 'success' : 'danger'}>
                      {INDOOR_EDGE_LABEL[edge.edge_type]} · {edge.distance_meters}m ·{' '}
                      {edge.is_open ? 'Đang mở' : `ĐÃ ĐÓNG: ${edge.closed_reason}`}
                    </ThemedText>
                  </View>
                  <Button
                    title={edge.is_open ? 'Đóng' : 'Mở lại'}
                    size="sm"
                    variant={edge.is_open ? 'danger' : 'secondary'}
                    onPress={() => void handleToggleEdgeLive(edge)}
                  />
                </View>
              );
            })}
            {matchingEdges.length > 14 ? (
              <ThemedText type="caption" themeColor="textSecondary">
                Còn {matchingEdges.length - 14} lối đi khác. Nhập tên điểm ở ô tìm kiếm để thu gọn danh sách.
              </ThemedText>
            ) : null}
          </Card>

          <Card style={styles.card}>
            <ThemedText type="heading">Quản lý điểm quét QR định vị ({loadedBundle.qrLocations.length})</ThemedText>
            {loadedBundle.qrLocations.map((qr) => (
              <View key={qr.id} style={[styles.listRow, { borderColor: theme.borderSubtle }]}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">{qr.label}</ThemedText>
                  <ThemedText type="caption" themeColor="primary" selectable>
                    {qr.qr_code}
                  </ThemedText>
                  {qr.location_hint ? (
                    <ThemedText type="caption" themeColor="textSecondary">
                      {qr.location_hint}
                    </ThemedText>
                  ) : null}
                </View>
                <Button
                  title="Lưu ảnh QR"
                  icon="download-outline"
                  size="sm"
                  variant="secondary"
                  onPress={() => void handleSaveQrImage(qr.label, qr.qr_code)}
                />
              </View>
            ))}

            <ThemedText type="smallBold" style={{ marginTop: Spacing.sm }}>
              Tạo mã QR mới cho điểm định vị
            </ThemedText>
            <View style={styles.chipRow}>
              {matchingNodes.slice(0, 10).map((n) => (
                <Pressable
                  key={n.id}
                  accessibilityRole="button"
                  onPress={() => setQrNodeId(n.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: qrNodeId === n.id ? theme.primary : theme.backgroundElement,
                      borderColor: theme.border,
                    },
                  ]}>
                  <ThemedText type="caption" style={{ color: qrNodeId === n.id ? '#FFFFFF' : theme.text }}>
                    {n.label || n.id}
                  </ThemedText>
                </Pressable>
              ))}
            </View>
            {matchingNodes.length > 10 ? (
              <ThemedText type="caption" themeColor="textSecondary">
                Còn {matchingNodes.length - 10} điểm khác. Nhập tên ở ô tìm kiếm phía trên.
              </ThemedText>
            ) : null}
            <TextField label="Tên vị trí QR" value={qrLabel} onChangeText={setQrLabel} placeholder="VD: Sảnh trước Thang máy B" />
            <TextField label="Gợi ý vị trí dán mã" value={qrHint} onChangeText={setQrHint} placeholder="VD: Cột số 2 đối diện quầy thuốc" />
            <Button title="Tạo mã QR xác thực" loading={createQrMut.busy} disabled={!qrNodeId || !qrLabel.trim()} onPress={() => void handleCreateQr()} />
          </Card>
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 4: VERSION HISTORY & ROLLBACK                                 */}
      {/* ================================================================= */}
      {tab === 'versions' && overview ? (
        <View style={styles.section}>
          <Card style={styles.card}>
            <ThemedText type="heading">Danh sách phiên bản sơ đồ ({overview.versions.length})</ThemedText>
            {overview.versions.map((ver) => {
              const badge = INDOOR_STATUS_LABEL[ver.status];
              return (
                <View key={ver.id} style={[styles.listRow, { borderColor: theme.borderSubtle }]}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">
                      v{ver.version_number} · {ver.title}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Trạng thái: {badge.label}
                    </ThemedText>
                  </View>
                  <View style={styles.chipRow}>
                    <Button
                      title="Mở"
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        setSelectedVersionId(ver.id);
                        setTab('editor');
                      }}
                    />
                    {ver.status === 'archived' ? (
                      <Button
                        title="Khôi phục"
                        size="sm"
                        loading={rollbackMut.busy}
                        onPress={() => void handleRollback(ver.id)}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>

          <Card style={styles.card}>
            <ThemedText type="heading">Lịch sử chỉnh sửa ({overview.history.length})</ThemedText>
            {overview.history.slice(0, 12).map((h) => (
              <View key={h.id} style={[styles.listRow, { borderColor: theme.borderSubtle }]}>
                <View style={styles.flex}>
                  <ThemedText type="small">{h.summary}</ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    {h.actor_name} · {fmtDateTime(h.created_at)}
                  </ThemedText>
                </View>
              </View>
            ))}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  card: { gap: Spacing.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
  flex: { flex: 1 },
  grid2: { flexDirection: 'row', gap: Spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.full,
  },
  toolSection: { gap: Spacing.xs },
  issueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.xs,
    padding: Spacing.sm,
    borderRadius: Radius.md,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
  },
});
