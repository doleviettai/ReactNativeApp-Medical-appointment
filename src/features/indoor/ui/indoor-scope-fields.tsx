import { StyleSheet, View } from 'react-native';
import { type IndoorScope } from '@/core/domain/indoor-scope';
import type { IndoorBuilding, IndoorFloor } from '@/core/domain/indoor-types';
import { Spacing } from '@/shared/theme/theme';
import { SelectField } from '@/shared/ui/select-field';

export function IndoorScopeFields({ buildings, floors, value, onChange }: {
  buildings: readonly IndoorBuilding[]; floors: readonly IndoorFloor[]; value: IndoorScope; onChange: (scope: IndoorScope) => void;
}) {
  const zones = [...new Set(buildings.map((b) => b.zone_name).filter(Boolean))].sort();
  const scopedBuildings = buildings.filter((b) => !value.zone || b.zone_name === value.zone);
  const ids = new Set(scopedBuildings.map((b) => b.id));
  const scopedFloors = floors.filter((f) => ids.has(f.building_id) && (!value.buildingId || f.building_id === value.buildingId));
  return <View style={styles.row}>
    <View style={styles.field}><SelectField label="Lọc khu vực" value={value.zone} options={[{ value: '', label: 'Tất cả khu vực' }, ...zones.map((zone) => ({ value: zone, label: zone }))]}
      onChange={(zone) => onChange({ zone, buildingId: '', floorId: '' })} /></View>
    <View style={styles.field}><SelectField label="Lọc tòa nhà" value={value.buildingId} options={[{ value: '', label: 'Tất cả tòa nhà' }, ...scopedBuildings.map((b) => ({ value: b.id, label: b.code + ' · ' + b.name }))]}
      onChange={(buildingId) => onChange({ ...value, buildingId, floorId: '' })} /></View>
    <View style={styles.field}><SelectField label="Lọc tầng" value={value.floorId} options={[{ value: '', label: 'Tất cả tầng' }, ...scopedFloors.map((f) => ({ value: f.id, label: f.name, description: buildings.find((b) => b.id === f.building_id)?.name }))]}
      onChange={(floorId) => onChange({ ...value, floorId })} /></View>
  </View>;
}
const styles = StyleSheet.create({ row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }, field: { flexGrow: 1, flexBasis: 200, minWidth: 0 } });
