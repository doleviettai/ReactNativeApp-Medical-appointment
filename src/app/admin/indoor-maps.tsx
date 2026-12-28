import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { adminGetMapVersionBundle, resolveBuildingStatus, resolveFloorStatus } from '@/core/data/indoor-repository';
import { removeIndoorObject, updateIndoorObjectGeometry } from '@/core/domain/indoor-editor-rules';
import { buildDaNangSampleDraftLayout } from '@/core/domain/danang-sample-template';
import {
  calibrateFromTwoPoints,
  computeAreaSqMeters,
  findOverlappingObjects,
  formatLength,
  metersToUnit,
  previewFloorResize,
  snapToNearbyObjects,
  unitToMeters,
  validateNodeWithinFloorBounds,
  validateObjectWithinFloorBounds,
} from '@/core/domain/indoor-measurement';
import { computeIndoorRoute } from '@/core/domain/indoor-routing';
import type {
  BuildingDependencies,
  FloorDependencies,
  IndoorBuilding,
  IndoorFloor,
  IndoorMapBundle,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
  IndoorObjectType,
  IndoorRoute,
  IndoorValidationReport,
  MeasurementUnit,
} from '@/core/domain/indoor-types';
import {
  compareIndoorMapBundles,
  type IndoorMapDiffSummary,
  validateIndoorMapBundle,
} from '@/core/domain/indoor-validation';
import { fmtDateTime, searchText } from '@/core/utils/format';
import { useBranches } from '@/features/branches/hooks/use-branches';
import {
  useAdminCheckBuildingDependencies,
  useAdminCheckFloorDependencies,
  useAdminCloneFloor,
  useAdminCreateDraftMap,
  useAdminDeleteBuilding,
  useAdminDeleteFloor,
  useAdminDeleteMapVersion,
  useAdminExportMapJson,
  useAdminImportMapJson,
  useAdminIndoorBundle,
  useAdminIndoorOverview,
  useAdminPublishMap,
  useAdminRestoreVersionAsNew,
  useAdminRollbackMap,
  useAdminSaveBuilding,
  useAdminSaveDraftContents,
  useAdminSaveFloor,
  useAdminSetBuildingStatus,
  useAdminSetFloorStatus,
  useAdminToggleEdgeStatus,
  useAdminUnpublishMap,
  useAdminUploadFloorplan,
} from '@/features/indoor/hooks/use-indoor';
import { AdminLocationQrPanel } from '@/features/indoor/ui/admin-location-qr-panel';
import { FloorPlan2D } from '@/features/indoor/ui/floor-plan-2d';
import { FloorPlan3D } from '@/features/indoor/ui/floor-plan-3d';
import {
  ENTITY_STATUS_LABEL,
  INDOOR_EDGE_LABEL,
  INDOOR_NODE_LABEL,
  INDOOR_OBJECT_META,
  INDOOR_STATUS_LABEL,
  VERIFICATION_STATUS_LABEL,
} from '@/features/indoor/ui/indoor-labels';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { pickFloorplanImage } from '@/shared/platform/pick-photo';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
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
  | 'add_doctor_office'
  | 'add_lab'
  | 'add_ultrasound'
  | 'add_xray'
  | 'add_reception'
  | 'add_payment'
  | 'add_waiting'
  | 'add_restroom'
  | 'add_stairs'
  | 'add_elevator'
  | 'add_corridor'
  | 'add_door'
  | 'add_entrance'
  | 'add_exit'
  | 'add_emergency_exit'
  | 'add_restricted'
  | 'add_pharmacy'
  | 'add_parking'
  | 'add_outdoor_walkway'
  | 'add_utility'
  | 'add_wall'
  | 'add_wheelchair_path'
  | 'add_qr_point'
  | 'add_waypoint'
  | 'add_junction'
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
  const { isDesktop } = useResponsiveLayout();

  const params = useLocalSearchParams<{ branchId?: string; buildingId?: string }>();
  const { data: branches } = useBranches({ includeInactive: true });
  const [pickedBranchId, setSelectedBranchId] = useState<string>(params.branchId ?? '');
  const selectedBranchId = pickedBranchId || (branches?.[0]?.id ?? '');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [floorDeleteReason, setFloorDeleteReason] = useState('');
  const [tab, setTab] = useState<AdminTab>('editor');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');

  const { data: overview, error: overviewError, reload: reloadOverview } = useAdminIndoorOverview(user?.id, selectedBranchId);
  const [selectedVersionId, setSelectedVersionId] = useState<string | undefined>(undefined);

  const effectiveVersionId = useMemo(() => {
    if (!overview || overview.versions.length === 0) return undefined;
    if (selectedVersionId && overview.versions.some((v) => v.id === selectedVersionId)) {
      return selectedVersionId;
    }
    const editable = overview.versions.find((v) => v.status === 'draft' || v.status === 'saved');
    const published = overview.versions.find((v) => v.status === 'published');
    return (editable ?? published ?? overview.versions[0]).id;
  }, [overview, selectedVersionId]);

  const { data: loadedBundle, loading: bundleLoading, error: bundleError, reload: reloadBundle } = useAdminIndoorBundle(user?.id, effectiveVersionId);

  // Mutations
  const saveBuildingMut = useAdminSaveBuilding();
  const setBuildingStatusMut = useAdminSetBuildingStatus();
  const checkBldDepsMut = useAdminCheckBuildingDependencies();
  const deleteBldMut = useAdminDeleteBuilding();
  const saveFloorMut = useAdminSaveFloor();
  const setFloorStatusMut = useAdminSetFloorStatus();
  const checkFloorDepsMut = useAdminCheckFloorDependencies();
  const deleteFloorMut = useAdminDeleteFloor();
  const cloneFloorMut = useAdminCloneFloor();
  const createDraftMut = useAdminCreateDraftMap();
  const saveDraftMut = useAdminSaveDraftContents();
  const publishMut = useAdminPublishMap();
  const unpublishMut = useAdminUnpublishMap();
  const deleteVersionMut = useAdminDeleteMapVersion();
  const rollbackMut = useAdminRollbackMap();
  const restoreAsNewMut = useAdminRestoreVersionAsNew();
  const exportJsonMut = useAdminExportMapJson();
  const importJsonMut = useAdminImportMapJson();
  const toggleEdgeMut = useAdminToggleEdgeStatus();
  const uploadFloorplanMut = useAdminUploadFloorplan();

  // Save state & autosave indicator
  const [saveIndicator, setSaveIndicator] = useState<'idle' | 'unsaved' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [previewRoute, setPreviewRoute] = useState<IndoorRoute | null>(null);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [generatingSample, setGeneratingSample] = useState(false);
  const [showQuickGuide, setShowQuickGuide] = useState(false);
  const [showAdvancedProps, setShowAdvancedProps] = useState(false);

  // Measurement, Grid, Snap & 2-Point Calibration
  const [measureUnit, setMeasureUnit] = useState<MeasurementUnit>('m');
  const [gridSizeMeters, setGridSizeMeters] = useState<number>(1);
  const [showGrid, setShowGrid] = useState(true);
  const [showRuler, setShowRuler] = useState(true);
  const [snapGridEnabled, setSnapGridEnabled] = useState(true);
  const [snapObjectsEnabled, setSnapObjectsEnabled] = useState(true);
  const [calibrationMode, setCalibrationMode] = useState(false);
  const [calibrationPoints, setCalibrationPoints] = useState<{ xPx: number; yPx: number }[]>([]);
  const [calibrationDistInput, setCalibrationDistInput] = useState('10');

  // JSON Export/Import modal
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');

  // Building edit & safe delete modals
  const [editBldTarget, setEditBldTarget] = useState<IndoorBuilding | null>(null);
  const [editBldCode, setEditBldCode] = useState('');
  const [editBldName, setEditBldName] = useState('');
  const [editBldZone, setEditBldZone] = useState('');
  const [editBldSort, setEditBldSort] = useState('1');
  const [bldDeleteTarget, setBldDeleteTarget] = useState<IndoorBuilding | null>(null);
  const [bldDeleteDeps, setBldDeleteDeps] = useState<BuildingDependencies | null>(null);
  const [bldDeleteReason, setBldDeleteReason] = useState('');

  // Version lifecycle modals & comparison
  const [unpublishTarget, setUnpublishTarget] = useState<{ id: string; versionNumber: number; title: string } | null>(null);
  const [deleteVersionTarget, setDeleteVersionTarget] = useState<{ id: string; versionNumber: number; title: string } | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<{ id: string; versionNumber: number; title: string } | null>(null);
  const [diffSummary, setDiffSummary] = useState<IndoorMapDiffSummary | null>(null);

  // Floor safe delete, edit, resize & clone modals
  const [floorDeleteTarget, setFloorDeleteTarget] = useState<IndoorFloor | null>(null);
  const [floorDeleteDeps, setFloorDeleteDeps] = useState<FloorDependencies | null>(null);
  const [editFloorTarget, setEditFloorTarget] = useState<IndoorFloor | null>(null);
  const [editFloorCode, setEditFloorCode] = useState('');
  const [editFloorNum, setEditFloorNum] = useState('1');
  const [editFloorName, setEditFloorName] = useState('');
  const [editFloorDesc, setEditFloorDesc] = useState('');
  const [editFloorW, setEditFloorW] = useState('40');
  const [editFloorH, setEditFloorH] = useState('24');
  const [editFloorSort, setEditFloorSort] = useState('1');
  const [editFloorPpm, setEditFloorPpm] = useState('20');
  const [editFloorGrid, setEditFloorGrid] = useState('1');

  const [resizePanelOpen, setResizePanelOpen] = useState(false);
  const [resizeWidthText, setResizeWidthText] = useState('');
  const [resizeHeightText, setResizeHeightText] = useState('');
  const [resizeCeilingText, setResizeCeilingText] = useState('3.5');
  const [resizePpmText, setResizePpmText] = useState('');
  const [resizeGridText, setResizeGridText] = useState('');

  // Multi-select, Copy/Paste, Align, Lock & Soft-delete Restore state
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedObjectIds, setSelectedObjectIds] = useState<string[]>([]);
  const [clipboardObject, setClipboardObject] = useState<IndoorMapObject | null>(null);
  const [deletedObjects, setDeletedObjects] = useState<IndoorMapObject[]>([]);
  const deletedObjectGraphs = useRef(new Map<string, { nodes: IndoorNavNode[]; edges: IndoorNavEdge[] }>());

  const [cloneSourceFloor, setCloneSourceFloor] = useState<IndoorFloor | null>(null);
  const [cloneTargetBldId, setCloneTargetBldId] = useState('');
  const [cloneCode, setCloneCode] = useState('');
  const [cloneName, setCloneName] = useState('');
  const [cloneNum, setCloneNum] = useState('2');

  // Local editable draft state + undo/redo stacks
  const [draftObjects, setDraftObjects] = useState<IndoorMapObject[]>([]);
  const [draftNodes, setDraftNodes] = useState<IndoorNavNode[]>([]);
  const [draftEdges, setDraftEdges] = useState<IndoorNavEdge[]>([]);
  const [dirty, setDirty] = useState(false);
  const [pendingEditorAction, setPendingEditorAction] = useState<(() => void) | null>(null);
  const requestEditorChange = (action: () => void) => {
    if (dirty) setPendingEditorAction(() => action);
    else action();
  };
  /** Which saved content the drawing on screen started from. */
  const [base, setBase] = useState<{ id: string; updatedAt: string } | null>(null);
  const [undoStack, setUndoStack] = useState<DraftSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<DraftSnapshot[]>([]);

  // Every change in the clinic (a new booking, for example) reloads the open screens. The drawing is replaced only
  // by another version, or by newer content when nothing here is unsaved.
  useEffect(() => {
    if (!loadedBundle) return;
    const { id, updated_at: updatedAt } = loadedBundle.version;
    if (base?.id === id && (dirty || base.updatedAt >= updatedAt)) return;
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
      setDeletedObjects([]);
      deletedObjectGraphs.current.clear();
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

  // Structure creation forms (Step-by-step floor creation requires explicit building)
  const [newBldCode, setNewBldCode] = useState('');
  const [newBldName, setNewBldName] = useState('');
  const [newBldZone, setNewBldZone] = useState('');
  const [floorTargetBuildingId, setFloorTargetBuildingId] = useState('');
  const [newFloorCode, setNewFloorCode] = useState('F1');
  const [newFloorNum, setNewFloorNum] = useState('1');
  const [newFloorName, setNewFloorName] = useState('');
  const [newFloorDesc, setNewFloorDesc] = useState('');
  const [newFloorW, setNewFloorW] = useState('40');
  const [newFloorH, setNewFloorH] = useState('24');
  const [refImageUri, setRefImageUri] = useState('');
  const [refOpacity, setRefOpacity] = useState('0.45');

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

  const isDraft = loadedBundle?.version.status === 'draft' || loadedBundle?.version.status === 'saved';
  const isPublished = loadedBundle?.version.status === 'published';
  const isEditable = (isDraft || isPublished) && base?.id === loadedBundle?.version.id;

  const workingBundle = useMemo<IndoorMapBundle | null>(() => {
    if (!loadedBundle || base?.id !== loadedBundle.version.id) return null;
    return {
      ...loadedBundle,
      objects: draftObjects,
      nodes: draftNodes,
      edges: draftEdges,
    };
  }, [loadedBundle, base?.id, draftObjects, draftNodes, draftEdges]);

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
    setSaveIndicator('unsaved');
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
    if (!user || createDraftMut.busy) return;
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

  const handleSaveDraft = useCallback(async (opts: { silent?: boolean; exitAfter?: boolean } = {}): Promise<boolean> => {
    if (!user || !loadedBundle || !isEditable || !workingBundle) return false;
    // Block saving when validation fails (structural, bounds, connectivity, or wall-crossing errors)
    const report = validateIndoorMapBundle(workingBundle);
    if (isPublished && !report.isValid) {
      setValidationReport(report);
      if (!opts.silent) {
        setSaveIndicator('error');
        toast({
          tone: 'error',
          title: `Không thể lưu: phát hiện ${report.errorCount} lỗi kiểm tra`,
          description: report.issues.find((i) => i.severity === 'error')?.detail ?? 'Vui lòng khắc phục lỗi trước khi lưu bản đồ.',
        });
      }
      return false;
    }
    setValidationReport(report);
    const editsAtSave = edits.current;
    setSaveIndicator('saving');
    const res = await saveDraftMut.run(user.id, loadedBundle.version.id, {
      objects: draftObjects,
      nodes: draftNodes,
      edges: draftEdges,
      expectedUpdatedAt: base?.updatedAt,
      markSaved: true,
    });
    if (res.ok) {
      setBase({ id: res.value.version.id, updatedAt: res.value.version.updated_at });
      setLastSavedAt(res.value.version.updated_at);
      if (edits.current === editsAtSave) {
        setDirty(false);
        setSaveIndicator('saved');
      } else {
        setSaveIndicator('unsaved');
      }
      reloadBundle();
      if (!opts.silent) {
        toast({ tone: 'success', title: isPublished ? 'Đã cập nhật bản đồ chính thức' : 'Đã lưu bản nháp', description: isPublished ? 'Bệnh nhân nhận bản đồ đã cập nhật khi tải lại.' : 'Bản nháp được lưu và có thể tiếp tục hoàn thiện đường đi.' });
      }
      if (opts.exitAfter && edits.current === editsAtSave) {
        router.back();
      }
    } else if (res.code === 'CONFLICT') {
      setSaveIndicator('error');
      toast({
        tone: 'error',
        title: 'Phát hiện xung đột phiên bản',
        description: 'Quản trị viên khác vừa cập nhật bản đồ này. Hãy tải lại hoặc lưu thành bản sao để tránh ghi đè.',
      });
    } else {
      setSaveIndicator('error');
      if (!opts.silent) toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
    return res.ok;
  }, [user, loadedBundle, isEditable, isPublished, workingBundle, saveDraftMut, draftObjects, draftNodes, draftEdges, base?.updatedAt, reloadBundle, toast]);

  const handleGenerateDaNangSample = async () => {
    if (!user || !selectedBranchId || generatingSample) return;
    setGeneratingSample(true);
    try {
      // 1. Reuse existing active building & floors if present; otherwise create sample building & 2 floors (never overwrite existing!)
      const activeBuildings = (overview?.buildings ?? []).filter((b) => resolveBuildingStatus(b) === 'active');
      let targetBld = activeBuildings.find((b) => b.id === effectiveBuildingId) ?? activeBuildings[0] ?? null;
      if (!targetBld) {
        const bRes = await saveBuildingMut.run(user.id, {
          branch_id: selectedBranchId,
          code: 'DN-A',
          name: 'Tòa nhà Mẫu A — Trụ sở Đà Nẵng [MẪU]',
          zone_name: 'Khu Khám Bệnh [MẪU]',
          description: '[MẪU DRAFT] Tòa nhà mẫu khởi tạo cho Trụ sở Đà Nẵng. Admin cần xác minh theo bản vẽ thực tế.',
          expected_floors: 2,
          status: 'active',
        });
        if (!bRes.ok) {
          toast({ tone: 'error', ...ERROR_MESSAGE[bRes.code] });
          return;
        }
        targetBld = bRes.value;
      }

      const activeFloors = (overview?.floors ?? [])
        .filter((f) => f.building_id === targetBld!.id && resolveFloorStatus(f) === 'active')
        .sort((a, b) => a.floor_number - b.floor_number);
      let fl1 = activeFloors[0] ?? null;
      let fl2 = activeFloors[1] ?? null;

      if (!fl1) {
        const f1Res = await saveFloorMut.run(user.id, {
          branch_id: selectedBranchId,
          building_id: targetBld.id,
          code: 'F1',
          floor_number: 1,
          name: 'Tầng 1 — Sảnh & Khám bệnh [MẪU]',
          description: '[MẪU DRAFT] Tầng 1 mẫu Trụ sở Đà Nẵng.',
          width_meters: 40,
          height_meters: 24,
          ceiling_height_meters: 3.5,
          pixels_per_meter: 20,
          grid_size_meters: 1,
          verification_status: 'sample',
          sort_order: 1,
          status: 'active',
        });
        if (!f1Res.ok) {
          toast({ tone: 'error', ...ERROR_MESSAGE[f1Res.code] });
          return;
        }
        fl1 = f1Res.value;
      }

      if (!fl2) {
        const nextNum = Math.max(2, fl1.floor_number + 1);
        const f2Res = await saveFloorMut.run(user.id, {
          branch_id: selectedBranchId,
          building_id: targetBld.id,
          code: `F${nextNum}`,
          floor_number: nextNum,
          name: `Tầng ${nextNum} — Phòng khám Chuyên khoa [MẪU]`,
          description: '[MẪU DRAFT] Tầng 2 mẫu Trụ sở Đà Nẵng.',
          width_meters: 40,
          height_meters: 24,
          ceiling_height_meters: 3.5,
          pixels_per_meter: 20,
          grid_size_meters: 1,
          verification_status: 'sample',
          sort_order: nextNum,
          status: 'active',
        });
        if (f2Res.ok) fl2 = f2Res.value;
      }

      // 2. Create a BRAND-NEW DRAFT version (never overwrites existing drafts or published maps)
      const draftRes = await createDraftMut.run(user.id, selectedBranchId, {
        empty: true,
        title: '[MẪU DRAFT] Bản đồ nội viện Trụ sở Đà Nẵng',
        notes: 'Bản đồ mẫu khởi tạo (DRAFT/SAMPLE — chưa xác minh kiến trúc thực tế). Có đầy đủ hành lang, tiếp đón, khu chờ, phòng khám, phòng bác sĩ, thang máy, cầu thang, WC, lối thoát hiểm và mạng lưới định tuyến.',
      });
      if (!draftRes.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[draftRes.code] });
        return;
      }

      const ver = draftRes.value.version;
      const suffix = ver.id.slice(-4);
      const layout = buildDaNangSampleDraftLayout({
        branchId: selectedBranchId,
        mapVersionId: ver.id,
        floor1: fl1,
        floor2: fl2,
        idSuffix: suffix,
      });

      const savedRes = await saveDraftMut.run(user.id, ver.id, {
        objects: layout.objects,
        nodes: layout.nodes,
        edges: layout.edges,
        expectedUpdatedAt: ver.updated_at,
        markSaved: true,
      });
      if (!savedRes.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[savedRes.code] });
        return;
      }

      setSelectedBuildingId(targetBld.id);
      setSelectedFloorId(fl1.id);
      setSelectedVersionId(ver.id);
      setBase({ id: savedRes.value.version.id, updatedAt: savedRes.value.version.updated_at });
      setDraftObjects(savedRes.value.objects);
      setDraftNodes(savedRes.value.nodes);
      setDraftEdges(savedRes.value.edges);
      setDirty(false);
      setSaveIndicator('saved');
      setLastSavedAt(savedRes.value.version.updated_at);
      setValidationReport(validateIndoorMapBundle(savedRes.value));
      reloadOverview();
      reloadBundle();
      toast({
        tone: 'success',
        title: `Đã tạo bản đồ mẫu Đà Nẵng (DRAFT v${ver.version_number})`,
        description: `${layout.objects.length} đối tượng · ${layout.nodes.length} node · ${layout.edges.length} tuyến nối đã lưu.`,
      });
    } finally {
      setGeneratingSample(false);
    }
  };

  // Debounced Autosave (8 seconds after edits; NEVER auto-publishes!)
  useEffect(() => {
    if (!dirty || !isDraft || !user || !loadedBundle || saveDraftMut.busy) return;
    const timer = setTimeout(() => {
      void handleSaveDraft({ silent: true });
    }, 8000);
    return () => clearTimeout(timer);
  }, [dirty, isDraft, user, loadedBundle, saveDraftMut.busy, handleSaveDraft]);

  const handleDiscardEdits = () => {
    if (!loadedBundle) return;
    setDraftObjects(loadedBundle.objects);
    setDraftNodes(loadedBundle.nodes);
    setDraftEdges(loadedBundle.edges);
    setDirty(false);
    setSaveIndicator('saved');
    setUndoStack([]);
    setRedoStack([]);
    toast({ tone: 'info', title: 'Đã hủy các chỉnh sửa chưa lưu' });
  };

  const handleDuplicateRoom = () => {
    if (!selectedObject || !isEditable || !currentFloor) return;
    pushUndo();
    const existingCodes = new Set(draftObjects.map((o) => o.code.trim().toUpperCase()));
    let suffix = 1;
    let nextCode = selectedObject.code ? `${selectedObject.code}-COPY` : `P-${draftObjects.length + 1}`;
    while (existingCodes.has(nextCode.toUpperCase())) {
      suffix++;
      nextCode = `${selectedObject.code || 'P'}-${suffix}`;
    }
    const newId = makeTempId('obj');
    const newX = Math.min(currentFloor.width_meters - selectedObject.width, selectedObject.x + 1.5);
    const newY = Math.min(currentFloor.height_meters - selectedObject.height, selectedObject.y + 1.5);
    let entryNodeId: string | null = null;
    if (selectedObject.entry_node_id && loadedBundle) {
      entryNodeId = makeTempId('n');
      setDraftNodes((prev) => [
        ...prev,
        {
          id: entryNodeId!,
          map_version_id: loadedBundle.version.id,
          branch_id: selectedBranchId,
          building_id: currentFloor.building_id,
          floor_id: currentFloor.id,
          x: Math.round((newX + selectedObject.width / 2) * 10) / 10,
          y: Math.min(currentFloor.height_meters - 0.5, Math.round((newY + selectedObject.height + 1) * 10) / 10),
          node_type: 'room_door',
          label: `Cửa ${nextCode}`,
          room_id: newId,
          connector_group_id: null,
          is_public_start: false,
          is_active: true,
        },
      ]);
    }
    const copy: IndoorMapObject = {
      ...selectedObject,
      id: newId,
      code: nextCode,
      name: `${selectedObject.name} (Bản sao)`,
      x: Math.max(0, newX),
      y: Math.max(0, newY),
      doctor_ids: [],
      entry_node_id: entryNodeId,
      sort_order: draftObjects.length + 1,
    };
    setDraftObjects((prev) => [...prev, copy]);
    setSelectedObjectId(newId);
    toast({ tone: 'success', title: `Đã nhân bản phòng thành ${nextCode}` });
  };

  const handleCalibrationTap = (xPx: number, yPx: number) => {
    setCalibrationPoints((prev) => {
      if (prev.length >= 2) return [{ xPx, yPx }];
      return [...prev, { xPx, yPx }];
    });
  };

  const handleApplyCalibration = async () => {
    if (!user || !currentFloor || calibrationPoints.length !== 2) return;
    const realVal = Number(calibrationDistInput);
    const res = calibrateFromTwoPoints(calibrationPoints[0], calibrationPoints[1], realVal, measureUnit);
    if (!res.ok) {
      toast({ tone: 'error', title: 'Hiệu chuẩn không hợp lệ', description: 'Chọn 2 điểm khác nhau và nhập khoảng cách thực tế > 0.' });
      return;
    }
    const saveRes = await saveFloorMut.run(user.id, {
      id: currentFloor.id,
      branch_id: currentFloor.branch_id,
      building_id: currentFloor.building_id,
      code: currentFloor.code,
      floor_number: currentFloor.floor_number,
      name: currentFloor.name,
      width_meters: currentFloor.width_meters,
      height_meters: currentFloor.height_meters,
      calibration_unit: measureUnit,
      pixels_per_meter: res.pixelsPerMeter,
      grid_size_meters: gridSizeMeters,
    });
    if (saveRes.ok) {
      setCalibrationMode(false);
      setCalibrationPoints([]);
      reloadOverview();
      toast({
        tone: 'success',
        title: 'Đã lưu hiệu chuẩn tỷ lệ thực tế',
        description: `Tỷ lệ mới: ${res.pixelsPerMeter} px/m (${res.pixelDistance}px = ${res.realDistanceMeters}m).`,
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[saveRes.code] });
    }
  };

  const handleRunPreviewRoute = (opts?: { startNodeId?: string; destRoomId?: string; destNodeId?: string; label?: string }) => {
    if (!workingBundle) return;
    const startId =
      opts?.startNodeId ||
      workingBundle.nodes.find((n) => n.is_active && (n.node_type === 'entrance' || n.is_public_start))?.id;
    const destRoomId =
      opts?.destNodeId
        ? null
        : opts?.destRoomId ||
          workingBundle.objects.find((o) => o.is_active && (o.object_type === 'room' || o.object_type === 'doctor_office') && o.entry_node_id)?.id ||
          null;
    const destNodeId = opts?.destNodeId ?? null;

    if (!startId || (!destRoomId && !destNodeId)) {
      toast({ tone: 'info', title: 'Cần có điểm xuất phát và điểm đích hợp lệ để thử định tuyến.' });
      return;
    }
    const r = computeIndoorRoute(workingBundle, {
      startNodeId: startId,
      destinationRoomId: destRoomId,
      destinationNodeId: destNodeId,
      criteria: 'shortest',
    });
    if (r.ok) {
      setPreviewRoute(r.route);
      const startNode = workingBundle.nodes.find((n) => n.id === startId);
      if (startNode && startNode.floor_id !== effectiveFloorId) {
        setSelectedFloorId(startNode.floor_id);
      }
      toast({
        tone: 'success',
        title: `${opts?.label ? `${opts.label}: ` : 'Tuyến thử: '}${r.route.totalDistanceMeters}m`,
        description: `Đến ${r.route.destinationLabel} (${r.route.steps.length} bước${r.route.floorChanges > 0 ? `, đổi ${r.route.floorChanges} tầng` : ''}).`,
      });
    } else {
      setPreviewRoute(null);
      toast({ tone: 'error', title: 'Không tìm được đường đi trên bản đồ', description: r.detail });
    }
  };

  const handleRunPresetRoute = (preset: 'ent_rec' | 'rec_room' | 'f1_f2' | 'elev_room' | 'qr_room') => {
    if (!workingBundle) return;
    const activeNodes = workingBundle.nodes.filter((n) => n.is_active);
    const activeObjs = workingBundle.objects.filter((o) => o.is_active && o.entry_node_id);
    const entrance = activeNodes.find((n) => n.node_type === 'entrance') ?? activeNodes.find((n) => n.is_public_start);
    const reception = activeObjs.find((o) => o.object_type === 'reception');
    const rooms = activeObjs.filter((o) => o.object_type === 'room' || o.object_type === 'doctor_office');
    const f1Room = rooms.find((r) => r.floor_id === (entrance?.floor_id ?? effectiveFloorId)) ?? rooms[0];
    const f2Room = rooms.find((r) => entrance && r.floor_id !== entrance.floor_id) ?? rooms[rooms.length - 1];
    const elevator = activeNodes.find((n) => n.node_type === 'elevator');
    const qrNode =
      activeNodes.find((n) => n.node_type === 'qr_point') ??
      activeNodes.find((n) => workingBundle.qrLocations.some((q) => q.is_active && q.node_id === n.id)) ??
      entrance;

    if (preset === 'ent_rec') {
      if (!entrance || !reception) {
        toast({ tone: 'info', title: 'Cần có Cổng vào và Quầy tiếp đón trên bản đồ.' });
        return;
      }
      handleRunPreviewRoute({ startNodeId: entrance.id, destRoomId: reception.id, label: 'Cổng vào → Tiếp đón' });
    } else if (preset === 'rec_room') {
      if (!reception?.entry_node_id || !f1Room) {
        toast({ tone: 'info', title: 'Cần có Quầy tiếp đón và ít nhất 1 Phòng khám.' });
        return;
      }
      handleRunPreviewRoute({ startNodeId: reception.entry_node_id, destRoomId: f1Room.id, label: 'Tiếp đón → Phòng khám' });
    } else if (preset === 'f1_f2') {
      if (!entrance || !f2Room || f2Room.floor_id === entrance.floor_id) {
        toast({ tone: 'info', title: 'Cần có ít nhất 2 tầng liên kết thang máy/cầu thang để thử định tuyến liên tầng.' });
        return;
      }
      handleRunPreviewRoute({ startNodeId: entrance.id, destRoomId: f2Room.id, label: 'Tầng 1 → Tầng 2' });
    } else if (preset === 'elev_room') {
      if (!elevator || !f1Room) {
        toast({ tone: 'info', title: 'Cần có Thang máy và Phòng khám trên bản đồ.' });
        return;
      }
      const sameFloorRoom = rooms.find((r) => r.floor_id === elevator.floor_id) ?? f1Room;
      handleRunPreviewRoute({ startNodeId: elevator.id, destRoomId: sameFloorRoom.id, label: 'Thang máy → Phòng khám' });
    } else if (preset === 'qr_room') {
      const target = f2Room ?? f1Room;
      if (!qrNode || !target) {
        toast({ tone: 'info', title: 'Cần có điểm QR định vị và Phòng đích.' });
        return;
      }
      handleRunPreviewRoute({ startNodeId: qrNode.id, destRoomId: target.id, label: 'Vị trí QR → Phòng cần tìm' });
    }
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

  const handleRequestPublish = () => {
    if (!workingBundle || !isDraft) return;
    const report = validateIndoorMapBundle(workingBundle);
    setValidationReport(report);
    if (!report.isValid) {
      toast({
        tone: 'error',
        title: 'Bị chặn xuất bản do sơ đồ có lỗi',
        description: `Cần sửa ${report.errorCount} lỗi trước khi xuất bản.`,
      });
      return;
    }
    setConfirmPublishOpen(true);
  };

  const handlePublish = async () => {
    if (!user || !loadedBundle || !isDraft) return;
    setConfirmPublishOpen(false);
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
    if (!isEditable || !loadedBundle || !currentFloor || tool === 'select' || tool === 'connect_edge') return;
    const verId = loadedBundle.version.id;

    if (tool === 'add_node') {
      pushUndo();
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
      add_doctor_office: { type: 'doctor_office', w: 6, h: 5, code: `BS.${currentFloor.floor_number}0${draftObjects.length % 9 + 1}`, name: 'Phòng bác sĩ', walkable: false, restricted: false },
      add_lab: { type: 'lab', w: 7, h: 5, code: 'XN', name: 'Phòng xét nghiệm', walkable: false, restricted: false },
      add_ultrasound: { type: 'ultrasound', w: 6, h: 5, code: 'SA', name: 'Phòng siêu âm', walkable: false, restricted: false },
      add_xray: { type: 'xray', w: 7, h: 5.5, code: 'XQ', name: 'Phòng chụp X-quang', walkable: false, restricted: false },
      add_reception: { type: 'reception', w: 6, h: 4, code: 'TN', name: 'Khu tiếp đón', walkable: false, restricted: false },
      add_payment: { type: 'payment', w: 5.5, h: 4, code: 'TT', name: 'Quầy thanh toán', walkable: false, restricted: false },
      add_waiting: { type: 'waiting_area', w: 7, h: 4, code: 'KC', name: 'Khu chờ', walkable: true, restricted: false },
      add_restroom: { type: 'restroom', w: 4, h: 3.5, code: 'WC', name: 'Nhà vệ sinh', walkable: false, restricted: false },
      add_stairs: { type: 'stairs', w: 3.5, h: 3.5, code: 'CT-NEW', name: 'Cầu thang', walkable: true, restricted: false },
      add_elevator: { type: 'elevator', w: 3.5, h: 3.5, code: 'TM-NEW', name: 'Thang máy', walkable: true, restricted: false },
      add_corridor: { type: 'corridor', w: 10, h: 3.5, code: '', name: 'Hành lang', walkable: true, restricted: false },
      add_door: { type: 'door', w: 2, h: 1, code: 'CUA', name: 'Cửa ra vào', walkable: true, restricted: false },
      add_entrance: { type: 'entrance', w: 5, h: 3, code: 'CONG', name: 'Lối vào chính', walkable: true, restricted: false },
      add_exit: { type: 'exit', w: 4, h: 2.5, code: 'RA', name: 'Lối ra', walkable: true, restricted: false },
      add_emergency_exit: { type: 'emergency_exit', w: 3.5, h: 2.5, code: 'TH', name: 'Lối thoát hiểm', walkable: true, restricted: false },
      add_restricted: { type: 'restricted_area', w: 5, h: 4, code: 'CAM', name: 'Khu vực hạn chế', walkable: false, restricted: true },
      add_pharmacy: { type: 'pharmacy', w: 6, h: 5, code: 'NT', name: 'Nhà thuốc', walkable: false, restricted: false },
      add_parking: { type: 'parking', w: 10, h: 6, code: 'XE', name: 'Bãi đỗ xe', walkable: true, restricted: false },
      add_outdoor_walkway: { type: 'outdoor_walkway', w: 12, h: 3.5, code: 'LDB', name: 'Lối đi bộ ngoài trời', walkable: true, restricted: false },
      add_utility: { type: 'utility', w: 4.5, h: 3.5, code: 'TI', name: 'Điểm tiện ích', walkable: false, restricted: false },
      add_wall: { type: 'wall', w: 8, h: 0.6, code: '', name: 'Tường ngăn', walkable: false, restricted: false },
      add_wheelchair_path: { type: 'wheelchair_path', w: 8, h: 2, code: 'XL', name: 'Lối đi xe lăn', walkable: true, restricted: false },
      add_qr_point: { type: 'qr_point', w: 2, h: 2, code: 'QR', name: 'Điểm QR', walkable: true, restricted: false },
      add_waypoint: { type: 'waypoint', w: 2, h: 2, code: 'DV', name: 'Điểm định vị', walkable: true, restricted: false },
      add_junction: { type: 'junction', w: 2.5, h: 2.5, code: 'GL', name: 'Điểm giao nhau', walkable: true, restricted: false },
    };
    const cfg = typeMap[tool];
    if (!cfg) return;
    const usedCodes = new Set(draftObjects.filter((o) => o.floor_id === currentFloor.id).map((o) => o.code.trim().toUpperCase()));
    const originalCode = cfg.code;
    let codeSuffix = 2;
    while (cfg.code && usedCodes.has(cfg.code.toUpperCase())) cfg.code = originalCode + '-' + codeSuffix++;
    if (cfg.w > currentFloor.width_meters || cfg.h > currentFloor.height_meters) {
      toast({ tone: 'error', title: 'Đối tượng lớn hơn mặt bằng', description: 'Mở rộng kích thước tầng trước khi thêm.' });
      return;
    }

    let placedX = Math.max(0, Math.min(currentFloor.width_meters - cfg.w, mx - cfg.w / 2));
    let placedY = Math.max(0, Math.min(currentFloor.height_meters - cfg.h, my - cfg.h / 2));
    if (snapObjectsEnabled) {
      const snapped = snapToNearbyObjects(
        placedX,
        placedY,
        cfg.w,
        cfg.h,
        draftObjects.filter((o) => o.floor_id === currentFloor.id),
        null,
      );
      placedX = Math.max(0, Math.min(currentFloor.width_meters - cfg.w, snapped.x));
      placedY = Math.max(0, Math.min(currentFloor.height_meters - cfg.h, snapped.y));
    }
    const clampedX = Math.round(placedX * 2) / 2;
    const clampedY = Math.round(placedY * 2) / 2;

    // Prevent unintended overlap with existing rooms or corridors on the same floor
    const floorObjs = draftObjects.filter((o) => o.floor_id === currentFloor.id);
    const overlaps = findOverlappingObjects(
      { object_type: cfg.type, x: clampedX, y: clampedY, width: cfg.w, height: cfg.h },
      floorObjs,
      null,
    );
    if (overlaps.length > 0) {
      toast({
        tone: 'error',
        title: 'Không thể đặt đối tượng chồng lấn',
        description: `Vị trí này đang trùng với "${overlaps[0].otherName}". Hãy chọn vị trí trống khác.`,
      });
      return;
    }

    pushUndo();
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
    if (tool === 'connect_edge' && isEditable && loadedBundle) {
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

  const selectedObject = draftObjects.find((o) => o.id === selectedObjectId) ?? null;
  const selectedNode = draftNodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = draftEdges.find((e) => e.id === selectedEdgeId) ?? null;

  // Controlled string drafts for object, node, and edge numeric parameters
  // Allows Admin to clear old values completely (e.g. 10m -> "" -> 20m) without value snap-back!
  const [objParamKey, setObjParamKey] = useState('');
  const [objWidthText, setObjWidthText] = useState('');
  const [objHeightText, setObjHeightText] = useState('');
  const [objXText, setObjXText] = useState('');
  const [objYText, setObjYText] = useState('');
  const [objRotText, setObjRotText] = useState('0');
  const [objElevText, setObjElevText] = useState('');
  const [objParamError, setObjParamError] = useState<string | null>(null);

  const [nodeParamKey, setNodeParamKey] = useState('');
  const [nodeXText, setNodeXText] = useState('');
  const [nodeYText, setNodeYText] = useState('');
  const [nodeParamError, setNodeParamError] = useState<string | null>(null);

  const [edgeParamKey, setEdgeParamKey] = useState('');
  const [edgeDistText, setEdgeDistText] = useState('');
  const [edgeParamError, setEdgeParamError] = useState<string | null>(null);

  useEffect(() => {
    const key = selectedObject ? `${selectedObject.id}:${measureUnit}:${selectedObject.width}:${selectedObject.height}:${selectedObject.x}:${selectedObject.y}:${selectedObject.rotation_deg ?? 0}:${selectedObject.elevation_meters ?? ''}` : '';
    if (key === objParamKey) return;
    const t = setTimeout(() => {
      setObjParamKey(key);
      if (selectedObject) {
        setObjWidthText(String(metersToUnit(selectedObject.width, measureUnit)));
        setObjHeightText(String(metersToUnit(selectedObject.height, measureUnit)));
        setObjXText(String(metersToUnit(selectedObject.x, measureUnit)));
        setObjYText(String(metersToUnit(selectedObject.y, measureUnit)));
        setObjRotText(String(selectedObject.rotation_deg ?? 0));
        setObjElevText(selectedObject.elevation_meters != null ? String(selectedObject.elevation_meters) : '');
        setObjParamError(null);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [selectedObject, measureUnit, objParamKey]);

  useEffect(() => {
    const key = selectedNode ? `${selectedNode.id}:${measureUnit}:${selectedNode.x}:${selectedNode.y}` : '';
    if (key === nodeParamKey) return;
    const t = setTimeout(() => {
      setNodeParamKey(key);
      if (selectedNode) {
        setNodeXText(String(metersToUnit(selectedNode.x, measureUnit)));
        setNodeYText(String(metersToUnit(selectedNode.y, measureUnit)));
        setNodeParamError(null);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [selectedNode, measureUnit, nodeParamKey]);

  useEffect(() => {
    const key = selectedEdge ? `${selectedEdge.id}:${selectedEdge.distance_meters}` : '';
    if (key === edgeParamKey) return;
    const t = setTimeout(() => {
      setEdgeParamKey(key);
      if (selectedEdge) {
        setEdgeDistText(String(selectedEdge.distance_meters));
        setEdgeParamError(null);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [selectedEdge, edgeParamKey]);

  const defaultDimsForType = (t: IndoorObjectType): { w: number; h: number } => {
    const defaults: Partial<Record<IndoorObjectType, { w: number; h: number }>> = {
      room: { w: 6, h: 5 },
      entrance: { w: 5, h: 3 },
      exit: { w: 4, h: 2.5 },
      door: { w: 2, h: 1 },
      reception: { w: 6, h: 4 },
      pharmacy: { w: 6, h: 5 },
      lab: { w: 7, h: 5 },
      waiting_area: { w: 7, h: 4 },
      wall: { w: 8, h: 0.6 },
      corridor: { w: 10, h: 3.5 },
      elevator: { w: 3.5, h: 3.5 },
      stairs: { w: 3.5, h: 3.5 },
      restroom: { w: 4, h: 3.5 },
      restricted_area: { w: 5, h: 4 },
      wheelchair_path: { w: 8, h: 2 },
    };
    return defaults[t] ?? { w: 4, h: 3 };
  };

  const applyObjectGeometry = (candidate: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation_deg?: number;
    elevation_meters?: number | null;
  }) => {
    if (!selectedObject || !currentFloor || !isEditable) return false;
    if (selectedObject.is_locked) {
      toast({ tone: 'info', title: 'Đối tượng đang khóa vị trí', description: 'Mở khóa trước khi thay đổi tọa độ hoặc kích thước.' });
      return false;
    }
    const check = validateObjectWithinFloorBounds(candidate, currentFloor);
    if (!check.valid) {
      const msg = check.violations.map((v) => v.message).join(' ');
      setObjParamError(msg);
      toast({ tone: 'error', title: 'Thông số vượt phạm vi bản đồ', description: msg });
      return false;
    }
    const overlaps = findOverlappingObjects(
      {
        object_type: selectedObject.object_type,
        x: candidate.x,
        y: candidate.y,
        width: candidate.width,
        height: candidate.height,
        rotation_deg: candidate.rotation_deg ?? selectedObject.rotation_deg,
      },
      draftObjects.filter((o) => o.floor_id === currentFloor.id),
      selectedObject.id,
    );
    if (overlaps.length > 0) {
      const msg = `Chồng lấn với "${overlaps[0].otherName}" (${overlaps[0].overlapWidth}m × ${overlaps[0].overlapHeight}m). Hãy điều chỉnh vị trí hoặc kích thước.`;
      setObjParamError(msg);
      toast({ tone: 'error', title: 'Phát hiện chồng lấn đối tượng', description: msg });
      return false;
    }
    setObjParamError(null);
    updateSelectedObject(candidate);
    return true;
  };

  const handleMoveObject = (obj: IndoorMapObject, nextX: number, nextY: number) => {
    const objectFloor = workingBundle?.floors.find((f) => f.id === obj.floor_id);
    if (!isEditable || !objectFloor || obj.is_locked) return;
    const candidate = { x: nextX, y: nextY, width: obj.width, height: obj.height, rotation_deg: obj.rotation_deg };
    const bounds = validateObjectWithinFloorBounds(candidate, objectFloor);
    if (!bounds.valid) {
      toast({ tone: 'error', title: 'Không thể kéo ra ngoài bản đồ', description: bounds.violations[0]?.message });
      return;
    }
    const overlaps = findOverlappingObjects(
      { ...candidate, object_type: obj.object_type },
      draftObjects.filter((o) => o.floor_id === objectFloor.id),
      obj.id,
    );
    if (overlaps.length > 0) {
      toast({
        tone: 'error',
        title: 'Không thể kéo chồng lên đối tượng khác',
        description: `Đang trùng với "${overlaps[0].otherName}".`,
      });
      return;
    }
    pushUndo();
    if (workingBundle) {
      const updated = updateIndoorObjectGeometry(workingBundle, obj.id, { x: nextX, y: nextY });
      setDraftObjects(updated.objects); setDraftNodes(updated.nodes); setDraftEdges(updated.edges);
    }
    setSelectedObjectId(obj.id);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  };

  const handleMoveNode = (node: IndoorNavNode, nextX: number, nextY: number) => {
    if (!isEditable || !currentFloor) return;
    const check = validateNodeWithinFloorBounds({ x: nextX, y: nextY }, currentFloor);
    if (!check.valid) {
      toast({ tone: 'error', title: 'Điểm định tuyến vượt phạm vi bản đồ', description: check.message });
      return;
    }
    pushUndo();
    const updatedNodes = draftNodes.map((n) => (n.id === node.id ? { ...n, x: nextX, y: nextY } : n));
    const nodeMap = new Map(updatedNodes.map((n) => [n.id, n]));
    setDraftNodes(updatedNodes);
    setDraftEdges((prev) =>
      prev.map((e) => {
        if (e.from_node_id !== node.id && e.to_node_id !== node.id) return e;
        const a = nodeMap.get(e.from_node_id);
        const b = nodeMap.get(e.to_node_id);
        if (!a || !b || a.floor_id !== b.floor_id) return e;
        const distMeters = Math.max(0.5, Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 10) / 10);
        return { ...e, distance_meters: distMeters };
      }),
    );
    setSelectedNodeId(node.id);
    setSelectedObjectId(null);
    setSelectedEdgeId(null);
  };

  const handleApplyObjectParams = () => {
    if (!selectedObject || !currentFloor || !isEditable) return;
    const rawW = Number(objWidthText.replace(',', '.'));
    const rawH = Number(objHeightText.replace(',', '.'));
    const rawX = Number(objXText.replace(',', '.'));
    const rawY = Number(objYText.replace(',', '.'));
    const rawRot = objRotText.trim() === '' ? 0 : Number(objRotText.replace(',', '.'));
    const rawElev = objElevText.trim() === '' ? null : Number(objElevText.replace(',', '.'));

    if (!Number.isFinite(rawW) || rawW <= 0) {
      setObjParamError(`Chiều dài phải là số dương (${measureUnit}).`);
      return;
    }
    if (!Number.isFinite(rawH) || rawH <= 0) {
      setObjParamError(`Chiều rộng phải là số dương (${measureUnit}).`);
      return;
    }
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      setObjParamError('Tọa độ X, Y không hợp lệ.');
      return;
    }
    if (!Number.isFinite(rawRot)) {
      setObjParamError('Góc xoay không hợp lệ.');
      return;
    }
    if (rawElev !== null && (!Number.isFinite(rawElev) || rawElev <= 0)) {
      setObjParamError('Chiều cao trần phải lớn hơn 0 hoặc để trống.');
      return;
    }

    const ok = applyObjectGeometry({
      width: unitToMeters(rawW, measureUnit),
      height: unitToMeters(rawH, measureUnit),
      x: unitToMeters(rawX, measureUnit),
      y: unitToMeters(rawY, measureUnit),
      rotation_deg: ((Math.round(rawRot * 10) / 10) % 360 + 360) % 360,
      elevation_meters: rawElev,
    });
    if (ok) {
      toast({ tone: 'success', title: 'Đã cập nhật thông số đối tượng' });
    }
  };

  const handleResetObjectParams = () => {
    if (!selectedObject || !currentFloor || !isEditable) return;
    const def = defaultDimsForType(selectedObject.object_type);
    const w = Math.min(def.w, currentFloor.width_meters);
    const h = Math.min(def.h, currentFloor.height_meters);
    const x = Math.min(selectedObject.x, Math.max(0, currentFloor.width_meters - w));
    const y = Math.min(selectedObject.y, Math.max(0, currentFloor.height_meters - h));
    applyObjectGeometry({ width: w, height: h, x, y, rotation_deg: 0, elevation_meters: null });
    toast({ tone: 'info', title: 'Đã đặt lại kích thước mặc định' });
  };

  const handleApplyNodeCoords = () => {
    if (!selectedNode || !currentFloor || !isEditable) return;
    const rawX = Number(nodeXText.replace(',', '.'));
    const rawY = Number(nodeYText.replace(',', '.'));
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      setNodeParamError('Tọa độ X, Y không hợp lệ.');
      return;
    }
    const nx = unitToMeters(rawX, measureUnit);
    const ny = unitToMeters(rawY, measureUnit);
    const check = validateNodeWithinFloorBounds({ x: nx, y: ny }, currentFloor);
    if (!check.valid) {
      setNodeParamError(check.message ?? 'Tọa độ vượt phạm vi bản đồ.');
      toast({ tone: 'error', title: 'Điểm định tuyến vượt phạm vi bản đồ', description: check.message });
      return;
    }
    setNodeParamError(null);
    pushUndo();
    const updatedNodes = draftNodes.map((n) => (n.id === selectedNode.id ? { ...n, x: nx, y: ny } : n));
    const nodeById = new Map(updatedNodes.map((n) => [n.id, n]));
    setDraftNodes(updatedNodes);
    // Recompute same-floor connected edge distances automatically when node moves
    setDraftEdges((prev) =>
      prev.map((e) => {
        if (e.from_node_id !== selectedNode.id && e.to_node_id !== selectedNode.id) return e;
        const a = nodeById.get(e.from_node_id);
        const b = nodeById.get(e.to_node_id);
        if (!a || !b || a.floor_id !== b.floor_id) return e;
        const dist = Math.max(0.5, Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 10) / 10);
        return { ...e, distance_meters: dist };
      }),
    );
    toast({ tone: 'success', title: 'Đã cập nhật tọa độ điểm & khoảng cách đoạn đường nối' });
  };

  const handleApplyEdgeDistance = () => {
    if (!selectedEdge || !isEditable) return;
    const n = Number(edgeDistText.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) {
      setEdgeParamError('Khoảng cách đoạn đường phải là số dương (m).');
      return;
    }
    setEdgeParamError(null);
    pushUndo();
    setDraftEdges((prev) => prev.map((e) => (e.id === selectedEdge.id ? { ...e, distance_meters: Math.round(n * 100) / 100 } : e)));
    toast({ tone: 'success', title: `Đã cập nhật khoảng cách: ${Math.round(n * 100) / 100} m` });
  };

  const openResizePanel = () => {
    if (!currentFloor) return;
    setResizeWidthText(String(currentFloor.width_meters));
    setResizeHeightText(String(currentFloor.height_meters));
    setResizeCeilingText(String(currentFloor.ceiling_height_meters ?? 3.5));
    setResizePpmText(String(currentFloor.pixels_per_meter ?? 20));
    setResizeGridText(String(currentFloor.grid_size_meters ?? gridSizeMeters));
    setResizePanelOpen((v) => !v);
  };

  const floorResizePreview = useMemo(() => {
    if (!resizePanelOpen || !currentFloor) return null;
    const nw = Number(resizeWidthText.replace(',', '.'));
    const nh = Number(resizeHeightText.replace(',', '.'));
    return previewFloorResize(
      nw,
      nh,
      draftObjects.filter((o) => o.floor_id === currentFloor.id),
      draftNodes.filter((n) => n.floor_id === currentFloor.id),
    );
  }, [resizePanelOpen, currentFloor, resizeWidthText, resizeHeightText, draftObjects, draftNodes]);

  const handleApplyFloorResize = async () => {
    if (!user || !currentFloor) return;
    const nw = Number(resizeWidthText.replace(',', '.'));
    const nh = Number(resizeHeightText.replace(',', '.'));
    const nceil = Number(resizeCeilingText.replace(',', '.')) || 3.5;
    const nppm = Number(resizePpmText.replace(',', '.'));
    const ngrid = Number(resizeGridText.replace(',', '.'));
    if (!Number.isFinite(nw) || nw <= 0 || !Number.isFinite(nh) || nh <= 0 || !Number.isFinite(nceil) || nceil <= 0) {
      toast({ tone: 'error', title: 'Kích thước tầng không hợp lệ', description: 'Chiều dài, chiều rộng và chiều cao tầng phải lớn hơn 0.' });
      return;
    }
    if (!Number.isFinite(nppm) || nppm <= 0 || !Number.isFinite(ngrid) || ngrid <= 0) {
      toast({ tone: 'error', title: 'Tỷ lệ hoặc kích thước lưới không hợp lệ', description: 'Tỷ lệ (px/m) và kích thước lưới phải lớn hơn 0.' });
      return;
    }
    const res = await saveFloorMut.run(user.id, {
      id: currentFloor.id,
      branch_id: selectedBranchId,
      building_id: currentFloor.building_id,
      code: currentFloor.code,
      floor_number: currentFloor.floor_number,
      name: currentFloor.name,
      description: currentFloor.description,
      width_meters: Math.round(nw * 100) / 100,
      height_meters: Math.round(nh * 100) / 100,
      ceiling_height_meters: Math.round(nceil * 100) / 100,
      pixels_per_meter: Math.round(nppm * 100) / 100,
      grid_size_meters: Math.round(ngrid * 100) / 100,
      calibration_unit: measureUnit,
      sort_order: currentFloor.sort_order,
      status: resolveFloorStatus(currentFloor),
    });
    if (res.ok) {
      setGridSizeMeters(res.value.grid_size_meters ?? ngrid);
      setResizePanelOpen(false);
      reloadOverview();
      reloadBundle();
      toast({
        tone: 'success',
        title: `Đã cập nhật kích thước ${res.value.name}`,
        description: `${res.value.width_meters}m × ${res.value.height_meters}m · Cao ${res.value.ceiling_height_meters ?? nceil}m (${res.value.pixels_per_meter} px/m).`,
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const openEditFloorModal = (fl: IndoorFloor) => {
    setEditFloorTarget(fl);
    setEditFloorCode(fl.code ?? '');
    setEditFloorNum(String(fl.floor_number));
    setEditFloorName(fl.name);
    setEditFloorDesc(fl.description ?? '');
    setEditFloorW(String(fl.width_meters));
    setEditFloorH(String(fl.height_meters));
    setEditFloorSort(String(fl.sort_order));
    setEditFloorPpm(String(fl.pixels_per_meter ?? 20));
    setEditFloorGrid(String(fl.grid_size_meters ?? 1));
  };

  const handleSaveEditedFloor = async () => {
    if (!user || !editFloorTarget) return;
    const parsedNum = Number(editFloorNum);
    const parsedW = Number(editFloorW.replace(',', '.'));
    const parsedH = Number(editFloorH.replace(',', '.'));
    const parsedSort = Number(editFloorSort);
    const parsedPpm = Number(editFloorPpm.replace(',', '.'));
    const parsedGrid = Number(editFloorGrid.replace(',', '.'));
    if (!editFloorName.trim() || !editFloorCode.trim() || !Number.isFinite(parsedNum) || !Number.isFinite(parsedW) || parsedW <= 0 || !Number.isFinite(parsedH) || parsedH <= 0) {
      toast({ tone: 'error', title: 'Thông tin tầng không hợp lệ', description: 'Kiểm tra mã tầng, tên tầng, số thứ tự và kích thước (> 0).' });
      return;
    }
    const res = await saveFloorMut.run(user.id, {
      id: editFloorTarget.id,
      branch_id: editFloorTarget.branch_id,
      building_id: editFloorTarget.building_id,
      code: editFloorCode.trim().toUpperCase(),
      floor_number: parsedNum,
      name: editFloorName.trim(),
      description: editFloorDesc.trim(),
      width_meters: Math.round(parsedW * 100) / 100,
      height_meters: Math.round(parsedH * 100) / 100,
      sort_order: Number.isFinite(parsedSort) ? parsedSort : parsedNum,
      pixels_per_meter: Number.isFinite(parsedPpm) && parsedPpm > 0 ? parsedPpm : (editFloorTarget.pixels_per_meter ?? 20),
      grid_size_meters: Number.isFinite(parsedGrid) && parsedGrid > 0 ? parsedGrid : (editFloorTarget.grid_size_meters ?? 1),
      status: resolveFloorStatus(editFloorTarget),
    });
    if (res.ok) {
      setEditFloorTarget(null);
      reloadOverview();
      reloadBundle();
      toast({ tone: 'success', title: `Đã cập nhật ${res.value.name} (${res.value.code ?? ''})` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const updateSelectedObject = (patch: Partial<IndoorMapObject>) => {
    if (!selectedObjectId || !isEditable) return;
    pushUndo();
    if (workingBundle) {
      const updated = updateIndoorObjectGeometry(workingBundle, selectedObjectId, patch);
      setDraftObjects(updated.objects); setDraftNodes(updated.nodes); setDraftEdges(updated.edges);
    }
    // The door keeps its automatic name in step with the room; a name typed by hand is left alone.
    if (selectedObject && (patch.code !== undefined || patch.name !== undefined)) {
      const before = doorLabel(selectedObject);
      const after = doorLabel({ ...selectedObject, ...patch });
      setDraftNodes((prev) => prev.map((n) => (n.room_id === selectedObjectId && n.label === before ? { ...n, label: after } : n)));
    }
  };

  const deleteSelectedObject = () => {
    if (!selectedObjectId || !isEditable || !workingBundle) return;
    const victim = draftObjects.find((o) => o.id === selectedObjectId);
    if (victim?.is_locked) {
      toast({ tone: 'info', title: 'Đối tượng đang khóa vị trí', description: 'Mở khóa trước khi xóa.' });
      return;
    }
    pushUndo();
    if (victim) setDeletedObjects((prev) => [victim, ...prev.slice(0, 14)]);
    const updated = removeIndoorObject(workingBundle, selectedObjectId);
    const keptNodeIds = new Set(updated.nodes.map((n) => n.id));
    const keptEdgeIds = new Set(updated.edges.map((e) => e.id));
    deletedObjectGraphs.current.set(selectedObjectId, {
      nodes: draftNodes.filter((n) => !keptNodeIds.has(n.id)),
      edges: draftEdges.filter((e) => !keptEdgeIds.has(e.id)),
    });
    setDraftObjects(updated.objects); setDraftNodes(updated.nodes); setDraftEdges(updated.edges);
    setSelectedObjectId(null);
    setSelectedObjectIds((prev) => prev.filter((id) => id !== selectedObjectId));
  };

  const handleRestoreDeletedObject = (obj: IndoorMapObject) => {
    if (!isEditable) return;
    pushUndo();
    setDraftObjects((prev) => [...prev, obj]);
    const graph = deletedObjectGraphs.current.get(obj.id);
    if (graph) {
      const nodeIds = new Set(draftNodes.map((n) => n.id));
      const restoredNodes = [...draftNodes, ...graph.nodes.filter((n) => !nodeIds.has(n.id))];
      const allNodeIds = new Set(restoredNodes.map((n) => n.id));
      const edgeIds = new Set(draftEdges.map((e) => e.id));
      setDraftNodes(restoredNodes);
      setDraftEdges([...draftEdges, ...graph.edges.filter((e) => !edgeIds.has(e.id) && allNodeIds.has(e.from_node_id) && allNodeIds.has(e.to_node_id))]);
    }
    setDeletedObjects((prev) => prev.filter((o) => o.id !== obj.id));
    setSelectedObjectId(obj.id);
    toast({ tone: 'success', title: `Đã khôi phục ${obj.name || obj.code}` });
  };

  const handleCopySelected = () => {
    if (!selectedObject) return;
    setClipboardObject({ ...selectedObject });
    toast({ tone: 'info', title: `Đã sao chép ${selectedObject.name || selectedObject.code}` });
  };

  const handlePasteClipboard = () => {
    if (!clipboardObject || !isEditable || !currentFloor || !loadedBundle) return;
    pushUndo();
    const newId = makeTempId('obj');
    const existingCodes = new Set(draftObjects.map((o) => o.code.trim().toUpperCase()));
    let nextCode = clipboardObject.code ? `${clipboardObject.code}-P` : '';
    let idx = 2;
    while (nextCode && existingCodes.has(nextCode.toUpperCase())) {
      nextCode = `${clipboardObject.code}-P${idx++}`;
    }
    const nx = Math.max(0, Math.min(currentFloor.width_meters - clipboardObject.width, clipboardObject.x + 1));
    const ny = Math.max(0, Math.min(currentFloor.height_meters - clipboardObject.height, clipboardObject.y + 1));
    const pasted: IndoorMapObject = {
      ...clipboardObject,
      id: newId,
      building_id: currentFloor.building_id,
      floor_id: currentFloor.id,
      x: Math.round(nx * 10) / 10,
      y: Math.round(ny * 10) / 10,
      code: nextCode,
      name: `${clipboardObject.name} (Dán)`,
      is_locked: false,
      doctor_ids: [],
      entry_node_id: null,
      sort_order: draftObjects.length + 1,
    };
    setDraftObjects((prev) => [...prev, pasted]);
    setSelectedObjectId(newId);
    toast({ tone: 'success', title: `Đã dán ${pasted.name}` });
  };

  const handleAlignSelected = (mode: 'left' | 'top' | 'center_x' | 'center_y') => {
    if (!isEditable || selectedObjectIds.length < 2 || !currentFloor) return;
    const targets = draftObjects.filter((o) => selectedObjectIds.includes(o.id) && !o.is_locked);
    if (targets.length < 2) {
      toast({ tone: 'info', title: 'Cần chọn ít nhất 2 đối tượng chưa khóa để căn chỉnh.' });
      return;
    }
    pushUndo();
    const minX = Math.min(...targets.map((o) => o.x));
    const minY = Math.min(...targets.map((o) => o.y));
    const avgCx = targets.reduce((s, o) => s + o.x + o.width / 2, 0) / targets.length;
    const avgCy = targets.reduce((s, o) => s + o.y + o.height / 2, 0) / targets.length;
    const idSet = new Set(targets.map((o) => o.id));
    setDraftObjects((prev) =>
      prev.map((o) => {
        if (!idSet.has(o.id)) return o;
        if (mode === 'left') return { ...o, x: Math.round(minX * 10) / 10 };
        if (mode === 'top') return { ...o, y: Math.round(minY * 10) / 10 };
        if (mode === 'center_x') {
          const x = Math.max(0, Math.min(currentFloor.width_meters - o.width, avgCx - o.width / 2));
          return { ...o, x: Math.round(x * 10) / 10 };
        }
        const y = Math.max(0, Math.min(currentFloor.height_meters - o.height, avgCy - o.height / 2));
        return { ...o, y: Math.round(y * 10) / 10 };
      }),
    );
    toast({ tone: 'success', title: `Đã căn chỉnh ${targets.length} đối tượng` });
  };

  const handleBatchToggle = (field: 'is_locked' | 'is_visible', value: boolean) => {
    if (!isEditable || selectedObjectIds.length === 0) return;
    pushUndo();
    const idSet = new Set(selectedObjectIds);
    setDraftObjects((prev) => prev.map((o) => (idSet.has(o.id) ? { ...o, [field]: value } : o)));
    toast({ tone: 'success', title: `Đã cập nhật hàng loạt ${selectedObjectIds.length} đối tượng` });
  };

  const updateSelectedNode = (patch: Partial<IndoorNavNode>) => {
    if (!selectedNodeId || !isEditable) return;
    pushUndo();
    setDraftNodes((prev) => prev.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n)));
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId || !isEditable) return;
    pushUndo();
    setDraftNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
    setDraftObjects((prev) => prev.map((o) => (o.entry_node_id === selectedNodeId ? { ...o, entry_node_id: null } : o)));
    setDraftEdges((prev) => prev.filter((e) => e.from_node_id !== selectedNodeId && e.to_node_id !== selectedNodeId));
    setSelectedNodeId(null);
  };

  const handleLinkVerticalNode = () => {
    if (!selectedNode || !verticalTargetNodeId || !loadedBundle || !isEditable) return;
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
    if (!user) return;
    if (!floorTargetBuildingId) {
      toast({
        tone: 'error',
        title: 'Chưa chọn tòa nhà',
        description: 'Vui lòng chọn tòa nhà thuộc chi nhánh này trước khi thêm tầng.',
      });
      return;
    }
    const parsedNum = Number(newFloorNum);
    if (!Number.isFinite(parsedNum)) {
      toast({ tone: 'error', title: 'Số thứ tự tầng không hợp lệ', description: 'Nhập số nguyên (VD: -1 cho B1, 0 cho Tầng trệt, 1, 2…).' });
      return;
    }
    const res = await saveFloorMut.run(user.id, {
      branch_id: selectedBranchId,
      building_id: floorTargetBuildingId,
      code: newFloorCode.trim().toUpperCase() || undefined,
      floor_number: parsedNum,
      name: newFloorName.trim() || (parsedNum < 0 ? `Tầng hầm B${Math.abs(parsedNum)}` : parsedNum === 0 ? 'Tầng trệt' : `Tầng ${parsedNum}`),
      description: newFloorDesc.trim(),
      width_meters: Number(newFloorW) || 40,
      height_meters: Number(newFloorH) || 24,
      sort_order: parsedNum,
      calibration_unit: measureUnit,
      grid_size_meters: gridSizeMeters,
      status: 'active',
    });
    if (res.ok) {
      setNewFloorName('');
      setNewFloorDesc('');
      setSelectedBuildingId(floorTargetBuildingId);
      setSelectedFloorId(res.value.id);
      reloadOverview();
      toast({ tone: 'success', title: `Đã thêm ${res.value.name} (${res.value.code ?? ''})` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleOpenCloneFloor = (fl: IndoorFloor) => {
    setCloneSourceFloor(fl);
    setCloneTargetBldId(fl.building_id);
    setCloneNum(String(fl.floor_number + 1));
    setCloneCode(`F${fl.floor_number + 1}`);
    setCloneName(`${fl.name} (Bản sao)`);
  };

  const handleConfirmCloneFloor = async () => {
    if (!user || !cloneSourceFloor || !cloneTargetBldId) return;
    const res = await cloneFloorMut.run(user.id, {
      sourceFloorId: cloneSourceFloor.id,
      targetBuildingId: cloneTargetBldId,
      newCode: cloneCode.trim().toUpperCase(),
      newName: cloneName.trim(),
      newFloorNumber: Number(cloneNum) || 1,
      draftVersionId: isDraft ? loadedBundle?.version.id : null,
    });
    if (res.ok) {
      setCloneSourceFloor(null);
      reloadOverview();
      reloadBundle();
      toast({
        tone: 'success',
        title: `Đã nhân bản tầng thành ${res.value.floor.name}`,
        description: `Đã sao chép ${res.value.clonedObjects} đối tượng (không sao chép QR, bác sĩ, lịch hẹn).`,
      });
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
    if (isEditable) {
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

  const openEditBuildingModal = (b: IndoorBuilding) => {
    setEditBldTarget(b);
    setEditBldCode(b.code);
    setEditBldName(b.name);
    setEditBldZone(b.zone_name || '');
    setEditBldSort(String(b.sort_order ?? 1));
  };

  const handleSaveEditedBuilding = async () => {
    if (!user || !editBldTarget) return;
    if (!editBldCode.trim() || !editBldName.trim()) {
      toast({ tone: 'error', title: 'Vui lòng nhập đầy đủ mã và tên tòa nhà' });
      return;
    }
    const res = await saveBuildingMut.run(user.id, {
      id: editBldTarget.id,
      branch_id: editBldTarget.branch_id,
      code: editBldCode.trim(),
      name: editBldName.trim(),
      zone_name: editBldZone.trim(),
      sort_order: Number(editBldSort) || editBldTarget.sort_order || 1,
      status: resolveBuildingStatus(editBldTarget),
    });
    if (res.ok) {
      setEditBldTarget(null);
      reloadOverview();
      reloadBundle();
      toast({ tone: 'success', title: `Đã cập nhật ${res.value.name}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleConfirmDeleteBuilding = async (mode: 'hard' | 'soft') => {
    if (!user || !bldDeleteTarget) return;
    if (mode === 'soft' && bldDeleteReason.trim().length < 3) {
      toast({ tone: 'error', title: 'Vui lòng nhập lý do xóa tòa nhà (tối thiểu 3 ký tự)' });
      return;
    }
    const res = await deleteBldMut.run(user.id, bldDeleteTarget.id, mode, bldDeleteReason.trim() || 'Xóa tòa nhà');
    if (res.ok) {
      setBldDeleteTarget(null);
      setBldDeleteDeps(null);
      setBldDeleteReason('');
      reloadOverview();
      reloadBundle();
      toast({
        tone: 'success',
        title: mode === 'hard' ? 'Đã xóa vĩnh viễn tòa nhà' : 'Đã xóa mềm (ngừng hoạt động) tòa nhà',
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  };

  const handleCompareWithPublished = async (targetVersionId: string) => {
    if (!user || !overview) return;
    const published = overview.versions.find((v) => v.status === 'published');
    if (!published) {
      toast({ tone: 'info', title: 'Chưa có bản đồ chính thức để so sánh' });
      return;
    }
    const key = `ver-diff:${targetVersionId}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const [pubBundle, targetBundle] = await Promise.all([
        adminGetMapVersionBundle(user.id, published.id),
        adminGetMapVersionBundle(user.id, targetVersionId),
      ]);
      if (!pubBundle || !targetBundle) {
        toast({ tone: 'error', title: 'Không thể tải dữ liệu hai phiên bản để so sánh' });
        return;
      }
      setDiffSummary(compareIndoorMapBundles(pubBundle, targetBundle));
    } catch {
      toast({ tone: 'error', title: 'Không thể so sánh phiên bản lúc này' });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const nodeLabel = (id: string) => draftNodes.find((n) => n.id === id)?.label || id;
  const wanted = searchText(placeQuery);
  const matchingEdges = draftEdges.filter((e) => searchText(`${nodeLabel(e.from_node_id)} ${nodeLabel(e.to_node_id)} ${INDOOR_EDGE_LABEL[e.edge_type]}`).includes(wanted));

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
            onPress={() => requestEditorChange(() => void handleCreateDraft(false))}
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
                  if (b.id === selectedBranchId) return;
                  requestEditorChange(() => {
                    setSelectedBranchId(b.id);
                    setSelectedVersionId(undefined);
                    setValidationReport(null);
                  });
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
                      {lastSavedAt ? ` · Lưu lúc ${fmtDateTime(lastSavedAt)}` : ''}
                    </ThemedText>
                  </View>
                  <View style={styles.chipRow}>
                    {isEditable ? (
                      <View
                        style={[
                          styles.statusBadge,
                          {
                            backgroundColor:
                              saveIndicator === 'error'
                                ? theme.dangerSoft
                                : saveIndicator === 'saving'
                                  ? '#DBEAFE'
                                  : dirty || saveIndicator === 'unsaved'
                                    ? '#FEF3C7'
                                    : '#D1FAE5',
                          },
                        ]}>
                        <ThemedText
                          type="caption"
                          style={{
                            color:
                              saveIndicator === 'error'
                                ? theme.danger
                                : saveIndicator === 'saving'
                                  ? '#1D4ED8'
                                  : dirty || saveIndicator === 'unsaved'
                                    ? '#92400E'
                                    : '#065F46',
                            fontWeight: '700',
                          }}>
                          {saveIndicator === 'error'
                            ? 'Lỗi lưu — Bấm Lưu để thử lại'
                            : saveIndicator === 'saving'
                              ? 'Đang tự động lưu…'
                              : dirty || saveIndicator === 'unsaved'
                                ? 'Chưa lưu'
                                : 'Đã lưu bền vững'}
                        </ThemedText>
                      </View>
                    ) : null}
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
                </View>

                {previewMode ? (
                  <Notice tone="warning">
                    CHẾ ĐỘ XEM TRƯỚC BỆNH NHÂN (CHƯA CÔNG KHAI) — Bệnh nhân và Bác sĩ chỉ thấy bản đồ sau khi bạn bấm &ldquo;Xuất bản chính thức&rdquo;.
                  </Notice>
                ) : null}

                {isPublished ? <Notice tone="info">Bạn có thể thêm, sửa, thay thế, xóa và kéo thả đối tượng. Bấm “Lưu bản chính thức” để cập nhật bản đồ bệnh nhân; bản vẽ phải hợp lệ trước khi lưu.</Notice> : null}
                {!isEditable ? (
                  <Notice tone="info">
                    Phiên bản này đang ở trạng thái “{INDOOR_STATUS_LABEL[loadedBundle.version.status].label}” nên không sửa trực tiếp để tránh làm hỏng bản đồ bệnh nhân đang xem. Bấm “Tạo bản nháp mới” để nhân bản và chỉnh sửa an toàn.
                  </Notice>
                ) : null}

                <View style={styles.chipRow}>
                  {isEditable ? (
                    <>
                      <Button
                        title={isPublished ? (dirty ? 'Lưu bản chính thức *' : 'Lưu bản chính thức') : (dirty ? 'Lưu nháp *' : 'Lưu nháp')}
                        icon="save-outline"
                        size="sm"
                        loading={busyKey === 'save-draft'}
                        onPress={async () => {
                          setBusyKey('save-draft');
                          try {
                            await handleSaveDraft();
                          } finally {
                            setBusyKey((cur) => (cur === 'save-draft' ? null : cur));
                          }
                        }}
                      />
                      <Button
                        title="Lưu & thoát"
                        icon="exit-outline"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === 'save-exit'}
                        onPress={async () => {
                          setBusyKey('save-exit');
                          try {
                            await handleSaveDraft({ exitAfter: true });
                          } finally {
                            setBusyKey((cur) => (cur === 'save-exit' ? null : cur));
                          }
                        }}
                      />
                      <Button
                        title={previewMode ? 'Tắt xem trước' : 'Xem trước'}
                        icon="eye-outline"
                        size="sm"
                        variant={previewMode ? 'primary' : 'secondary'}
                        onPress={() => {
                          setPreviewMode((p) => !p);
                          setPreviewRoute(null);
                        }}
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
                      {dirty ? (
                        <Button
                          title="Hủy chỉnh sửa"
                          size="sm"
                          variant="secondary"
                          onPress={handleDiscardEdits}
                        />
                      ) : null}
                    </>
                  ) : null}
                  <Button
                    title="Kiểm tra lỗi bản đồ"
                    icon="checkmark-done-outline"
                    size="sm"
                    variant="secondary"
                    onPress={handleValidate}
                  />
                  <Button
                    title="Xuất / Nhập JSON"
                    icon="code-slash-outline"
                    size="sm"
                    variant="secondary"
                    loading={busyKey === 'export-json'}
                    onPress={async () => {
                      if (!user || !loadedBundle) return;
                      setBusyKey('export-json');
                      try {
                        const res = await exportJsonMut.run(user.id, loadedBundle.version.id);
                        if (res.ok) setJsonText(res.value);
                        setJsonModalOpen(true);
                      } finally {
                        setBusyKey((cur) => (cur === 'export-json' ? null : cur));
                      }
                    }}
                  />
                  <Button
                    title="Hướng dẫn nhanh"
                    icon="help-circle-outline"
                    size="sm"
                    variant="secondary"
                    onPress={() => setShowQuickGuide((g) => !g)}
                  />
                  <Button
                    title="Tạo bản đồ mẫu Đà Nẵng (DRAFT)"
                    icon="sparkles-outline"
                    size="sm"
                    variant="soft"
                    loading={generatingSample}
                    onPress={() => void handleGenerateDaNangSample()}
                  />
                  {isDraft ? (
                    <Button
                      title="Xuất bản chính thức"
                      icon="cloud-upload-outline"
                      size="sm"
                      loading={publishMut.busy}
                      onPress={handleRequestPublish}
                    />
                  ) : null}
                </View>

                {showQuickGuide ? (
                  <Notice tone="info">
                    Hướng dẫn vẽ nhanh (4 bước): (1) Chọn công cụ bên dưới rồi chạm lên sơ đồ để đặt Phòng, Hành lang, Lối vào, Thang máy; (2) Chọn &ldquo;Nối 2 điểm&rdquo; rồi chạm lần lượt 2 điểm định tuyến để tạo đường đi; (3) Bấm &ldquo;Lưu nháp&rdquo; và &ldquo;Xem trước&rdquo;; (4) Bấm &ldquo;Kiểm tra lỗi bản đồ&rdquo; rồi &ldquo;Xuất bản chính thức&rdquo;.
                  </Notice>
                ) : null}
                {loadedBundle.version.title.includes('MẪU') || loadedBundle.version.verification_status === 'sample' ? (
                  <Notice tone="warning">
                    Dữ liệu mẫu khởi tạo (SAMPLE — CHƯA XÁC MINH KIẾN TRÚC): Số tầng, kích thước phòng, vị trí thang máy/cầu thang và lối đi là cấu trúc mẫu minh họa. Admin cần kiểm tra, đo đạc và cập nhật theo bản vẽ thực tế trước khi đưa vào vận hành chính thức.
                  </Notice>
                ) : null}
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

                {/* Measurement, Grid, Snap & 2-Point Calibration Controls */}
                {viewMode === '2d' && currentFloor ? (
                  <View style={styles.toolSection}>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Đo lường thực tế ({currentFloor.width_meters}m × {currentFloor.height_meters}m · Cao {currentFloor.ceiling_height_meters ?? 3.5}m · Tỷ lệ: {currentFloor.pixels_per_meter ?? 20} px/m):
                    </ThemedText>
                    <View style={styles.chipRow}>
                      {(['m', 'cm', 'mm'] as MeasurementUnit[]).map((u) => (
                        <Pressable
                          key={u}
                          accessibilityRole="button"
                          onPress={() => setMeasureUnit(u)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: measureUnit === u ? theme.primary : theme.backgroundElement,
                              borderColor: theme.border,
                            },
                          ]}>
                          <ThemedText type="caption" style={{ color: measureUnit === u ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                            Đơn vị: {u}
                          </ThemedText>
                        </Pressable>
                      ))}
                      {[0.5, 1, 2, 5].map((g) => (
                        <Pressable
                          key={g}
                          accessibilityRole="button"
                          onPress={() => setGridSizeMeters(g)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: gridSizeMeters === g ? theme.primarySoft : theme.backgroundElement,
                              borderColor: gridSizeMeters === g ? theme.primary : theme.border,
                            },
                          ]}>
                          <ThemedText type="caption" style={{ color: gridSizeMeters === g ? theme.primary : theme.text }}>
                            Lưới {g}m
                          </ThemedText>
                        </Pressable>
                      ))}
                      <Button
                        title={snapGridEnabled ? 'Hít lưới: BẬT' : 'Hít lưới: TẮT'}
                        size="sm"
                        variant="secondary"
                        onPress={() => setSnapGridEnabled((v) => !v)}
                      />
                      <Button
                        title={snapObjectsEnabled ? 'Căn thẳng đối tượng: BẬT' : 'Căn thẳng: TẮT'}
                        size="sm"
                        variant="secondary"
                        onPress={() => setSnapObjectsEnabled((v) => !v)}
                      />
                      <Button
                        title={showGrid ? 'Ẩn lưới' : 'Hiện lưới'}
                        size="sm"
                        variant="secondary"
                        onPress={() => setShowGrid((v) => !v)}
                      />
                      <Button
                        title={showRuler ? 'Ẩn thước' : 'Hiện thước'}
                        size="sm"
                        variant="secondary"
                        onPress={() => setShowRuler((v) => !v)}
                      />
                      {isEditable ? (
                        <>
                          <Button
                            title={resizePanelOpen ? 'Đóng chỉnh kích thước map' : 'Chỉnh kích thước bản đồ'}
                            icon="expand-outline"
                            size="sm"
                            variant={resizePanelOpen ? 'primary' : 'secondary'}
                            onPress={openResizePanel}
                          />
                          <Button
                            title={calibrationMode ? 'Đang hiệu chuẩn (Tắt)' : 'Hiệu chuẩn tỷ lệ thực tế'}
                            icon="resize-outline"
                            size="sm"
                            variant={calibrationMode ? 'primary' : 'secondary'}
                            onPress={() => {
                              setCalibrationMode((m) => !m);
                              setCalibrationPoints([]);
                            }}
                          />
                        </>
                      ) : null}
                    </View>
                    {resizePanelOpen && currentFloor ? (
                      <View style={[styles.calBox, { borderColor: theme.primary, backgroundColor: theme.backgroundElement }]}>
                        <ThemedText type="smallBold" themeColor="primary">
                          Thiết lập lại kích thước bản đồ tầng: {currentFloor.name}
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Có thể xóa hoàn toàn giá trị cũ và nhập kích thước mới. Kích thước được áp dụng cho tầng trong các phiên bản. Hệ thống giữ các đối tượng hiện có và chặn thu nhỏ nếu có đối tượng nằm ngoài phạm vi mới.
                        </ThemedText>
                        <View style={styles.grid2}>
                          <View style={styles.flex}>
                            <TextField
                              label="Chiều dài bản đồ (m)"
                              value={resizeWidthText}
                              onChangeText={setResizeWidthText}
                              keyboardType="decimal-pad"
                              placeholder="VD: 20"
                            />
                          </View>
                          <View style={styles.flex}>
                            <TextField
                              label="Chiều rộng bản đồ (m)"
                              value={resizeHeightText}
                              onChangeText={setResizeHeightText}
                              keyboardType="decimal-pad"
                              placeholder="VD: 15"
                            />
                          </View>
                        </View>
                        <View style={styles.grid2}>
                          <View style={styles.flex}>
                            <TextField
                              label="Chiều cao tầng (m)"
                              value={resizeCeilingText}
                              onChangeText={setResizeCeilingText}
                              keyboardType="decimal-pad"
                              placeholder="VD: 3.5"
                            />
                          </View>
                          <View style={styles.flex}>
                            <TextField
                              label="Tỷ lệ bản đồ (px/m)"
                              value={resizePpmText}
                              onChangeText={setResizePpmText}
                              keyboardType="decimal-pad"
                              placeholder="VD: 20"
                            />
                          </View>
                          <View style={styles.flex}>
                            <TextField
                              label="Kích thước lưới (m)"
                              value={resizeGridText}
                              onChangeText={setResizeGridText}
                              keyboardType="decimal-pad"
                              placeholder="VD: 1"
                            />
                          </View>
                        </View>
                        {floorResizePreview && !floorResizePreview.validDimensions ? (
                          <Notice tone="danger">Chiều dài và chiều rộng bản đồ phải lớn hơn 0.</Notice>
                        ) : null}
                        {floorResizePreview && (floorResizePreview.outOfBoundsObjects.length > 0 || floorResizePreview.outOfBoundsNodes.length > 0) ? (
                          <Notice tone="warning">
                            Cảnh báo xem trước: {floorResizePreview.outOfBoundsObjects.length} đối tượng và {floorResizePreview.outOfBoundsNodes.length} node sẽ nằm ngoài phạm vi mới (
                            {[...floorResizePreview.outOfBoundsObjects.map((o) => o.name), ...floorResizePreview.outOfBoundsNodes.map((n) => n.label)].slice(0, 4).join(', ')}
                            ). Hệ thống chặn thu nhỏ cho đến khi các đối tượng nằm trong phạm vi mới.
                          </Notice>
                        ) : floorResizePreview?.validDimensions ? (
                          <Notice tone="info">Xem trước hợp lệ: tất cả đối tượng và điểm định tuyến hiện có đều nằm trong phạm vi mới.</Notice>
                        ) : null}
                        <View style={styles.chipRow}>
                          <Button
                            title="Áp dụng kích thước mới"
                            size="sm"
                            loading={saveFloorMut.busy}
                            disabled={!floorResizePreview?.validDimensions}
                            onPress={() => void handleApplyFloorResize()}
                          />
                          <Button title="Hủy" size="sm" variant="secondary" onPress={() => setResizePanelOpen(false)} />
                        </View>
                      </View>
                    ) : null}
                    {calibrationMode ? (
                      <View style={[styles.calBox, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
                        <ThemedText type="smallBold" themeColor="primary">
                          Hiệu chuẩn 2 điểm trên ảnh sơ đồ ({calibrationPoints.length}/2 điểm đã chọn)
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Chạm 2 điểm mốc trên bản đồ bên dưới, sau đó nhập khoảng cách thực tế giữa 2 điểm này ({measureUnit}).
                        </ThemedText>
                        <View style={styles.grid2}>
                          <View style={styles.flex}>
                            <TextField
                              label={`Khoảng cách thực tế (${measureUnit})`}
                              value={calibrationDistInput}
                              onChangeText={setCalibrationDistInput}
                              keyboardType="decimal-pad"
                            />
                          </View>
                          <Button
                            title="Áp dụng tỷ lệ"
                            size="sm"
                            disabled={calibrationPoints.length !== 2}
                            loading={saveFloorMut.busy}
                            onPress={() => void handleApplyCalibration()}
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>
                ) : null}

              </Card>

              {/* 3-COLUMN STUDIO WORKSPACE (Desktop: Left Palette | Center Canvas | Right Inspector; Mobile: Stacked) */}
              <View style={[styles.studioRow, !isDesktop && styles.studioColumn]}>
                {/* LEFT PANEL: Categorized Draggable/Placeable Object Palette & Floor Objects */}
                {!previewMode && !calibrationMode ? (
                  <Card style={[styles.card, isDesktop ? styles.leftPanel : styles.fullPanel]}>
                    <ThemedText type="smallBold">Đối tượng vẽ & kéo thả</ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {tool === 'select'
                        ? 'Chế độ Chọn: chạm để chọn hoặc kéo thả trực tiếp trên bản đồ.'
                        : tool === 'connect_edge'
                          ? 'Chế độ Nối tuyến: chạm lần lượt 2 điểm định tuyến.'
                          : 'Chạm vào vị trí trống trên canvas để đặt đối tượng.'}
                    </ThemedText>
                    {isEditable ? (
                      <>
                        {(
                          [
                            {
                              title: 'Chọn & Định tuyến',
                              items: [
                                ['select', 'Chọn / Kéo thả'],
                                ['add_node', '+ Node định vị'],
                                ['connect_edge', 'Nối 2 điểm'],
                              ],
                            },
                            {
                              title: 'Phòng & Khám bệnh',
                              items: [
                                ['add_room', '+ Phòng khám'],
                                ['add_doctor_office', '+ Phòng bác sĩ'],
                                ['add_lab', '+ Xét nghiệm'],
                                ['add_ultrasound', '+ Siêu âm'],
                                ['add_xray', '+ X-quang'],
                              ],
                            },
                            {
                              title: 'Tiếp đón & Tiện ích',
                              items: [
                                ['add_reception', '+ Khu tiếp đón'],
                                ['add_waiting', '+ Khu chờ'],
                                ['add_payment', '+ Thanh toán'],
                                ['add_pharmacy', '+ Nhà thuốc'],
                                ['add_restroom', '+ Nhà vệ sinh'],
                                ['add_utility', '+ Tiện ích'],
                              ],
                            },
                            {
                              title: 'Giao thông & Lối ra vào',
                              items: [
                                ['add_corridor', '+ Hành lang'],
                                ['add_entrance', '+ Cổng vào'],
                                ['add_door', '+ Cửa ra vào'],
                                ['add_elevator', '+ Thang máy'],
                                ['add_stairs', '+ Cầu thang'],
                                ['add_emergency_exit', '+ Thoát hiểm'],
                                ['add_exit', '+ Lối ra'],
                                ['add_junction', '+ Giao lộ'],
                                ['add_qr_point', '+ Điểm QR'],
                                ['add_wall', '+ Tường ngăn'],
                                ['add_wheelchair_path', '+ Lối xe lăn'],
                                ['add_restricted', '+ Khu hạn chế'],
                                ['add_parking', '+ Bãi đỗ xe'],
                                ['add_outdoor_walkway', '+ Lối đi bộ'],
                              ],
                            },
                          ] as { title: string; items: [EditorTool, string][] }[]
                        ).map((group) => (
                          <View key={group.title} style={styles.toolSection}>
                            <ThemedText type="caption" themeColor="textTertiary" style={{ fontWeight: '700' }}>
                              {group.title}
                            </ThemedText>
                            <View style={styles.chipRow}>
                              {group.items.map(([id, label]) => (
                                <Pressable
                                  key={id}
                                  accessibilityRole="button"
                                  onPress={() => {
                                    setTool(id);
                                    setConnectFromNodeId(null);
                                  }}
                                  style={[
                                    styles.chipCompact,
                                    {
                                      backgroundColor: tool === id ? theme.primary : theme.surfaceSubtle,
                                      borderColor: tool === id ? theme.primary : theme.border,
                                    },
                                  ]}>
                                  <ThemedText
                                    type="caption"
                                    style={{ color: tool === id ? '#FFFFFF' : theme.text, fontWeight: '600', fontSize: 11 }}>
                                    {label}
                                  </ThemedText>
                                </Pressable>
                              ))}
                            </View>
                          </View>
                        ))}
                        {/* Multi-select, Copy/Paste, Align & Restore */}
                        <View style={styles.toolSection}>
                          <ThemedText type="caption" themeColor="textTertiary" style={{ fontWeight: '700' }}>
                            Thao tác nhóm
                          </ThemedText>
                          <View style={styles.chipRow}>
                            <Button
                              title={multiSelectMode ? `Chọn nhiều (${selectedObjectIds.length})` : 'Chọn nhiều'}
                              size="sm"
                              variant={multiSelectMode ? 'primary' : 'secondary'}
                              onPress={() => {
                                setMultiSelectMode((m) => !m);
                                if (multiSelectMode) setSelectedObjectIds([]);
                              }}
                            />
                            {clipboardObject ? (
                              <Button title="Dán" icon="clipboard-outline" size="sm" variant="secondary" onPress={handlePasteClipboard} />
                            ) : null}
                            {selectedObjectIds.length >= 2 ? (
                              <>
                                <Button title="Trái" size="sm" variant="secondary" onPress={() => handleAlignSelected('left')} />
                                <Button title="Trên" size="sm" variant="secondary" onPress={() => handleAlignSelected('top')} />
                                <Button title="Giữa X" size="sm" variant="secondary" onPress={() => handleAlignSelected('center_x')} />
                                <Button title="Giữa Y" size="sm" variant="secondary" onPress={() => handleAlignSelected('center_y')} />
                              </>
                            ) : null}
                            {selectedObjectIds.length >= 1 ? (
                              <>
                                <Button title="Khóa" size="sm" variant="secondary" onPress={() => handleBatchToggle('is_locked', true)} />
                                <Button title="Mở khóa" size="sm" variant="secondary" onPress={() => handleBatchToggle('is_locked', false)} />
                                <Button title="Ẩn" size="sm" variant="secondary" onPress={() => handleBatchToggle('is_visible', false)} />
                                <Button title="Hiện" size="sm" variant="secondary" onPress={() => handleBatchToggle('is_visible', true)} />
                              </>
                            ) : null}
                            {deletedObjects.length > 0 ? (
                              <Button
                                title={`Khôi phục (${deletedObjects[0].code || deletedObjects[0].name})`}
                                icon="refresh-outline"
                                size="sm"
                                variant="secondary"
                                onPress={() => handleRestoreDeletedObject(deletedObjects[0])}
                              />
                            ) : null}
                          </View>
                        </View>
                      </>
                    ) : (
                      <ThemedText type="caption" themeColor="textSecondary">
                        Bản đã xuất bản đang khóa chỉnh sửa. Tạo bản nháp mới để thêm/kéo thả đối tượng.
                      </ThemedText>
                    )}

                    {/* Quick Floor Objects Picker */}
                    {currentFloor ? (
                      <View style={styles.toolSection}>
                        <ThemedText type="caption" themeColor="textTertiary" style={{ fontWeight: '700' }}>
                          Đối tượng trên {currentFloor.name} ({draftObjects.filter((o) => o.floor_id === currentFloor.id).length})
                        </ThemedText>
                        <View style={styles.chipRow}>
                          {draftObjects
                            .filter((o) => o.floor_id === currentFloor.id)
                            .slice(0, 18)
                            .map((o) => {
                              const picked = selectedObjectId === o.id;
                              return (
                                <Pressable
                                  key={o.id}
                                  accessibilityRole="button"
                                  onPress={() => {
                                    setSelectedObjectId(o.id);
                                    setSelectedNodeId(null);
                                    setSelectedEdgeId(null);
                                  }}
                                  style={[
                                    styles.chipCompact,
                                    {
                                      backgroundColor: picked ? theme.primarySoft : theme.backgroundElement,
                                      borderColor: picked ? theme.primary : theme.border,
                                    },
                                  ]}>
                                  <ThemedText type="caption" style={{ color: picked ? theme.primary : theme.text, fontSize: 11 }}>
                                    {o.code || o.name || INDOOR_OBJECT_META[o.object_type].shortLabel}
                                  </ThemedText>
                                </Pressable>
                              );
                            })}
                        </View>
                      </View>
                    ) : null}
                  </Card>
                ) : null}

                {/* CENTER PANEL: Interactive 2D/3D Canvas + 5-Scenario Routing Test Bar */}
                <View style={styles.centerPanel}>
                  {viewMode === '2d' && currentFloor ? (
                    <FloorPlan2D
                      key={loadedBundle.version.id + currentFloor.id}
                      floor={currentFloor}
                      objects={draftObjects}
                      nodes={draftNodes}
                      edges={draftEdges}
                      qrLocations={loadedBundle.qrLocations}
                      route={previewRoute}
                      editorMode={!previewMode}
                      gridSizeMeters={gridSizeMeters}
                      showGrid={showGrid}
                      showRuler={showRuler}
                      snapEnabled={snapGridEnabled}
                      snapObjectsEnabled={snapObjectsEnabled}
                      dragEnabled={isEditable && !previewMode && tool === 'select'}
                      calibrationMode={calibrationMode}
                      calibrationPoints={calibrationPoints}
                      onCalibrationTap={handleCalibrationTap}
                      selectedObjectId={previewMode ? null : selectedObjectId}
                      selectedObjectIds={previewMode ? undefined : new Set(selectedObjectIds)}
                      selectedNodeId={previewMode ? null : selectedNodeId}
                      selectedEdgeId={previewMode ? null : selectedEdgeId}
                      connectFromNodeId={previewMode ? null : connectFromNodeId}
                      onSelectObject={(o) => {
                        if (previewMode) return;
                        if (multiSelectMode) {
                          setSelectedObjectIds((prev) =>
                            prev.includes(o.id) ? prev.filter((id) => id !== o.id) : [...prev, o.id],
                          );
                        }
                        setSelectedObjectId(o.id);
                        setSelectedNodeId(null);
                        setSelectedEdgeId(null);
                      }}
                      onSelectNode={previewMode ? undefined : handleNodePress}
                      onSelectEdge={(e) => {
                        if (previewMode) return;
                        setSelectedEdgeId(e.id);
                        setSelectedObjectId(null);
                        setSelectedNodeId(null);
                      }}
                      onMoveObject={previewMode ? undefined : handleMoveObject}
                      onMoveNode={previewMode ? undefined : handleMoveNode}
                      onCanvasTap={previewMode ? undefined : handleCanvasTap}
                      height={isDesktop ? 520 : 380}
                    />
                  ) : viewMode === '3d' && workingBundle && effectiveBuildingId ? (
                    <FloorPlan3D
                      bundle={workingBundle}
                      buildingId={effectiveBuildingId}
                      currentFloorId={effectiveFloorId}
                      editorMode={isEditable && !previewMode}
                      dragEnabled={isEditable && !previewMode && tool === 'select'}
                      onMoveObject={handleMoveObject}
                      onCanvasTap={handleCanvasTap}
                      route={previewRoute}
                      onSelectRoom={(room, bld, fl) => {
                        setSelectedBuildingId(bld.id);
                        setSelectedFloorId(fl.id);
                        setSelectedObjectId(room.id);
                        toast({ tone: 'info', title: `${room.name} (${room.code})`, description: `${bld.name} · ${fl.name}` });
                      }}
                      height={isDesktop ? 500 : 380}
                    />
                  ) : null}

                  {/* Live Test Routing Panel (5 preset hospital journeys + custom route) */}
                  <Card style={styles.card}>
                    <View style={styles.rowBetween}>
                      <ThemedText type="smallBold">Thử định tuyến trực tiếp trên bản đồ</ThemedText>
                      {previewRoute ? (
                        <Button title="Xóa tuyến hiển thị" size="sm" variant="secondary" onPress={() => setPreviewRoute(null)} />
                      ) : null}
                    </View>
                    <View style={styles.chipRow}>
                      <Button title="1. Cổng vào → Tiếp đón" size="sm" variant="secondary" onPress={() => handleRunPresetRoute('ent_rec')} />
                      <Button title="2. Tiếp đón → Phòng khám" size="sm" variant="secondary" onPress={() => handleRunPresetRoute('rec_room')} />
                      <Button title="3. Tầng 1 → Tầng 2" size="sm" variant="secondary" onPress={() => handleRunPresetRoute('f1_f2')} />
                      <Button title="4. Thang máy → Phòng khám" size="sm" variant="secondary" onPress={() => handleRunPresetRoute('elev_room')} />
                      <Button title="5. Vị trí QR → Phòng cần tìm" size="sm" variant="secondary" onPress={() => handleRunPresetRoute('qr_room')} />
                    </View>
                    {previewRoute ? (
                      <View style={[styles.calBox, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
                        <ThemedText type="smallBold" themeColor="primary">
                          Tuyến hợp lệ: {previewRoute.totalDistanceMeters}m · ~{Math.ceil(previewRoute.estimatedWalkSeconds / 60)} phút ·{' '}
                          {previewRoute.floorChanges > 0 ? `Đổi ${previewRoute.floorChanges} tầng` : 'Cùng tầng'} · Đích: {previewRoute.destinationLabel}
                        </ThemedText>
                        {previewRoute.steps.map((st) => (
                          <ThemedText key={st.index} type="caption" themeColor="textSecondary">
                            {st.index + 1}. {st.instructionVi}
                          </ThemedText>
                        ))}
                      </View>
                    ) : null}
                  </Card>
                </View>

                {/* RIGHT PANEL: Selected Object / Node / Edge Properties Inspector */}
                {!previewMode ? (
                  <View style={isDesktop ? styles.rightPanel : styles.fullPanel}>
                    {!selectedObject && !selectedNode && !selectedEdge ? (
                      <Card style={styles.card}>
                        <ThemedText type="smallBold">Bảng thông số đối tượng</ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Chọn một phòng, hành lang, điểm định tuyến hoặc đoạn đường trên bản đồ để xem và chỉnh sửa chi tiết (tên, mã, loại, kích thước dài/rộng, tọa độ X/Y, góc xoay, tầng, trạng thái).
                        </ThemedText>
                      </Card>
                    ) : null}

                    {/* Selected Object Properties Panel */}
                    {selectedObject ? (
                      <Card style={styles.card}>
                        <View style={styles.rowBetween}>
                          <ThemedText type="heading">
                            Thuộc tính: {INDOOR_OBJECT_META[selectedObject.object_type].label}
                          </ThemedText>
                          {isEditable ? (
                            <View style={styles.chipRow}>
                              <Button
                                title={selectedObject.is_locked ? 'Mở khóa' : 'Khóa'}
                                icon={selectedObject.is_locked ? 'lock-open-outline' : 'lock-closed-outline'}
                                size="sm"
                                variant="secondary"
                                onPress={() => updateSelectedObject({ is_locked: !selectedObject.is_locked })}
                              />
                              <Button
                                title={selectedObject.is_visible ? 'Ẩn' : 'Hiện'}
                                icon={selectedObject.is_visible ? 'eye-off-outline' : 'eye-outline'}
                                size="sm"
                                variant="secondary"
                                onPress={() => updateSelectedObject({ is_visible: !selectedObject.is_visible })}
                              />
                              <Button title="Sao chép" icon="copy-outline" size="sm" variant="secondary" onPress={handleCopySelected} />
                              <Button title="Nhân bản" icon="duplicate-outline" size="sm" variant="secondary" onPress={handleDuplicateRoom} />
                              <Button title="Xóa" size="sm" variant="danger" onPress={deleteSelectedObject} />
                            </View>
                          ) : null}
                        </View>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Tầng: {currentFloor?.name ?? selectedObject.floor_id} ({currentFloor?.code || currentFloor?.floor_number || ''}) · Trạng thái:{' '}
                          {selectedObject.is_active ? 'Hoạt động' : 'Tạm đóng'} ·{' '}
                          {VERIFICATION_STATUS_LABEL[selectedObject.verification_status ?? 'draft'].label}
                        </ThemedText>
                        {isEditable ? (
                          <View style={styles.toolSection}>
                            <ThemedText type="caption" themeColor="textSecondary">Màu hiển thị & Biểu tượng</ThemedText>
                            <View style={styles.chipRow}>
                              {['', '#DBEAFE', '#DCFCE7', '#FEF3C7', '#FCE7F3', '#EDE9FE', '#FEE2E2', '#E2E8F0'].map((hex) => (
                                <Pressable
                                  key={hex || 'default'}
                                  accessibilityRole="button"
                                  accessibilityLabel={hex ? `Màu ${hex}` : 'Màu mặc định'}
                                  onPress={() => updateSelectedObject({ color: hex })}
                                  style={[
                                    styles.chip,
                                    {
                                      backgroundColor: hex || theme.backgroundElement,
                                      borderColor: (selectedObject.color ?? '') === hex ? theme.primary : theme.border,
                                      borderWidth: (selectedObject.color ?? '') === hex ? 2 : 1,
                                    },
                                  ]}>
                                  <ThemedText type="caption" style={{ color: '#0F172A', fontWeight: '700' }}>
                                    {hex ? '●' : 'Mặc định'}
                                  </ThemedText>
                                </Pressable>
                              ))}
                            </View>
                            <View style={styles.chipRow}>
                              {[
                                { id: '', label: 'Mặc định' },
                                { id: 'medkit-outline', label: 'Phòng khám' },
                                { id: 'flask-outline', label: 'Xét nghiệm' },
                                { id: 'pulse-outline', label: 'Cấp cứu' },
                                { id: 'qr-code-outline', label: 'Điểm QR' },
                                { id: 'swap-vertical-outline', label: 'Thang máy' },
                                { id: 'cafe-outline', label: 'Tiện ích' },
                              ].map((ic) => (
                                <Pressable
                                  key={ic.id || 'default-icon'}
                                  accessibilityRole="button"
                                  onPress={() => updateSelectedObject({ icon: ic.id })}
                                  style={[
                                    styles.chip,
                                    {
                                      backgroundColor: (selectedObject.icon ?? '') === ic.id ? theme.primary : theme.backgroundElement,
                                      borderColor: theme.border,
                                    },
                                  ]}>
                                  <ThemedText
                                    type="caption"
                                    style={{ color: (selectedObject.icon ?? '') === ic.id ? '#FFFFFF' : theme.text }}>
                                    {ic.label}
                                  </ThemedText>
                                </Pressable>
                              ))}
                            </View>
                          </View>
                        ) : null}
                        {isEditable ? (
                          <View style={styles.toolSection}>
                            <ThemedText type="caption" themeColor="textSecondary">Loại đối tượng</ThemedText>
                            <View style={styles.chipRow}>
                              {(
                                [
                                  'room',
                                  'doctor_office',
                                  'reception',
                                  'waiting_area',
                                  'corridor',
                                  'elevator',
                                  'stairs',
                                  'restroom',
                                  'entrance',
                                  'door',
                                  'emergency_exit',
                                  'junction',
                                  'qr_point',
                                  'lab',
                                  'pharmacy',
                                  'restricted_area',
                                  'wall',
                                ] as IndoorObjectType[]
                              ).map((t) => (
                                <Pressable
                                  key={t}
                                  accessibilityRole="button"
                                  onPress={() =>
                                    updateSelectedObject({
                                      object_type: t,
                                      is_walkable:
                                        t === 'corridor' ||
                                        t === 'waiting_area' ||
                                        t === 'entrance' ||
                                        t === 'door' ||
                                        t === 'emergency_exit' ||
                                        t === 'elevator' ||
                                        t === 'stairs' ||
                                        t === 'junction' ||
                                        t === 'qr_point',
                                      is_restricted: t === 'restricted_area',
                                    })
                                  }
                                  style={[
                                    styles.chipCompact,
                                    {
                                      backgroundColor: selectedObject.object_type === t ? theme.primary : theme.backgroundElement,
                                      borderColor: selectedObject.object_type === t ? theme.primary : theme.border,
                                    },
                                  ]}>
                                  <ThemedText
                                    type="caption"
                                    style={{ color: selectedObject.object_type === t ? '#FFFFFF' : theme.text, fontSize: 11 }}>
                                    {INDOOR_OBJECT_META[t].shortLabel}
                                  </ThemedText>
                                </Pressable>
                              ))}
                            </View>
                          </View>
                        ) : null}
                        <View style={styles.grid2}>
                          <View style={styles.flex}>
                            <TextField
                              label="Mã phòng / ký hiệu"
                              value={selectedObject.code}
                        editable={isEditable}
                        onChangeText={(v) => updateSelectedObject({ code: v })}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label="Tên hiển thị"
                        value={selectedObject.name}
                        editable={isEditable}
                        onChangeText={(v) => updateSelectedObject({ name: v })}
                      />
                    </View>
                  </View>

                  {/* Real-world Dimensions, Coordinates, Rotation & Area (clearable controlled drafts with strict bounds check) */}
                  <View style={styles.grid2}>
                    <View style={styles.flex}>
                      <TextField
                        label={`Chiều dài (${measureUnit})`}
                        value={objWidthText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        placeholder="Nhập chiều dài mới…"
                        onChangeText={(v) => {
                          setObjWidthText(v);
                          setObjParamError(null);
                        }}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label={`Chiều rộng (${measureUnit})`}
                        value={objHeightText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        placeholder="Nhập chiều rộng mới…"
                        onChangeText={(v) => {
                          setObjHeightText(v);
                          setObjParamError(null);
                        }}
                      />
                    </View>
                  </View>
                  <View style={styles.grid2}>
                    <View style={styles.flex}>
                      <TextField
                        label={`Tọa độ X (${measureUnit})`}
                        value={objXText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        onChangeText={(v) => {
                          setObjXText(v);
                          setObjParamError(null);
                        }}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label={`Tọa độ Y (${measureUnit})`}
                        value={objYText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        onChangeText={(v) => {
                          setObjYText(v);
                          setObjParamError(null);
                        }}
                      />
                    </View>
                  </View>
                  <View style={styles.grid2}>
                    <View style={styles.flex}>
                      <TextField
                        label="Góc xoay (°)"
                        value={objRotText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        onChangeText={(v) => {
                          setObjRotText(v);
                          setObjParamError(null);
                        }}
                      />
                    </View>
                    <View style={styles.flex}>
                      <TextField
                        label="Khoa / Chuyên khoa"
                        value={selectedObject.department}
                        editable={isEditable}
                        onChangeText={(v) => updateSelectedObject({ department: v })}
                      />
                    </View>
                  </View>
                  <ThemedText type="caption" themeColor="primary">
                    Kích thước thực: {formatLength(selectedObject.width, measureUnit)} × {formatLength(selectedObject.height, measureUnit)} · Diện tích: {computeAreaSqMeters(selectedObject.width, selectedObject.height)} m² · Góc xoay: {selectedObject.rotation_deg ?? 0}°
                    {currentFloor ? ` · Giới hạn tầng: ${currentFloor.width_meters}m × ${currentFloor.height_meters}m` : ''}
                  </ThemedText>
                  {objParamError ? <Notice tone="danger">{objParamError}</Notice> : null}

                  {isEditable ? (
                    <View style={styles.chipRow}>
                      <Button title="Áp dụng thông số" icon="checkmark-outline" size="sm" onPress={handleApplyObjectParams} />
                      <Button title="Đặt lại mặc định" icon="refresh-outline" size="sm" variant="secondary" onPress={handleResetObjectParams} />
                      <Button
                        title="← X-0.5m"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, x: Math.round((selectedObject.x - 0.5) * 10) / 10 })}
                      />
                      <Button
                        title="→ X+0.5m"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, x: Math.round((selectedObject.x + 0.5) * 10) / 10 })}
                      />
                      <Button
                        title="↑ Y-0.5m"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, y: Math.round((selectedObject.y - 0.5) * 10) / 10 })}
                      />
                      <Button
                        title="↓ Y+0.5m"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, y: Math.round((selectedObject.y + 0.5) * 10) / 10 })}
                      />
                      <Button
                        title="Xoay -15°"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, rotation_deg: ((selectedObject.rotation_deg ?? 0) - 15 + 360) % 360 })}
                      />
                      <Button
                        title="Xoay +15°"
                        size="sm"
                        variant="secondary"
                        onPress={() => applyObjectGeometry({ ...selectedObject, rotation_deg: ((selectedObject.rotation_deg ?? 0) + 15) % 360 })}
                      />
                      <Button
                        title={selectedObject.is_active ? 'Trạng thái: Hoạt động' : 'Trạng thái: Tạm đóng'}
                        size="sm"
                        variant="secondary"
                        onPress={() => updateSelectedObject({ is_active: !selectedObject.is_active })}
                      />
                      <Button
                        title={showAdvancedProps ? 'Ẩn thông số nâng cao' : 'Thông số nâng cao'}
                        size="sm"
                        variant="secondary"
                        onPress={() => setShowAdvancedProps((s) => !s)}
                      />
                    </View>
                  ) : null}

                  {showAdvancedProps ? (
                    <View style={[styles.calBox, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
                      <TextField
                        label="Chiều cao trần / đối tượng (m — tùy chọn)"
                        value={objElevText}
                        editable={isEditable}
                        keyboardType="decimal-pad"
                        placeholder="VD: 3.2"
                        onChangeText={(v) => {
                          setObjElevText(v);
                          setObjParamError(null);
                        }}
                      />
                      {selectedObject.object_type === 'stairs' || selectedObject.object_type === 'elevator' ? (
                        <View style={styles.grid2}>
                          <View style={styles.flex}>
                            <TextField
                              label="Tầng bắt đầu → Tầng kết thúc"
                              value={String(selectedObject.metadata?.floorRange ?? '')}
                              editable={isEditable}
                              placeholder="VD: B1 → T3"
                              onChangeText={(v) => updateSelectedObject({ metadata: { ...(selectedObject.metadata ?? {}), floorRange: v } })}
                            />
                          </View>
                          <View style={styles.flex}>
                            <TextField
                              label="Số bậc (nếu là cầu thang)"
                              value={String(selectedObject.metadata?.stepCount ?? '')}
                              editable={isEditable}
                              keyboardType="number-pad"
                              placeholder="VD: 24"
                              onChangeText={(v) => updateSelectedObject({ metadata: { ...(selectedObject.metadata ?? {}), stepCount: v } })}
                            />
                          </View>
                        </View>
                      ) : null}
                      <TextField
                        label="Mô tả / Ghi chú vận hành"
                        value={selectedObject.description}
                        editable={isEditable}
                        onChangeText={(v) => updateSelectedObject({ description: v })}
                        multiline
                      />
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
                    {isEditable ? (
                      <Button title="Xóa điểm" size="sm" variant="danger" onPress={deleteSelectedNode} />
                    ) : null}
                  </View>
                  <TextField
                    label="Nhãn mốc nhận biết"
                    value={selectedNode.label}
                    editable={isEditable}
                    onChangeText={(v) => updateSelectedNode({ label: v })}
                  />
                  {isEditable ? (
                    <>
                      <View style={styles.grid2}>
                        <View style={styles.flex}>
                          <TextField
                            label={`Tọa độ X (${measureUnit})`}
                            value={nodeXText}
                            keyboardType="decimal-pad"
                            onChangeText={(v) => {
                              setNodeXText(v);
                              setNodeParamError(null);
                            }}
                          />
                        </View>
                        <View style={styles.flex}>
                          <TextField
                            label={`Tọa độ Y (${measureUnit})`}
                            value={nodeYText}
                            keyboardType="decimal-pad"
                            onChangeText={(v) => {
                              setNodeYText(v);
                              setNodeParamError(null);
                            }}
                          />
                        </View>
                      </View>
                      {nodeParamError ? <Notice tone="danger">{nodeParamError}</Notice> : null}
                      <View style={styles.chipRow}>
                        <Button title="Áp dụng tọa độ node" icon="checkmark-outline" size="sm" onPress={handleApplyNodeCoords} />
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
              {selectedEdge && !previewMode ? (
                <Card style={styles.card}>
                  <ThemedText type="heading">
                    Đoạn đường ({INDOOR_EDGE_LABEL[selectedEdge.edge_type]}) · {selectedEdge.distance_meters} m
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Trạng thái: {selectedEdge.is_open ? 'Đang mở' : `Đang đóng (${selectedEdge.closed_reason})`} · Hướng:{' '}
                    {selectedEdge.is_bidirectional ? 'Hai chiều' : 'Một chiều'} · Xe lăn:{' '}
                    {selectedEdge.wheelchair_accessible ? 'Phù hợp' : 'Không phù hợp'}
                  </ThemedText>
                  {isEditable ? (
                    <>
                      <View style={styles.grid2}>
                        <View style={styles.flex}>
                          <TextField
                            label="Khoảng cách đoạn đường (m)"
                            value={edgeDistText}
                            keyboardType="decimal-pad"
                            onChangeText={(v) => {
                              setEdgeDistText(v);
                              setEdgeParamError(null);
                            }}
                          />
                        </View>
                        <Button title="Áp dụng" size="sm" onPress={handleApplyEdgeDistance} />
                      </View>
                      {edgeParamError ? <Notice tone="danger">{edgeParamError}</Notice> : null}
                      <View style={styles.chipRow}>
                        <Button
                          title={selectedEdge.is_bidirectional ? 'Đổi thành đường một chiều' : 'Đổi thành đường hai chiều'}
                          size="sm"
                          variant="secondary"
                          onPress={() => {
                            pushUndo();
                            setDraftEdges((prev) =>
                              prev.map((e) => (e.id === selectedEdge.id ? { ...e, is_bidirectional: !e.is_bidirectional } : e)),
                            );
                          }}
                        />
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
                          title={selectedEdge.is_open ? 'Đánh dấu đường cấm/đóng' : 'Mở lại đường'}
                          size="sm"
                          variant="secondary"
                          onPress={() => {
                            pushUndo();
                            setDraftEdges((prev) =>
                              prev.map((e) =>
                                e.id === selectedEdge.id ? { ...e, is_open: !e.is_open, closed_reason: e.is_open ? 'Đường tạm đóng' : '' } : e,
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
                    </>
                  ) : null}
                </Card>
              ) : null}
                  </View>
                ) : null}
              </View>

              {/* BOTTOM STATUS & SCALE BAR */}
              <Card style={styles.statusBar}>
                <View style={styles.rowBetween}>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Tỷ lệ: {currentFloor?.pixels_per_meter ?? 20} px/m · Tầng: {currentFloor?.name ?? '—'} (
                    {currentFloor ? `${currentFloor.width_meters}m × ${currentFloor.height_meters}m` : '—'}) · Đơn vị: {measureUnit} · Lưới: {gridSizeMeters}m
                  </ThemedText>
                  <ThemedText type="caption" themeColor="primary" style={{ fontWeight: '700' }}>
                    {INDOOR_STATUS_LABEL[loadedBundle.version.status].label} · v{loadedBundle.version.version_number} ·{' '}
                    {draftObjects.length} đối tượng · {draftNodes.length} node · {draftEdges.length} tuyến ·{' '}
                    {dirty ? 'Chưa lưu' : 'Đã lưu phiên bản'}
                  </ThemedText>
                </View>
              </Card>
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

          {/* Strict 4-Step Floor Creation (Section IV: MUST belong to a valid building of the selected branch) */}
          <Card style={styles.card}>
            <ThemedText type="heading">Thêm Tầng mới (Bắt buộc gắn đúng Tòa nhà)</ThemedText>
            {buildings.length === 0 ? (
              <Notice tone="warning">
                Chi nhánh hiện chưa có tòa nhà nào. Không thể tạo tầng độc lập — hãy tạo ít nhất 1 tòa nhà ở biểu mẫu phía trên trước.
              </Notice>
            ) : (
              <>
                <ThemedText type="smallBold">Bước 1 & 2: Chọn Tòa nhà đang hoạt động thuộc chi nhánh *</ThemedText>
                <View style={styles.chipRow}>
                  {buildings.map((b) => {
                    const bActive = resolveBuildingStatus(b) === 'active';
                    const picked = floorTargetBuildingId === b.id;
                    return (
                      <Pressable
                        key={b.id}
                        accessibilityRole="button"
                        disabled={!bActive}
                        onPress={() => {
                          if (!bActive) {
                            toast({ tone: 'error', title: 'Không thể thêm tầng vào tòa nhà đang tạm ngừng' });
                            return;
                          }
                          setFloorTargetBuildingId(b.id);
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: picked ? theme.primary : theme.backgroundElement,
                            borderColor: picked ? theme.primary : theme.border,
                            opacity: bActive ? 1 : 0.45,
                          },
                        ]}>
                        <ThemedText type="caption" style={{ color: picked ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                          {b.name} ({b.code}){!bActive ? ' · Ngừng' : ''}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
                {!floorTargetBuildingId ? (
                  <Notice tone="info">Vui lòng chọn một tòa nhà cụ thể ở trên để mở khóa biểu mẫu tạo tầng.</Notice>
                ) : null}
                <View style={styles.grid2}>
                  <View style={styles.flex}>
                    <TextField
                      label="Mã tầng * (VD: B2, B1, G, F1, KT)"
                      value={newFloorCode}
                      onChangeText={setNewFloorCode}
                      autoCapitalize="characters"
                      editable={!!floorTargetBuildingId}
                    />
                  </View>
                  <View style={styles.flex}>
                    <TextField
                      label="Số thứ tự tầng (âm = hầm, 0 = trệt)"
                      value={newFloorNum}
                      onChangeText={setNewFloorNum}
                      keyboardType="numbers-and-punctuation"
                      editable={!!floorTargetBuildingId}
                    />
                  </View>
                </View>
                <TextField
                  label="Tên tầng * (VD: Tầng hầm B1, Tầng trệt, Tầng kỹ thuật)"
                  value={newFloorName}
                  onChangeText={setNewFloorName}
                  placeholder="VD: Tầng 4"
                  editable={!!floorTargetBuildingId}
                />
                <TextField
                  label="Mô tả tầng"
                  value={newFloorDesc}
                  onChangeText={setNewFloorDesc}
                  placeholder="VD: Khoa Nội, Phòng xét nghiệm…"
                  editable={!!floorTargetBuildingId}
                />
                <View style={styles.grid2}>
                  <View style={styles.flex}>
                    <TextField label="Chiều rộng (m)" value={newFloorW} onChangeText={setNewFloorW} keyboardType="number-pad" editable={!!floorTargetBuildingId} />
                  </View>
                  <View style={styles.flex}>
                    <TextField label="Chiều sâu (m)" value={newFloorH} onChangeText={setNewFloorH} keyboardType="number-pad" editable={!!floorTargetBuildingId} />
                  </View>
                </View>
                <Button
                  title="Thêm tầng mới"
                  loading={saveFloorMut.busy}
                  disabled={!floorTargetBuildingId || !newFloorCode.trim()}
                  onPress={() => void handleAddFloor()}
                />
              </>
            )}
          </Card>

          {/* Floor List with Lifecycle Controls, Safe Delete & Clone Floor */}
          {(overview?.floors ?? []).length > 0 ? (
            <Card style={styles.card}>
              <ThemedText type="heading">Danh sách tầng theo tòa nhà ({overview?.floors.length ?? 0} tầng)</ThemedText>
              {(overview?.floors ?? []).map((fl) => {
                const bld = buildings.find((b) => b.id === fl.building_id);
                const st = resolveFloorStatus(fl);
                const badge = ENTITY_STATUS_LABEL[st];
                return (
                  <View key={fl.id} style={[styles.listRow, { borderColor: theme.borderSubtle, flexDirection: 'column', alignItems: 'stretch' }]}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex}>
                        <ThemedText type="smallBold">
                          {fl.name} ({fl.code || fl.floor_number}) · {bld?.name ?? 'Không rõ tòa nhà'}
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          Kích thước: {fl.width_meters}m × {fl.height_meters}m · Thứ tự: {fl.sort_order} · Tỷ lệ: {fl.pixels_per_meter ?? 20} px/m
                        </ThemedText>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                        <ThemedText type="caption" style={{ color: badge.color, fontWeight: '700' }}>
                          {badge.label}
                        </ThemedText>
                      </View>
                    </View>
                    <View style={styles.chipRow}>
                      <Button
                        title="Sửa tầng"
                        icon="create-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => openEditFloorModal(fl)}
                      />
                      <Button
                        title="Nhân bản tầng"
                        icon="copy-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => handleOpenCloneFloor(fl)}
                      />
                      {st === 'active' ? (
                        <Button
                          title="Tạm ngưng"
                          size="sm"
                          variant="secondary"
                          loading={busyKey === `floor:${fl.id}:inactive`}
                          onPress={async () => {
                            if (!user) return;
                            const key = `floor:${fl.id}:inactive`;
                            if (busyKey === key) return;
                            setBusyKey(key);
                            try {
                              const r = await setFloorStatusMut.run(user.id, fl.id, 'inactive', 'Tạm ngưng tầng');
                              if (r.ok) {
                                reloadOverview();
                                reloadBundle();
                                toast({ tone: 'success', title: `Đã tạm ngưng ${fl.name}` });
                              } else {
                                toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                              }
                            } finally {
                              setBusyKey((cur) => (cur === key ? null : cur));
                            }
                          }}
                        />
                      ) : (
                        <Button
                          title={st === 'archived' ? 'Khôi phục' : 'Kích hoạt'}
                          size="sm"
                          variant="secondary"
                          loading={busyKey === `floor:${fl.id}:active`}
                          onPress={async () => {
                            if (!user) return;
                            const key = `floor:${fl.id}:active`;
                            if (busyKey === key) return;
                            setBusyKey(key);
                            try {
                              const r = await setFloorStatusMut.run(user.id, fl.id, 'active', 'Kích hoạt lại tầng');
                              if (r.ok) {
                                reloadOverview();
                                reloadBundle();
                                toast({ tone: 'success', title: `Đã kích hoạt lại ${fl.name}` });
                              } else {
                                toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                              }
                            } finally {
                              setBusyKey((cur) => (cur === key ? null : cur));
                            }
                          }}
                        />
                      )}
                      {st !== 'archived' ? (
                        <Button
                          title="Lưu trữ"
                          size="sm"
                          variant="secondary"
                          loading={busyKey === `floor:${fl.id}:archived`}
                          onPress={async () => {
                            if (!user) return;
                            const key = `floor:${fl.id}:archived`;
                            if (busyKey === key) return;
                            setBusyKey(key);
                            try {
                              const r = await setFloorStatusMut.run(user.id, fl.id, 'archived', 'Lưu trữ tầng');
                              if (r.ok) {
                                reloadOverview();
                                reloadBundle();
                                toast({ tone: 'success', title: `Đã lưu trữ ${fl.name}` });
                              } else {
                                toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                              }
                            } finally {
                              setBusyKey((cur) => (cur === key ? null : cur));
                            }
                          }}
                        />
                      ) : null}
                      <Button
                        title="Xóa"
                        size="sm"
                        variant="danger"
                        onPress={async () => {
                          if (!user) return;
                          setFloorDeleteTarget(fl);
                          setFloorDeleteDeps(null);
                          setFloorDeleteReason('');
                          const dep = await checkFloorDepsMut.run(user.id, fl.id);
                          if (dep.ok) setFloorDeleteDeps(dep.value);
                          else {
                            toast({ tone: 'error', ...ERROR_MESSAGE[dep.code] });
                            setFloorDeleteTarget(null);
                          }
                        }}
                      />
                    </View>
                  </View>
                );
              })}
            </Card>
          ) : null}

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
              <Button
                title="Tải ảnh sơ đồ từ máy lên Supabase Storage"
                icon="cloud-upload-outline"
                variant="secondary"
                loading={uploadFloorplanMut.busy}
                onPress={async () => {
                  if (!user || !currentFloor) return;
                  try {
                    const base64 = await pickFloorplanImage();
                    if (!base64) return;
                    const up = await uploadFloorplanMut.run(user.id, selectedBranchId, currentFloor.id, base64, 'image/jpeg');
                    if (!up.ok) {
                      toast({ tone: 'error', ...ERROR_MESSAGE[up.code] });
                      return;
                    }
                    setRefImageUri(up.value);
                    toast({
                      tone: 'success',
                      title: 'Đã tải ảnh sơ đồ lên Supabase Storage',
                      description: 'Nhấn "Lưu lớp nền tham chiếu" để áp dụng cho tầng này.',
                    });
                  } catch {
                    toast({ tone: 'error', title: 'Không thể đọc ảnh từ thiết bị' });
                  }
                }}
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

          {buildings.length > 0 ? (
            <Card style={styles.card}>
              <ThemedText type="heading">Danh sách tòa nhà ({buildings.length} tòa · {overview?.floors.length ?? 0} tầng)</ThemedText>
              {buildings.map((b) => {
                const bSt = resolveBuildingStatus(b);
                const next = bSt === 'active' ? 'inactive' : 'active';
                const bFloors = (overview?.floors ?? []).filter((f) => f.building_id === b.id);
                const bRooms = draftObjects.filter(
                  (o) => o.building_id === b.id && (o.object_type === 'room' || o.object_type === 'doctor_office'),
                );
                const badge = ENTITY_STATUS_LABEL[bSt];
                return (
                  <View key={b.id} style={[styles.listRow, { borderColor: theme.borderSubtle, flexDirection: 'column', alignItems: 'stretch' }]}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex}>
                        <ThemedText type="smallBold">
                          {b.name} ({b.code})
                        </ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          {b.zone_name || 'Chưa gắn khu'} · {bFloors.length} tầng · {bRooms.length} phòng
                        </ThemedText>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                        <ThemedText type="caption" style={{ color: badge.color, fontWeight: '700' }}>
                          {badge.label}
                        </ThemedText>
                      </View>
                    </View>
                    <View style={styles.chipRow}>
                      <Button
                        title="Sửa"
                        icon="create-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => openEditBuildingModal(b)}
                      />
                      <Button
                        title="Quản lý tầng"
                        icon="layers-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          setSelectedBuildingId(b.id);
                          if (bSt === 'active') setFloorTargetBuildingId(b.id);
                          toast({ tone: 'info', title: `Đang chọn ${b.name}`, description: `${bFloors.length} tầng thuộc tòa nhà này.` });
                        }}
                      />
                      <Button
                        title={bSt === 'active' ? 'Tạm ngừng' : bSt === 'archived' || bSt === 'deleted' ? 'Khôi phục' : 'Kích hoạt'}
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `bld:${b.id}`}
                        onPress={async () => {
                          if (!user) return;
                          const key = `bld:${b.id}`;
                          if (busyKey === key) return;
                          setBusyKey(key);
                          try {
                            const res = await setBuildingStatusMut.run(user.id, b.id, next, next === 'inactive' ? 'Tạm ngừng tòa nhà' : 'Kích hoạt lại tòa nhà');
                            if (res.ok) {
                              reloadOverview();
                              reloadBundle();
                              toast({ tone: 'success', title: next === 'inactive' ? 'Đã tạm ngừng tòa nhà' : 'Đã kích hoạt lại tòa nhà' });
                            } else {
                              toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
                            }
                          } finally {
                            setBusyKey((cur) => (cur === key ? null : cur));
                          }
                        }}
                      />
                      <Button
                        title="Xóa"
                        size="sm"
                        variant="danger"
                        loading={busyKey === `bld-dep:${b.id}`}
                        onPress={async () => {
                          if (!user) return;
                          const key = `bld-dep:${b.id}`;
                          if (busyKey === key) return;
                          setBusyKey(key);
                          setBldDeleteTarget(b);
                          setBldDeleteDeps(null);
                          setBldDeleteReason('');
                          try {
                            const dep = await checkBldDepsMut.run(user.id, b.id);
                            if (dep.ok) setBldDeleteDeps(dep.value);
                            else {
                              toast({ tone: 'error', ...ERROR_MESSAGE[dep.code] });
                              setBldDeleteTarget(null);
                            }
                          } finally {
                            setBusyKey((cur) => (cur === key ? null : cur));
                          }
                        }}
                      />
                    </View>
                  </View>
                );
              })}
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
                    loading={busyKey === `edge:${edge.id}`}
                    onPress={async () => {
                      const key = `edge:${edge.id}`;
                      if (busyKey === key) return;
                      setBusyKey(key);
                      try {
                        await handleToggleEdgeLive(edge);
                      } finally {
                        setBusyKey((cur) => (cur === key ? null : cur));
                      }
                    }}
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

          {user && selectedBranchId ? (
            <AdminLocationQrPanel adminId={user.id} branchId={selectedBranchId} bundle={loadedBundle} />
          ) : null}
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
              const hasPublished = overview.versions.some((v) => v.status === 'published');
              return (
                <View key={ver.id} style={[styles.listRow, { borderColor: theme.borderSubtle, flexDirection: 'column', alignItems: 'stretch' }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        v{ver.version_number} · {ver.title}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        Trạng thái: {badge.label} · Cập nhật: {fmtDateTime(ver.updated_at)}
                      </ThemedText>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <ThemedText type="caption" style={{ color: badge.color, fontWeight: '700' }}>
                        {badge.label}
                      </ThemedText>
                    </View>
                  </View>
                  <View style={styles.chipRow}>
                    <Button
                      title={ver.status === 'archived' ? 'Xem' : 'Sửa'}
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        requestEditorChange(() => { setSelectedVersionId(ver.id); setTab('editor'); });
                      }}
                    />
                    <Button
                      title="Nhân bản"
                      size="sm"
                      variant="secondary"
                      loading={busyKey === `ver-clone:${ver.id}`}
                      onPress={async () => {
                        if (!user) return;
                        const key = `ver-clone:${ver.id}`;
                        if (busyKey === key) return;
                        setBusyKey(key);
                        try {
                          const r = await restoreAsNewMut.run(user.id, ver.id, { publishImmediately: false });
                          if (r.ok) {
                            setSelectedVersionId(r.value.bundle.version.id);
                            setTab('editor');
                            reloadOverview();
                            toast({ tone: 'success', title: `Đã nhân bản thành v${r.value.bundle.version.version_number}` });
                          } else {
                            toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                          }
                        } finally {
                          setBusyKey((cur) => (cur === key ? null : cur));
                        }
                      }}
                    />
                    {ver.status !== 'published' && hasPublished ? (
                      <Button
                        title="So sánh"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `ver-diff:${ver.id}`}
                        onPress={() => void handleCompareWithPublished(ver.id)}
                      />
                    ) : null}
                    {ver.status === 'published' ? (
                      <Button
                        title="Thu hồi"
                        size="sm"
                        variant="danger"
                        loading={busyKey === `ver-unpub:${ver.id}`}
                        onPress={() => setUnpublishTarget({ id: ver.id, versionNumber: ver.version_number, title: ver.title })}
                      />
                    ) : null}
                    {ver.status === 'archived' ? (
                      <Button
                        title="Khôi phục"
                        size="sm"
                        loading={busyKey === `ver-rollback:${ver.id}`}
                        onPress={() => setRollbackTarget({ id: ver.id, versionNumber: ver.version_number, title: ver.title })}
                      />
                    ) : null}
                    {ver.status !== 'published' ? (
                      <Button
                        title="Xóa"
                        size="sm"
                        variant="danger"
                        loading={busyKey === `ver-del:${ver.id}`}
                        onPress={() => setDeleteVersionTarget({ id: ver.id, versionNumber: ver.version_number, title: ver.title })}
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

      <ConfirmDialog
        open={pendingEditorAction !== null}
        title="Bản vẽ có thay đổi chưa lưu"
        message="Chuyển sang bản đồ khác sẽ bỏ các thay đổi đang vẽ. Chọn Hủy để quay lại và lưu bản vẽ trước."
        confirmLabel="Bỏ thay đổi và chuyển"
        cancelLabel="Hủy"
        tone="danger"
        onClose={() => setPendingEditorAction(null)}
        onConfirm={() => { const action = pendingEditorAction; setPendingEditorAction(null); action?.(); }}
      />
      {/* Publish Confirmation Dialog (Admin must explicitly confirm before publishing!) */}
      <ConfirmDialog
        open={confirmPublishOpen}
        title="Xác nhận xuất bản bản đồ chính thức?"
        message={`Phiên bản v${loadedBundle?.version.version_number ?? ''} (${loadedBundle?.version.title ?? ''}) sẽ trở thành bản đồ công khai cho Bệnh nhân và Bác sĩ. Phiên bản đang xuất bản trước đó sẽ được lưu trữ an toàn để có thể khôi phục.`}
        confirmLabel="Xác nhận xuất bản"
        cancelLabel="Hủy"
        tone="primary"
        loading={publishMut.busy}
        onClose={() => setConfirmPublishOpen(false)}
        onConfirm={() => void handlePublish()}
      />

      {/* Unpublish / Revoke Published Version Confirmation */}
      <ConfirmDialog
        open={unpublishTarget !== null}
        title="Thu hồi phiên bản bản đồ chính thức?"
        message={`Phiên bản v${unpublishTarget?.versionNumber ?? ''} (${unpublishTarget?.title ?? ''}) sẽ được chuyển sang trạng thái lưu trữ và không còn hiển thị cho Bệnh nhân cho đến khi xuất bản phiên bản mới.`}
        confirmLabel="Xác nhận thu hồi"
        cancelLabel="Hủy"
        tone="danger"
        loading={unpublishTarget !== null && busyKey === `ver-unpub:${unpublishTarget.id}`}
        onClose={() => setUnpublishTarget(null)}
        onConfirm={async () => {
          if (!user || !unpublishTarget) return;
          const target = unpublishTarget;
          const key = `ver-unpub:${target.id}`;
          setBusyKey(key);
          try {
            const res = await unpublishMut.run(user.id, target.id, 'Admin thu hồi bản đồ chính thức');
            if (res.ok) {
              setUnpublishTarget(null);
              reloadOverview();
              reloadBundle();
              toast({ tone: 'info', title: `Đã thu hồi phiên bản v${target.versionNumber}` });
            } else {
              toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
            }
          } finally {
            setBusyKey((cur) => (cur === key ? null : cur));
          }
        }}
      />

      {/* Rollback Archived Version Confirmation */}
      <ConfirmDialog
        open={rollbackTarget !== null}
        title="Khôi phục & xuất bản lại phiên bản cũ?"
        message={`Phiên bản v${rollbackTarget?.versionNumber ?? ''} (${rollbackTarget?.title ?? ''}) sẽ thay thế bản đồ chính thức hiện tại sau khi vượt qua kiểm tra hợp lệ.`}
        confirmLabel="Khôi phục phiên bản"
        cancelLabel="Hủy"
        tone="primary"
        loading={rollbackTarget !== null && busyKey === `ver-rollback:${rollbackTarget.id}`}
        onClose={() => setRollbackTarget(null)}
        onConfirm={async () => {
          if (!rollbackTarget) return;
          const target = rollbackTarget;
          const key = `ver-rollback:${target.id}`;
          setBusyKey(key);
          try {
            await handleRollback(target.id);
            setRollbackTarget(null);
          } finally {
            setBusyKey((cur) => (cur === key ? null : cur));
          }
        }}
      />

      {/* Delete Draft / Archived Version Confirmation */}
      <ConfirmDialog
        open={deleteVersionTarget !== null}
        title="Xóa phiên bản bản đồ?"
        message={`Xóa phiên bản v${deleteVersionTarget?.versionNumber ?? ''} (${deleteVersionTarget?.title ?? ''}). Các mã QR còn gắn với phiên bản này sẽ được thu hồi và các phân công còn dùng phòng của phiên bản này sẽ được gỡ. Bản đồ đang công bố cần được thu hồi trước khi xóa.`}
        confirmLabel="Xác nhận xóa"
        cancelLabel="Hủy"
        tone="danger"
        loading={deleteVersionTarget !== null && busyKey === `ver-del:${deleteVersionTarget.id}`}
        onClose={() => setDeleteVersionTarget(null)}
        onConfirm={async () => {
          if (!user || !deleteVersionTarget) return;
          const target = deleteVersionTarget;
          const key = `ver-del:${target.id}`;
          setBusyKey(key);
          try {
            const res = await deleteVersionMut.run(user.id, target.id, 'Admin xóa phiên bản bản đồ', { revokeQrs: true });
            if (res.ok) {
              if (selectedVersionId === target.id) setSelectedVersionId(undefined);
              setDeleteVersionTarget(null);
              reloadOverview();
              toast({ tone: 'success', title: `Đã xóa phiên bản v${target.versionNumber}` });
            } else {
              toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
            }
          } finally {
            setBusyKey((cur) => (cur === key ? null : cur));
          }
        }}
      />

      {/* Edit Building Modal */}
      <Modal visible={editBldTarget !== null} transparent animationType="fade" onRequestClose={() => setEditBldTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditBldTarget(null)} accessibilityLabel="Đóng" />
          <Card style={styles.modalCard}>
            <ThemedText type="heading">Chỉnh sửa Tòa nhà</ThemedText>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Mã tòa nhà *" value={editBldCode} onChangeText={setEditBldCode} />
              </View>
              <View style={styles.flex}>
                <TextField label="Thứ tự hiển thị" value={editBldSort} onChangeText={setEditBldSort} keyboardType="number-pad" />
              </View>
            </View>
            <TextField label="Tên tòa nhà *" value={editBldName} onChangeText={setEditBldName} />
            <TextField label="Khu vực" value={editBldZone} onChangeText={setEditBldZone} placeholder="VD: Khu Đông" />
            <View style={styles.chipRow}>
              <Button title="Lưu tòa nhà" loading={saveBuildingMut.busy} onPress={() => void handleSaveEditedBuilding()} />
              <Button title="Hủy" variant="ghost" onPress={() => setEditBldTarget(null)} />
            </View>
          </Card>
        </View>
      </Modal>

      {/* Safe Building Delete Modal */}
      <Modal visible={bldDeleteTarget !== null} transparent animationType="fade" onRequestClose={() => setBldDeleteTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setBldDeleteTarget(null)} accessibilityLabel="Đóng" />
          <Card style={styles.modalCard}>
            <ThemedText type="heading">Xóa Tòa nhà: {bldDeleteTarget?.name}</ThemedText>
            {!bldDeleteDeps ? (
              <ThemedText type="small" themeColor="textSecondary">Đang kiểm tra dữ liệu liên quan…</ThemedText>
            ) : (
              <>
                <Notice tone={bldDeleteDeps.canHardDelete ? 'info' : 'warning'}>
                  {bldDeleteDeps.canHardDelete
                    ? 'Tòa nhà chưa có tầng, phòng, bác sĩ hay mã QR liên kết. Có thể xóa vĩnh viễn an toàn.'
                    : `Tòa nhà đang có dữ liệu liên quan: ${bldDeleteDeps.floors} tầng, ${bldDeleteDeps.rooms} phòng, ${bldDeleteDeps.nodes} điểm định tuyến, ${bldDeleteDeps.edges} lối đi, ${bldDeleteDeps.qrs} QR, ${bldDeleteDeps.doctors} bác sĩ, ${bldDeleteDeps.appointments} lịch hẹn. Không thể xóa cứng để tránh mất dữ liệu dây chuyền.`}
                </Notice>
                {!bldDeleteDeps.canHardDelete ? (
                  <TextField
                    label="Lý do ngừng hoạt động / xóa mềm *"
                    value={bldDeleteReason}
                    onChangeText={setBldDeleteReason}
                    placeholder="VD: Đóng cửa cải tạo tòa nhà"
                  />
                ) : null}
                <View style={styles.chipRow}>
                  {bldDeleteDeps.canHardDelete ? (
                    <Button
                      title="Xóa vĩnh viễn"
                      variant="danger"
                      loading={deleteBldMut.busy}
                      onPress={() => void handleConfirmDeleteBuilding('hard')}
                    />
                  ) : (
                    <Button
                      title="Xác nhận xóa mềm (Ngừng hoạt động)"
                      variant="danger"
                      loading={deleteBldMut.busy}
                      onPress={() => void handleConfirmDeleteBuilding('soft')}
                    />
                  )}
                  <Button title="Hủy" variant="ghost" onPress={() => setBldDeleteTarget(null)} />
                </View>
              </>
            )}
          </Card>
        </View>
      </Modal>

      {/* Version Diff Comparison Modal */}
      <Modal visible={diffSummary !== null} transparent animationType="fade" onRequestClose={() => setDiffSummary(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDiffSummary(null)} accessibilityLabel="Đóng" />
          <Card style={styles.modalCard}>
            <ThemedText type="heading">
              So sánh v{diffSummary?.targetVersionNumber} với bản chính thức v{diffSummary?.baseVersionNumber}
            </ThemedText>
            {diffSummary ? (
              <View style={{ gap: Spacing.xs }}>
                <ThemedText type="smallBold" themeColor="success">
                  + Thêm mới ({diffSummary.addedObjects.length}):{' '}
                  {diffSummary.addedObjects.length > 0
                    ? diffSummary.addedObjects.slice(0, 8).map((o) => o.code || o.name).join(', ')
                    : 'Không có'}
                </ThemedText>
                <ThemedText type="smallBold" themeColor="danger">
                  - Đã xóa ({diffSummary.removedObjects.length}):{' '}
                  {diffSummary.removedObjects.length > 0
                    ? diffSummary.removedObjects.slice(0, 8).map((o) => o.code || o.name).join(', ')
                    : 'Không có'}
                </ThemedText>
                <ThemedText type="smallBold" themeColor="primary">
                  ~ Thay đổi ({diffSummary.modifiedObjects.length}):
                </ThemedText>
                {diffSummary.modifiedObjects.slice(0, 8).map((m, idx) => (
                  <ThemedText key={idx} type="caption" themeColor="textSecondary">
                    • {m.code || m.name}: {m.changes.join('; ')}
                  </ThemedText>
                ))}
                <ThemedText type="caption" themeColor="textSecondary">
                  Chênh lệch điểm định tuyến: {diffSummary.nodeDelta >= 0 ? `+${diffSummary.nodeDelta}` : diffSummary.nodeDelta} · Chênh lệch lối đi:{' '}
                  {diffSummary.edgeDelta >= 0 ? `+${diffSummary.edgeDelta}` : diffSummary.edgeDelta}
                </ThemedText>
              </View>
            ) : null}
            <Button title="Đóng" variant="secondary" onPress={() => setDiffSummary(null)} />
          </Card>
        </View>
      </Modal>

      {/* JSON Export / Import Modal */}
      <Modal visible={jsonModalOpen} transparent animationType="fade" onRequestClose={() => setJsonModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setJsonModalOpen(false)} accessibilityLabel="Đóng" />
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ThemedText type="heading">Sao lưu & Nhập bản đồ (JSON có phiên bản)</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Sao chép dữ liệu JSON bên dưới để sao lưu, hoặc dán JSON hợp lệ để nhập vào bản nháp hiện tại (hệ thống kiểm tra cấu trúc và liên kết trước khi nhập).
            </ThemedText>
            <TextField label="Nội dung JSON bản đồ" value={jsonText} onChangeText={setJsonText} multiline />
            <View style={styles.chipRow}>
              {isEditable && loadedBundle ? (
                <Button
                  title="Nhập vào bản nháp"
                  size="sm"
                  loading={importJsonMut.busy}
                  onPress={async () => {
                    if (!user) return;
                    const res = await importJsonMut.run(user.id, loadedBundle.version.id, jsonText);
                    if (res.ok) {
                      setJsonModalOpen(false);
                      reloadBundle();
                      toast({ tone: 'success', title: 'Đã nhập bản đồ từ JSON thành công' });
                    } else {
                      toast({ tone: 'error', title: 'Dữ liệu JSON không hợp lệ', description: 'Kiểm tra lại cấu trúc, phiên bản schema và các tầng liên kết.' });
                    }
                  }}
                />
              ) : null}
              <Button title="Đóng" size="sm" variant="secondary" onPress={() => setJsonModalOpen(false)} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Edit Floor Modal */}
      <Modal visible={editFloorTarget !== null} transparent animationType="fade" onRequestClose={() => setEditFloorTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditFloorTarget(null)} accessibilityLabel="Đóng" />
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ThemedText type="heading">Chỉnh sửa cấu hình tầng</ThemedText>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Mã tầng *" value={editFloorCode} onChangeText={setEditFloorCode} autoCapitalize="characters" />
              </View>
              <View style={styles.flex}>
                <TextField label="Số thứ tự tầng *" value={editFloorNum} onChangeText={setEditFloorNum} keyboardType="numbers-and-punctuation" />
              </View>
            </View>
            <TextField label="Tên tầng *" value={editFloorName} onChangeText={setEditFloorName} />
            <TextField label="Mô tả tầng" value={editFloorDesc} onChangeText={setEditFloorDesc} />
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Chiều dài (m) *" value={editFloorW} onChangeText={setEditFloorW} keyboardType="decimal-pad" />
              </View>
              <View style={styles.flex}>
                <TextField label="Chiều rộng (m) *" value={editFloorH} onChangeText={setEditFloorH} keyboardType="decimal-pad" />
              </View>
            </View>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Thứ tự hiển thị" value={editFloorSort} onChangeText={setEditFloorSort} keyboardType="numbers-and-punctuation" />
              </View>
              <View style={styles.flex}>
                <TextField label="Tỷ lệ (px/m)" value={editFloorPpm} onChangeText={setEditFloorPpm} keyboardType="decimal-pad" />
              </View>
              <View style={styles.flex}>
                <TextField label="Lưới (m)" value={editFloorGrid} onChangeText={setEditFloorGrid} keyboardType="decimal-pad" />
              </View>
            </View>
            <View style={styles.chipRow}>
              <Button title="Lưu thay đổi" size="sm" loading={saveFloorMut.busy} onPress={() => void handleSaveEditedFloor()} />
              <Button title="Hủy" size="sm" variant="secondary" onPress={() => setEditFloorTarget(null)} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Safe Floor Delete Modal */}
      <Modal visible={floorDeleteTarget !== null} transparent animationType="fade" onRequestClose={() => setFloorDeleteTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFloorDeleteTarget(null)} accessibilityLabel="Đóng" />
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ThemedText type="heading">Kiểm tra phụ thuộc trước khi xóa tầng</ThemedText>
            <ThemedText type="smallBold">{floorDeleteTarget?.name}</ThemedText>
            {floorDeleteDeps ? (
              <>
                <ThemedText type="caption">
                  • Phòng: {floorDeleteDeps.rooms} · Tổng đối tượng: {floorDeleteDeps.objects} · Nodes: {floorDeleteDeps.nodes} · Edges: {floorDeleteDeps.edges} · QR: {floorDeleteDeps.qrs} · Bác sĩ: {floorDeleteDeps.doctors} · Lịch hẹn: {floorDeleteDeps.appointments}
                </ThemedText>
                {!floorDeleteDeps.canHardDelete ? (
                  <Notice tone="warning">Tầng đang có dữ liệu phụ thuộc — không xóa cứng. Nên Tạm ngưng, Lưu trữ hoặc Xóa mềm.</Notice>
                ) : (
                  <Notice tone="info">Tầng trống, đủ điều kiện xóa vĩnh viễn.</Notice>
                )}
                <TextField
                  label="Lý do xử lý"
                  value={floorDeleteReason}
                  onChangeText={setFloorDeleteReason}
                  placeholder="Nhập lý do kiểm toán…"
                />
                <View style={styles.chipRow}>
                  {floorDeleteTarget ? (
                    <>
                      <Button
                        title="Tạm ngưng"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `floor:${floorDeleteTarget.id}:inactive`}
                        onPress={async () => {
                          if (!user) return;
                          const key = `floor:${floorDeleteTarget.id}:inactive`;
                          setBusyKey(key);
                          try {
                            const r = await setFloorStatusMut.run(user.id, floorDeleteTarget.id, 'inactive', floorDeleteReason.trim() || 'Tạm ngưng tầng');
                            if (r.ok) {
                              setFloorDeleteTarget(null);
                              reloadOverview();
                              reloadBundle();
                              toast({ tone: 'success', title: 'Đã tạm ngưng tầng' });
                            } else {
                              toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                            }
                          } finally {
                            setBusyKey((cur) => (cur === key ? null : cur));
                          }
                        }}
                      />
                      <Button
                        title="Lưu trữ"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `floor:${floorDeleteTarget.id}:archived`}
                        onPress={async () => {
                          if (!user) return;
                          const key = `floor:${floorDeleteTarget.id}:archived`;
                          setBusyKey(key);
                          try {
                            const r = await setFloorStatusMut.run(user.id, floorDeleteTarget.id, 'archived', floorDeleteReason.trim() || 'Lưu trữ tầng');
                            if (r.ok) {
                              setFloorDeleteTarget(null);
                              reloadOverview();
                              reloadBundle();
                              toast({ tone: 'success', title: 'Đã lưu trữ tầng' });
                            } else {
                              toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                            }
                          } finally {
                            setBusyKey((cur) => (cur === key ? null : cur));
                          }
                        }}
                      />
                    </>
                  ) : null}
                  <Button
                    title="Xóa mềm"
                    size="sm"
                    variant="secondary"
                    loading={floorDeleteTarget ? busyKey === `floor-del:${floorDeleteTarget.id}:soft` : false}
                    onPress={async () => {
                      if (!user || !floorDeleteTarget) return;
                      const key = `floor-del:${floorDeleteTarget.id}:soft`;
                      setBusyKey(key);
                      try {
                        const r = await deleteFloorMut.run(user.id, floorDeleteTarget.id, 'soft', floorDeleteReason.trim() || 'Xóa mềm tầng');
                        if (r.ok) {
                          setFloorDeleteTarget(null);
                          reloadOverview();
                          reloadBundle();
                          toast({ tone: 'success', title: 'Đã xóa mềm tầng' });
                        } else {
                          toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                        }
                      } finally {
                        setBusyKey((cur) => (cur === key ? null : cur));
                      }
                    }}
                  />
                  {floorDeleteDeps.canHardDelete ? (
                    <Button
                      title="Xóa vĩnh viễn"
                      size="sm"
                      variant="danger"
                      loading={floorDeleteTarget ? busyKey === `floor-del:${floorDeleteTarget.id}:hard` : false}
                      onPress={async () => {
                        if (!user || !floorDeleteTarget) return;
                        const key = `floor-del:${floorDeleteTarget.id}:hard`;
                        setBusyKey(key);
                        try {
                          const r = await deleteFloorMut.run(user.id, floorDeleteTarget.id, 'hard', floorDeleteReason.trim() || 'Xóa vĩnh viễn tầng trống');
                          if (r.ok) {
                            setFloorDeleteTarget(null);
                            reloadOverview();
                            reloadBundle();
                            toast({ tone: 'success', title: 'Đã xóa vĩnh viễn tầng' });
                          } else {
                            toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
                          }
                        } finally {
                          setBusyKey((cur) => (cur === key ? null : cur));
                        }
                      }}
                    />
                  ) : null}
                  <Button title="Đóng" size="sm" variant="secondary" onPress={() => setFloorDeleteTarget(null)} />
                </View>
              </>
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">Đang kiểm tra phụ thuộc…</ThemedText>
            )}
          </View>
        </View>
      </Modal>

      {/* Clone Floor Modal */}
      <Modal visible={cloneSourceFloor !== null} transparent animationType="fade" onRequestClose={() => setCloneSourceFloor(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setCloneSourceFloor(null)} accessibilityLabel="Đóng" />
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ThemedText type="heading">Nhân bản tầng: {cloneSourceFloor?.name}</ThemedText>
            <Notice tone="info">
              Sao chép cấu hình tầng, kích thước và các đối tượng vẽ trong bản nháp. KHÔNG sao chép ID, mã QR, bác sĩ phân công hay lịch hẹn.
            </Notice>
            <ThemedText type="smallBold">Chọn tòa nhà đích *</ThemedText>
            <View style={styles.chipRow}>
              {buildings.map((b) => (
                <Pressable
                  key={b.id}
                  accessibilityRole="button"
                  onPress={() => setCloneTargetBldId(b.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: cloneTargetBldId === b.id ? theme.primary : theme.backgroundElement,
                      borderColor: theme.border,
                    },
                  ]}>
                  <ThemedText type="caption" style={{ color: cloneTargetBldId === b.id ? '#FFFFFF' : theme.text }}>
                    {b.name} ({b.code})
                  </ThemedText>
                </Pressable>
              ))}
            </View>
            <View style={styles.grid2}>
              <View style={styles.flex}>
                <TextField label="Mã tầng mới *" value={cloneCode} onChangeText={setCloneCode} autoCapitalize="characters" />
              </View>
              <View style={styles.flex}>
                <TextField label="Số thứ tự tầng *" value={cloneNum} onChangeText={setCloneNum} keyboardType="numbers-and-punctuation" />
              </View>
            </View>
            <TextField label="Tên tầng mới *" value={cloneName} onChangeText={setCloneName} />
            <View style={styles.chipRow}>
              <Button
                title="Xác nhận nhân bản"
                size="sm"
                loading={cloneFloorMut.busy}
                disabled={!cloneTargetBldId || !cloneCode.trim() || !cloneName.trim()}
                onPress={() => void handleConfirmCloneFloor()}
              />
              <Button title="Hủy" size="sm" variant="secondary" onPress={() => setCloneSourceFloor(null)} />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  card: { gap: Spacing.md },
  studioRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  studioColumn: { flexDirection: 'column' },
  leftPanel: { width: 244, flexShrink: 0 },
  centerPanel: { flex: 1, minWidth: 0, gap: Spacing.md },
  rightPanel: { width: 316, flexShrink: 0, gap: Spacing.md },
  fullPanel: { width: '100%', gap: Spacing.md },
  statusBar: { paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md },
  chipCompact: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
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
  calBox: {
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: Spacing.sm,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  modalCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.md,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
});
