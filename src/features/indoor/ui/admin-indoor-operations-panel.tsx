import { useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { ALL_INDOOR_SCOPE, scopedIndoorEdges, type IndoorScope } from '@/core/domain/indoor-scope';
import type { IndoorMapBundle, IndoorNavEdge } from '@/core/domain/indoor-types';
import { searchText } from '@/core/utils/format';
import { useAdminToggleEdgeStatus } from '../hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';
import { AdminLocationQrPanel } from './admin-location-qr-panel';
import { IndoorScopeFields } from './indoor-scope-fields';
import { INDOOR_EDGE_LABEL } from './indoor-labels';

export function AdminIndoorOperationsPanel({ adminId, bundle, dirty, onChanged }: { adminId: string; bundle: IndoorMapBundle; dirty: boolean; onChanged: () => void }) {
  const [scope, setScope] = useState<IndoorScope>(ALL_INDOOR_SCOPE);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [reason, setReason] = useState('');
  const [changingId, setChangingId] = useState('');
  const mutation = useAdminToggleEdgeStatus();
  const toast = useToast();
  const nodes = useMemo(() => new Map(bundle.nodes.map((n) => [n.id, n])), [bundle.nodes]);
  const location = (id: string) => {
    const node = nodes.get(id);
    return [bundle.buildings.find((b) => b.id === node?.building_id)?.code, bundle.floors.find((f) => f.id === node?.floor_id)?.name, node?.label || id].filter(Boolean).join(' · ');
  };
  const rows = scopedIndoorEdges(bundle.edges, bundle.nodes, bundle.buildings, scope).filter((edge) =>
    (status === 'all' || edge.is_open === (status === 'open')) &&
    searchText(location(edge.from_node_id) + ' ' + location(edge.to_node_id) + ' ' + INDOOR_EDGE_LABEL[edge.edge_type]).includes(searchText(query)));
  async function toggle(edge: IndoorNavEdge) {
    if (mutation.busy || dirty) return;
    setChangingId(edge.id);
    const result = await mutation.run(adminId, edge.id, !edge.is_open, reason.trim() || 'Tạm đóng để bảo trì');
    setChangingId('');
    if (!result.ok) { toast({ tone: 'error', ...ERROR_MESSAGE[result.code] }); return; }
    onChanged();
    toast({ tone: 'success', title: result.value.is_open ? 'Đã mở lại lối đi' : 'Đã đóng lối đi', description: bundle.version.status === 'published' ? 'Đã lưu vào cơ sở dữ liệu và cập nhật tuyến đường cho bệnh nhân.' : 'Đã lưu vào phiên bản đang xem. Xuất bản để bệnh nhân sử dụng.' });
  }
  return <View style={styles.section}>
    <Card style={styles.section}>
      <ThemedText type="heading">Lối đi theo khu vực</ThemedText>
      <Notice tone="info">{bundle.version.status === 'published' ? 'Đang quản lý bản chính thức. Đóng hoặc mở lối đi sẽ có hiệu lực ngay sau khi lưu.' : 'Đang xem phiên bản chưa xuất bản. Thay đổi lối đi được lưu vào phiên bản này.'}</Notice>
      {dirty ? <Notice tone="warning">Sơ đồ đang có thay đổi chưa lưu. Hãy lưu sơ đồ trước khi đóng hoặc mở lối đi.</Notice> : null}
      <IndoorScopeFields buildings={bundle.buildings} floors={bundle.floors} value={scope} onChange={setScope} />
      <TextField label="Tìm lối đi" icon="search-outline" value={query} onChangeText={setQuery} placeholder="Tên điểm, phòng, sảnh, thang máy…" />
      <SelectField label="Trạng thái lối đi" value={status} onChange={setStatus} options={[{ value: 'all', label: 'Tất cả lối đi' }, { value: 'open', label: 'Đang mở' }, { value: 'closed', label: 'Đang đóng' }]} />
      <TextField label="Lý do tạm đóng (tùy chọn)" value={reason} onChangeText={setReason} placeholder="Ví dụ: Bảo trì thang máy" />
      <ThemedText type="smallBold">{rows.length} / {bundle.edges.length} lối đi</ThemedText>
      <FlatList data={rows} keyExtractor={(edge) => edge.id} nestedScrollEnabled style={styles.list} keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<EmptyState title="Không có lối đi phù hợp" description="Đổi bộ lọc hoặc tạo các điểm và nối lối đi trong trình sửa sơ đồ." />}
        renderItem={({ item: edge }) => <Card testID={'indoor-edge-row-' + edge.id} style={styles.row}>
          <ThemedText type="smallBold">{location(edge.from_node_id)} ↔ {location(edge.to_node_id)}</ThemedText>
          <ThemedText type="small" themeColor={edge.is_open ? 'success' : 'danger'}>{INDOOR_EDGE_LABEL[edge.edge_type]} · {edge.distance_meters} m · {edge.is_open ? 'Đang mở' : 'Đang đóng: ' + edge.closed_reason}</ThemedText>
          <Button title={edge.is_open ? 'Đóng lối đi' : 'Mở lại lối đi'} size="sm" variant={edge.is_open ? 'danger' : 'secondary'} loading={changingId === edge.id} disabled={dirty || mutation.busy || bundle.version.status === 'archived'} onPress={() => void toggle(edge)} />
        </Card>} />
    </Card>
    <AdminLocationQrPanel key={bundle.branchId} adminId={adminId} branchId={bundle.branchId} bundle={bundle} scope={scope} onScopeChange={setScope} />
  </View>;
}
const styles = StyleSheet.create({ section: { gap: Spacing.md }, row: { gap: Spacing.sm, marginBottom: Spacing.sm }, list: { maxHeight: 520 } });
