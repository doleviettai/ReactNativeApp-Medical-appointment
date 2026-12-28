import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { adminCreateDraftMap, adminGetMapVersionBundle, adminListBranchRooms, adminSaveBuilding, adminSaveDraftContents, adminToggleEdgeOpenStatus, getPublishedIndoorMap } from '../src/core/data/indoor-repository';
import { adminCreateLocationQr, adminDeleteLocationQr, adminListLocationQrHistory, adminListLocationQrs, adminReactivateLocationQr, adminReplaceLocationQr, adminRevokeLocationQr, verifyLocationQr } from '../src/core/data/location-qr-repository';
import { db, resetDb } from '../src/core/data/store';
import { ALL_INDOOR_SCOPE, floorInBuilding, matchesIndoorScope, scopedIndoorEdges, suggestRoomPlacement } from '../src/core/domain/indoor-scope';
import { AppError } from '../src/core/errors';

const admin = () => db.profiles.find((p) => p.role === 'admin')!.id;
describe('Scoped indoor management and retained QR removal', () => {
  beforeEach(() => resetDb());
  it('selects floors from the selected building, including when a previous building has no active floors', async () => {
    const map = (await getPublishedIndoorMap('b1'))!;
    const [a,b] = map.buildings;
    const previous = map.floors.find((f) => f.building_id === a.id)!;
    assert.equal(floorInBuilding(map.floors,b.id,previous.id)?.building_id,b.id);
    assert.equal(floorInBuilding(map.floors.filter((f) => f.building_id !== a.id),a.id,previous.id),null);
  });
  it('returns all active buildings even when a drawing contains no objects for one of them', async () => {
    const before = (await getPublishedIndoorMap('b1'))!;
    db.indoor.objects = db.indoor.objects.filter((o) => o.building_id !== before.buildings[0].id);
    const after = (await getPublishedIndoorMap('b1'))!;
    assert.deepEqual(after.buildings.map((b) => b.id),before.buildings.map((b) => b.id));
    const building=before.buildings[0];
    await adminSaveBuilding(admin(),{ ...building, status: 'inactive' });
    assert.ok(!(await getPublishedIndoorMap('b1'))!.buildings.some((b) => b.id === building.id));
    await adminSaveBuilding(admin(),{ ...building, status: 'active' });
    assert.ok((await getPublishedIndoorMap('b1'))!.buildings.some((b) => b.id === building.id));
  });
  it('filters areas without losing cross-building or vertical connector edges', async () => {
    const map = (await getPublishedIndoorMap('b1'))!;
    const scope = { ...ALL_INDOOR_SCOPE, buildingId: map.buildings[1].id };
    const edges = scopedIndoorEdges(map.edges,map.nodes,map.buildings,scope);
    const byId = new Map(map.nodes.map((n) => [n.id,n]));
    assert.ok(edges.length > 0);
    assert.ok(edges.every((e) => [byId.get(e.from_node_id),byId.get(e.to_node_id)].some((n) => n && matchesIndoorScope(n,scope,map.buildings))));
    assert.ok(edges.some((e) => byId.get(e.from_node_id)?.building_id !== byId.get(e.to_node_id)?.building_id));
    assert.equal(scopedIndoorEdges(map.edges,map.nodes,map.buildings,{ ...scope,zone:'Unknown' }).length,0);
  });
  it('suggests free room placement within floor bounds and reports a full floor', async () => {
    const map = (await getPublishedIndoorMap('b1'))!;
    const floor = map.floors[0];
    const result = suggestRoomPlacement(floor,map.objects,2,2)!;
    assert.ok(result && result.x + result.width <= floor.width_meters && result.y + result.height <= floor.height_meters);
    const full = { ...map.objects[0],floor_id:floor.id,x:0,y:0,width:floor.width_meters,height:floor.height_meters,is_active:true };
    assert.equal(suggestRoomPlacement(floor,[full]),null);
    assert.equal(suggestRoomPlacement(floor,[],NaN,4),null);
  });
  it('saves a dragged/renamed map room back into the shared catalog without moving other versions', async () => {
    const official = (await getPublishedIndoorMap('b1'))!;
    const draft = await adminCreateDraftMap(admin(),'b1');
    const room = draft.objects.find((o) => o.object_type === 'room')!;
    const old = official.objects.find((o) => o.floor_id === room.floor_id && o.code === room.code)!;
    const objects = draft.objects.map((o) => o.id === room.id ? { ...o,x:o.x+0.25,name:'Tên sửa trên sơ đồ',code:'SYNC-901' } : o);
    await adminSaveDraftContents(admin(),draft.version.id,{ objects,nodes:draft.nodes,edges:draft.edges,expectedUpdatedAt:draft.version.updated_at });
    assert.ok((await adminListBranchRooms(admin(),'b1')).some((r) => r.name === 'Tên sửa trên sơ đồ' && r.code === 'SYNC-901'));
    const current = (await adminGetMapVersionBundle(admin(),official.version.id))!.objects.find((o) => o.id === old.id)!;
    assert.equal(current.name,'Tên sửa trên sơ đồ'); assert.equal(current.x,old.x);
    assert.equal((await adminGetMapVersionBundle(admin(),draft.version.id))!.objects.find((o) => o.id === room.id)!.x,room.x+0.25);
  });
  it('persists official corridor closures immediately for patients', async () => {
    const map = (await getPublishedIndoorMap('b1'))!;
    const edge = map.edges.find((e) => e.is_open)!;
    await adminToggleEdgeOpenStatus(admin(),edge.id,false,'Bảo trì');
    const closed=(await getPublishedIndoorMap('b1'))!.edges.find((e) => e.id === edge.id)!;
    assert.equal(closed.is_open,false); assert.equal(closed.closed_reason,'Bảo trì');
  });
  it('revokes, reissues and retains a removed QR without affecting its successor or audit trail', async () => {
    const qr = await adminCreateLocationQr(admin(),{ qr_type:'branch',branch_id:'b1',label:'Tem mới' });
    await adminRevokeLocationQr(admin(),qr.id);
    const successor=await adminReplaceLocationQr(admin(),qr.id);
    assert.equal(successor.status,'active'); assert.equal(successor.version,2);
    assert.equal((await verifyLocationQr(successor.token)).ok,true);
    assert.equal((await verifyLocationQr(qr.token)).ok,false);
    await adminDeleteLocationQr(admin(),qr.id);
    assert.ok(!(await adminListLocationQrs(admin(),'b1')).some((q) => q.id === qr.id));
    assert.equal((await verifyLocationQr(successor.token)).ok,true);
    assert.ok((await adminListLocationQrHistory(admin(),'b1',qr.id)).some((h) => h.action === 'deleted'));
    await adminDeleteLocationQr(admin(),successor.id);
    await adminDeleteLocationQr(admin(),successor.id);
    assert.equal((await verifyLocationQr(successor.token)).ok,false);
    await assert.rejects(() => adminReactivateLocationQr(admin(),successor.id),(e) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED');
    await assert.rejects(() => adminReplaceLocationQr(admin(),successor.id),(e) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED');
    const patient=db.profiles.find((p) => p.role === 'patient')!;
    await assert.rejects(() => adminDeleteLocationQr(patient.id,successor.id),(e) => e instanceof AppError && e.code === 'FORBIDDEN');
  });
});
