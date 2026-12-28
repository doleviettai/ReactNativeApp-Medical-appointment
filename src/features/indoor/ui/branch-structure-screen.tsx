import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { physicalRoomKey, samePhysicalRoom, type BranchRoom } from '@/core/domain/indoor-room-catalog';
import { suggestRoomPlacement } from '@/core/domain/indoor-scope';
import { searchText } from '@/core/utils/format';
import type { IndoorBuilding, IndoorFloor } from '@/core/domain/indoor-types';
import { useBranchRooms, useDeleteBranchRoom, useSaveBranchRoom, useStructureBranches } from '../hooks/use-branch-rooms';
import { useAdminDeleteBuilding, useAdminDeleteFloor, useAdminIndoorBundle, useAdminIndoorOverview, useAdminSaveBuilding, useAdminSaveFloor } from '../hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';
import { useIndoorBranchSelection } from '../hooks/use-indoor-selection';
import { FloorPlan2D } from './floor-plan-2d';

type Kind = 'building' | 'floor' | 'room';
type Row = { kind: 'building'; item: IndoorBuilding } | { kind: 'floor'; item: IndoorFloor } | { kind: 'room'; item: BranchRoom };
const labels = { building: 'tòa nhà', floor: 'tầng', room: 'phòng' };

export default function BranchStructureScreen() {
  const { user } = useSession();
  const toast = useToast();
  const params = useLocalSearchParams<{ branchId?: string; buildingId?: string; floorId?: string }>();
  const contentStyle = useListContentStyle();
  const branches = useStructureBranches();
  const { branchId: pickedBranch, selectBranch } = useIndoorBranchSelection(user?.id, params.branchId);
  const setPickedBranch = (id: string) => { void selectBranch(id)?.catch(() => toast({ tone: 'error', title: 'Không lưu được cơ sở đang xem' })); };
  const branchId = branches.data?.some((b) => b.id === pickedBranch) ? pickedBranch : branches.data?.[0]?.id || '';
  const overview = useAdminIndoorOverview(user?.id, branchId);
  const rooms = useBranchRooms(user?.id, branchId);
  const [kind, setKind] = useState<Kind>(params.floorId ? 'room' : 'building');
  const [query, setQuery] = useState('');
  const [manualPosition, setManualPosition] = useState(false);
  const [placementAvailable, setPlacementAvailable] = useState(true);
  const [pickedBuilding, setPickedBuilding] = useState(params.buildingId ?? '');
  const buildings = overview.data?.buildings ?? [];
  const buildingId = buildings.some((b) => b.id === pickedBuilding) ? pickedBuilding : buildings[0]?.id ?? '';
  const floors = (overview.data?.floors ?? []).filter((f) => f.building_id === buildingId);
  const [pickedFloor, setPickedFloor] = useState(params.floorId ?? '');
  const floorId = floors.some((f) => f.id === pickedFloor) ? pickedFloor : floors[0]?.id ?? '';
  const floor = floors.find((f) => f.id === floorId);
  const version = overview.data?.versions.find((v) => v.status === 'published') ?? overview.data?.versions[0];
  const drawing = useAdminIndoorBundle(user?.id, version?.id);
  const [form, setForm] = useState<{ kind: Kind; row?: Row } | null>(null);
  const [draft, setDraft] = useState({ code: '', name: '', department: '', x: '0', y: '0', width: '4', height: '4', number: '1', zone: '', status: 'active' });
  const [remove, setRemove] = useState<Row | null>(null);
  const [problem, setProblem] = useState('');
  const saveBuilding = useAdminSaveBuilding(), saveFloor = useAdminSaveFloor(), saveRoom = useSaveBranchRoom();
  const deleteBuilding = useAdminDeleteBuilding(), deleteFloor = useAdminDeleteFloor(), deleteRoom = useDeleteBranchRoom();
  const busy = saveBuilding.busy || saveFloor.busy || saveRoom.busy || deleteBuilding.busy || deleteFloor.busy || deleteRoom.busy;
  const allRows: Row[] = kind === 'building' ? buildings.map((item) => ({ kind: 'building', item })) :
    kind === 'floor' ? floors.map((item) => ({ kind: 'floor', item })) :
      (rooms.data ?? []).filter((r) => r.floor_id === floorId).map((item) => ({ kind: 'room', item }));
  const rows = allRows.filter((row) => searchText(row.item.code + ' ' + row.item.name + ' ' + (row.kind === 'room' ? row.item.department : row.kind === 'building' ? row.item.zone_name : '')).includes(searchText(query)));
  const selectedBuilding = buildings.find((b) => b.id === buildingId);
  const targetActive = selectedBuilding?.is_active && (!selectedBuilding.status || selectedBuilding.status === 'active') && floor?.is_active && (!floor.status || floor.status === 'active');
  const openMap = (room?: BranchRoom) => router.push({ pathname: '/admin/indoor-maps', params: { branchId, buildingId: room?.building_id ?? buildingId, floorId: room?.floor_id ?? floorId, ...(room ? { objectId: room.id, roomKey: physicalRoomKey(room) } : {}) } });
  const error = branches.error || overview.error || rooms.error;
  const loading = !overview.data || (kind === 'room' && !rooms.data);
  function openForm(row?: Row) {
    setProblem('');
    setManualPosition(false);
    const placement = !row && kind === 'room' && floor ? suggestRoomPlacement(floor, drawing.data?.objects ?? rooms.data ?? [], Math.min(4,floor.width_meters), Math.min(4,floor.height_meters)) : null;
    setPlacementAvailable(!!placement);
    if (!row && kind === 'room' && !placement) setManualPosition(true);
    const item = row?.item;
    setDraft({ code: item?.code ?? '', name: item?.name ?? '', department: row?.kind === 'room' ? row.item.department : '',
      x: row?.kind === 'room' ? String(row.item.x) : String(placement?.x ?? 0), y: row?.kind === 'room' ? String(row.item.y) : String(placement?.y ?? 0),
      width: row?.kind === 'room' ? String(row.item.width) : row?.kind === 'floor' ? String(row.item.width_meters) : String(placement?.width ?? 4),
      height: row?.kind === 'room' ? String(row.item.height) : row?.kind === 'floor' ? String(row.item.height_meters) : String(placement?.height ?? 4),
      number: row?.kind === 'floor' ? String(row.item.floor_number) : String(floors.length + 1),
      zone: row?.kind === 'building' ? row.item.zone_name : '', status: item?.is_active === false || (row?.kind !== 'room' && row?.item.status && row.item.status !== 'active') ? 'inactive' : 'active' });
    if (!row && kind === 'floor') setDraft((d) => ({ ...d, width: '40', height: '24' }));
    setForm({ kind: row?.kind ?? kind, row });
  }
  async function commit() {
    if (!user || !form || busy) return;
    if (!draft.code.trim() || !draft.name.trim()) { setProblem('Nhập đầy đủ mã và tên trước khi lưu.'); return; }
    setProblem('');
    const row = form.row;
    const number = (text: string) => text.trim() ? Number(text.replace(',', '.')) : NaN;
    const result = form.kind === 'building' ? await saveBuilding.run(user.id, {
      ...(row?.kind === 'building' ? row.item : {}), id: row?.item.id, branch_id: branchId, code: draft.code, name: draft.name, zone_name: draft.zone, status: draft.status === 'active' ? 'active' : 'inactive',
    }) : form.kind === 'floor' ? await saveFloor.run(user.id, {
      ...(row?.kind === 'floor' ? row.item : {}), id: row?.item.id, branch_id: branchId, building_id: buildingId, code: draft.code,
      name: draft.name, status: draft.status === 'active' ? 'active' : 'inactive', floor_number: number(draft.number), width_meters: number(draft.width), height_meters: number(draft.height),
    }) : await saveRoom.run(user.id, { id: row?.item.id, branch_id: branchId, building_id: buildingId, floor_id: floorId,
      code: draft.code, name: draft.name, department: draft.department, x: number(draft.x), y: number(draft.y), width: number(draft.width), height: number(draft.height) });
    if (!result.ok) { setProblem(ERROR_MESSAGE[result.code].description ?? ERROR_MESSAGE[result.code].title); return; }
    setForm(null); overview.reload(); rooms.reload(); drawing.reload();
    toast({ tone: 'success', title: 'Đã lưu ' + labels[form.kind], description: 'Danh mục và sơ đồ đã cập nhật cùng dữ liệu.' });
  }
  async function confirmRemove() {
    if (!user || !remove) return;
    const result = remove.kind === 'building' ? await deleteBuilding.run(user.id, remove.item.id, 'soft', 'Xóa từ danh mục chi nhánh') :
      remove.kind === 'floor' ? await deleteFloor.run(user.id, remove.item.id, 'soft', 'Xóa từ danh mục chi nhánh') : await deleteRoom.run(user.id, remove.item.id);
    if (!result.ok) {
      setProblem(result.code === 'IN_USE' ? 'Phòng đang có bác sĩ hoặc phân công hoạt động. Hãy chuyển phân công trước khi xóa.' : ERROR_MESSAGE[result.code].description ?? ERROR_MESSAGE[result.code].title);
      return;
    }
    setRemove(null); overview.reload(); rooms.reload(); drawing.reload();
  }
  const header = <View style={styles.section}>
    <PageHeader title="Tòa nhà, tầng & phòng" subtitle="Chọn cơ sở → tòa nhà → tầng để quản lý phòng và mở đúng vị trí trên sơ đồ" />
    <SelectField label="Chi nhánh" value={branchId} loading={branches.loading} options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
      onChange={(id) => { setPickedBranch(id); setPickedBuilding(''); setPickedFloor(''); setQuery(''); }} />
    <Notice tone="info">Thêm, sửa và xóa ở đây cập nhật các sơ đồ ngay sau khi lưu. Vị trí vẽ và lối đi được thiết lập riêng theo từng phiên bản.</Notice>
    <Segmented value={kind} onChange={(value) => { setKind(value); setQuery(''); }} options={[{ id: 'building', label: 'Tòa nhà', count: buildings.length }, { id: 'floor', label: 'Tầng', count: floors.length }, { id: 'room', label: 'Phòng', count: (rooms.data ?? []).filter((r) => r.floor_id === floorId).length }]} />
    {kind !== 'building' ? <SelectField label="Tòa nhà" value={buildingId} options={buildings.map((b) => ({ value: b.id, label: b.code + ' · ' + b.name }))} onChange={(id) => { setPickedBuilding(id); setPickedFloor(''); }} /> : null}
    {kind === 'room' ? <SelectField label="Tầng" value={floorId} options={floors.map((f) => ({ value: f.id, label: f.name }))} onChange={setPickedFloor} /> : null}
    <TextField label={'Tìm ' + labels[kind]} icon="search-outline" value={query} onChangeText={setQuery} placeholder="Mã, tên hoặc khoa / bộ phận…" />
    {kind !== 'building' && selectedBuilding && (!selectedBuilding.is_active || (selectedBuilding.status && selectedBuilding.status !== 'active')) ? <Notice tone="warning">Tòa nhà này đang ngừng hoạt động nên không hiển thị trên máy bệnh nhân. Chọn Tòa nhà → Sửa → Đang hoạt động để mở lại.</Notice> : null}
    {kind === 'room' && floor && (!floor.is_active || (floor.status && floor.status !== 'active')) ? <Notice tone="warning">Tầng này đang ngừng hoạt động. Mở lại tầng trước khi thêm phòng hoặc sử dụng cho bệnh nhân.</Notice> : null}
    <View style={styles.actions}>
      <Button title={'Thêm ' + labels[kind]} icon="add-outline" disabled={!branchId || (kind === 'floor' && !buildingId) || (kind === 'room' && (!floorId || !targetActive || rooms.loading))} onPress={() => openForm()} />
      <Button title="Mở sơ đồ 2D/3D" variant="secondary" icon="map-outline" onPress={() => openMap()} />
    </View>
    <ThemedText type="small" themeColor="textSecondary">{rows.length} / {allRows.length} {labels[kind]}{kind === 'room' ? ' · ' + selectedBuilding?.name + ' · ' + floor?.name : ''}</ThemedText>
    {error ? <ErrorState onRetry={() => { overview.reload(); rooms.reload(); branches.reload(); }} /> : null}
    {kind === 'room' && floor && drawing.data ? <Card style={styles.section}>
      <ThemedText type="smallBold">Sơ đồ v{drawing.data.version.version_number} · {floor.name}</ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">Chạm vào phòng để sửa thông tin. Chọn “Vị trí trên sơ đồ” trong danh sách để kéo thả và nối lối đi.</ThemedText>
      <FloorPlan2D floor={floor} objects={drawing.data.objects} nodes={drawing.data.nodes} edges={drawing.data.edges} height={280}
        onSelectObject={(object) => { const room = rooms.data?.find((r) => samePhysicalRoom(r,object)); if (room) openForm({ kind: 'room', item: room }); }} />
    </Card> : null}
  </View>;
  if (user?.role !== 'admin') return <Screen><EmptyState title="Không có quyền quản lý" description="Chỉ quản trị viên được thay đổi danh mục." /></Screen>;
  return <Screen>
    <FlatList data={rows} keyExtractor={(row) => row.item.id} contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header} ListEmptyComponent={loading && !error ? <SkeletonList count={3} /> : <EmptyState title={query ? 'Không tìm thấy kết quả' : 'Chưa có ' + labels[kind]} description={query ? 'Thử tên, mã khác hoặc xóa nội dung tìm kiếm.' : 'Dùng nút thêm để tạo mới trong cơ sở này.'} />}
      renderItem={({ item: row }) => <Card style={styles.section}>
        <ThemedText type="smallBold">{row.item.code} · {row.item.name}</ThemedText>
        <ThemedText type="caption" themeColor={row.item.is_active ? 'success' : 'danger'}>{row.item.is_active ? 'Đang hoạt động' : 'Ngừng hoạt động'}{row.kind === 'building' && row.item.zone_name ? ' · ' + row.item.zone_name : ''}{row.kind === 'room' && row.item.department ? ' · ' + row.item.department : ''}</ThemedText>
        {row.kind === 'room' ? <ThemedText type="small" themeColor="textSecondary">{row.item.version_count} phiên bản · {row.item.entry_node_id ? 'Đã liên kết điểm định tuyến' : 'Chưa nối lối đi; mở sơ đồ để thiết lập cửa phòng'}</ThemedText> : null}
        <View style={styles.actions}>
          <Button title="Sửa" variant="secondary" onPress={() => openForm(row)} />
          {row.kind === 'room' ? <Button title="Vị trí trên sơ đồ" icon="map-outline" variant="secondary" onPress={() => openMap(row.item)} /> : null}
          {row.kind !== 'room' ? <Button title={row.kind === 'building' ? 'Xem tầng' : 'Xem phòng'} variant="secondary" onPress={() => {
            if (row.kind === 'building') { setPickedBuilding(row.item.id); setPickedFloor(''); setQuery(''); setKind('floor'); } else { setPickedFloor(row.item.id); setQuery(''); setKind('room'); }
          }} /> : null}
          <Button title="Xóa" variant="danger" onPress={() => { setProblem(''); setRemove(row); }} />
        </View>
      </Card>} />
    <ConfirmDialog open={!!form} title={(form?.row ? 'Sửa ' : 'Thêm ') + labels[form?.kind ?? kind]} confirmLabel="Lưu danh mục" loading={busy}
      onClose={() => setForm(null)} onConfirm={() => void commit()}>
      <Notice tone="info">{form?.kind === 'building' ? 'Cơ sở: ' + (branches.data?.find((b) => b.id === branchId)?.name ?? '') : selectedBuilding?.name + (form?.kind === 'room' ? ' · ' + floor?.name : '')}</Notice>
      <TextField label="Mã" value={draft.code} onChangeText={(code) => setDraft((d) => ({ ...d, code }))} />
      <TextField label="Tên" value={draft.name} onChangeText={(name) => setDraft((d) => ({ ...d, name }))} />
      {form?.kind === 'building' ? <TextField label="Khu vực" value={draft.zone} onChangeText={(zone) => setDraft((d) => ({ ...d, zone }))} placeholder="Ví dụ: Khu khám bệnh, Khu nội trú…" /> : null}
      {form?.kind === 'building' || form?.kind === 'floor' ? <SelectField label="Trạng thái" value={draft.status} onChange={(status) => setDraft((d) => ({ ...d, status }))} options={[{ value: 'active', label: 'Đang hoạt động · Hiện cho bệnh nhân' }, { value: 'inactive', label: 'Ngừng hoạt động · Ẩn với bệnh nhân' }]} /> : null}
      {form?.kind === 'room' ? <TextField label="Khoa / bộ phận" value={draft.department} onChangeText={(department) => setDraft((d) => ({ ...d, department }))} /> : null}
      {form?.kind === 'floor' ? <TextField label="Số tầng" keyboardType="numbers-and-punctuation" value={draft.number} onChangeText={(number) => setDraft((d) => ({ ...d, number }))} /> : null}
      {form?.kind === 'room' && !form.row ? <>
        <Notice tone={placementAvailable ? 'info' : 'warning'}>{placementAvailable ? 'Vị trí đề xuất:' : 'Chưa tìm được vùng trống. Hãy nhập vị trí phù hợp rồi kiểm tra trên sơ đồ:'} X {draft.x} m · Y {draft.y} m · {draft.width} × {draft.height} m. Sau khi lưu, mở sơ đồ để kéo phòng đến vị trí thực tế và nối cửa với lối đi.</Notice>
        <Button title={manualPosition ? 'Ẩn vị trí chi tiết' : 'Tự nhập vị trí và kích thước'} variant="ghost" onPress={() => setManualPosition((value) => !value)} />
      </> : null}
      {form?.kind === 'floor' || (form?.kind === 'room' && !form.row && manualPosition) ? <>
        {form.kind === 'room' ? <View style={styles.actions}>
          <View style={styles.field}><TextField label="Vị trí X (m)" keyboardType="decimal-pad" value={draft.x} onChangeText={(x) => setDraft((d) => ({ ...d, x }))} /></View>
          <View style={styles.field}><TextField label="Vị trí Y (m)" keyboardType="decimal-pad" value={draft.y} onChangeText={(y) => setDraft((d) => ({ ...d, y }))} /></View>
        </View> : null}
        <View style={styles.actions}>
          <View style={styles.field}><TextField label="Chiều rộng (m)" keyboardType="decimal-pad" value={draft.width} onChangeText={(width) => setDraft((d) => ({ ...d, width }))} /></View>
          <View style={styles.field}><TextField label="Chiều dài (m)" keyboardType="decimal-pad" value={draft.height} onChangeText={(height) => setDraft((d) => ({ ...d, height }))} /></View>
        </View>
      </> : null}
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
    </ConfirmDialog>
    <ConfirmDialog open={!!remove} title={'Xóa ' + labels[remove?.kind ?? kind]} message={'Xóa “' + (remove?.item.name ?? '') + '” khỏi danh mục của chi nhánh và các sơ đồ. Mã QR liên quan sẽ không còn hiệu lực.'}
      confirmLabel="Xóa" tone="danger" loading={busy} onClose={() => setRemove(null)} onConfirm={() => void confirmRemove()}>
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
    </ConfirmDialog>
  </Screen>;
}
const styles = StyleSheet.create({ field: { flexGrow: 1, flexBasis: 140, minWidth: 0 }, section: { gap: Spacing.md, marginBottom: Spacing.md }, actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm } });
