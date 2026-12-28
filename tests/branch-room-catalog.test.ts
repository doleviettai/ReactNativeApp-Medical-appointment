import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { adminCreateDraftMap, adminDeleteBranchRoom, adminGetMapVersionBundle, adminListBranchRooms, adminSaveBranchRoom, adminSaveDoctorLocationAssignment, adminSaveDraftContents, getPublishedIndoorMap } from '../src/core/data/indoor-repository';
import { adminCreateLocationQr, verifyLocationQr } from '../src/core/data/location-qr-repository';
import { db, resetDb } from '../src/core/data/store';
import { physicalRoomKey } from '../src/core/domain/indoor-room-catalog';
import { AppError } from '../src/core/errors';
import { readIndoorSelection, writeIndoorSelection } from '../src/core/storage/indoor-selection';
import { MemoryStorage } from '../src/core/storage/storage';

const admin = () => db.profiles.find((p) => p.role === 'admin')!.id;
const inputFor = (room: Awaited<ReturnType<typeof adminListBranchRooms>>[number]) => ({
  id: room.id, branch_id: room.branch_id, building_id: room.building_id, floor_id: room.floor_id,
  code: room.code, name: room.name, x: room.x, y: room.y, width: room.width, height: room.height,
});

describe('Branch room catalog and QR physical identity', () => {
  beforeEach(() => resetDb());
  it('creates one branch room across all versions and future empty drawings, without changing another branch', async () => {
    const published = (await getPublishedIndoorMap('b1'))!;
    const draft = await adminCreateDraftMap(admin(), 'b1');
    const floor = published.floors[0];
    const untouched = JSON.stringify(db.indoor.objects.filter((o) => o.branch_id === 'b2'));
    await adminSaveBranchRoom(admin(), { branch_id: 'b1', building_id: floor.building_id, floor_id: floor.id,
      code: 'NEW-900', name: 'Phòng mới', x: 0, y: 0, width: 3, height: 3 });
    for (const id of [published.version.id, draft.version.id]) {
      const bundle = (await adminGetMapVersionBundle(admin(), id))!;
      assert.equal(bundle.objects.filter((o) => o.code === 'NEW-900').length, 1);
      assert.equal(bundle.buildings.length, published.buildings.length);
    }
    const empty = await adminCreateDraftMap(admin(), 'b1', { empty: true });
    assert.ok(empty.objects.some((o) => o.code === 'NEW-900'));
    assert.equal(JSON.stringify(db.indoor.objects.filter((o) => o.branch_id === 'b2')), untouched);
    assert.equal((await adminListBranchRooms(admin(), 'b1')).filter((r) => r.code === 'NEW-900').length, 1);
  });
  it('renames a shared room while preserving version geometry, QR token and doctor references', async () => {
    const published = (await getPublishedIndoorMap('b1'))!;
    const draft = await adminCreateDraftMap(admin(), 'b1');
    const room = (await adminListBranchRooms(admin(), 'b1')).find((r) => r.object_type === 'room' && r.entry_node_id)!;
    const copy = db.indoor.objects.find((o) => o.map_version_id === draft.version.id && o.code === room.code && o.floor_id === room.floor_id)!;
    copy.x += 0.5;
    const x = copy.x, originalCode = room.code;
    const doctor = db.doctors[0];
    const assignment = await adminSaveDoctorLocationAssignment(admin(), { doctor_id: doctor.id, branch_id: 'b1',
      building_id: room.building_id, floor_id: room.floor_id, room_object_id: room.id, is_primary: true, status: 'active' });
    const qr = await adminCreateLocationQr(admin(), { qr_type: 'room', branch_id: 'b1', building_id: room.building_id,
      floor_id: room.floor_id, room_object_id: room.id, room_code: room.code, node_id: room.entry_node_id,
      map_version_id: published.version.id, label: 'Sticker' });
    await adminSaveBranchRoom(admin(), { ...inputFor(room), code: 'RENAMED-900', name: 'Tên mới' });
    assert.equal(copy.x, x); assert.equal(copy.code, 'RENAMED-900');
    assert.equal(doctor.room, 'RENAMED-900');
    assert.equal(db.doctorLocationAssignments.find((a) => a.id === assignment.id)!.room_code, 'RENAMED-900');
    assert.equal(db.doctorLocationAssignments.find((a) => a.id === assignment.id)!.room_name, 'Tên mới');
    const latestDraft = (await adminGetMapVersionBundle(admin(), draft.version.id))!;
    const withoutRoom = latestDraft.objects.filter((o) => o.id !== copy.id);
    const nodes = latestDraft.nodes.filter((n) => n.id !== copy.entry_node_id && n.room_id !== copy.id);
    const nodeIds = new Set(nodes.map((n) => n.id));
    await assert.rejects(() => adminSaveDraftContents(admin(), draft.version.id, { objects: withoutRoom, nodes,
      edges: latestDraft.edges.filter((e) => nodeIds.has(e.from_node_id) && nodeIds.has(e.to_node_id)) }),
      (e) => e instanceof AppError && e.code === 'IN_USE');
    assert.equal(db.locationQrCodes.find((q) => q.id === qr.id)!.token, qr.token);
    assert.equal(db.locationQrCodes.find((q) => q.id === qr.id)!.room_code, 'RENAMED-900');
    const verified = await verifyLocationQr(qr.token);
    assert.equal(verified.ok, true);
    if (verified.ok) assert.equal(verified.location.roomCode, 'RENAMED-900');
    assert.equal(db.indoor.objects.filter((o) => o.branch_id === 'b1' && o.code === originalCode && o.floor_id === room.floor_id).length, 0);
  });
  it('resolves a stale room id using stable identity after the room code changes', async () => {
    const published = (await getPublishedIndoorMap('b1'))!;
    const draft = await adminCreateDraftMap(admin(), 'b1');
    const source = draft.objects.find((r) => r.object_type === 'room' && r.entry_node_id)!;
    const current = db.indoor.objects.find((r) => r.map_version_id === published.version.id && r.code === source.code && r.floor_id === source.floor_id)!;
    const qr = await adminCreateLocationQr(admin(), { qr_type: 'room', branch_id: 'b1', building_id: source.building_id,
      floor_id: source.floor_id, room_object_id: source.id, room_code: source.code, node_id: source.entry_node_id,
      map_version_id: draft.version.id, label: 'Older drawing' });
    current.code = 'CODE-CHANGED'; current.metadata = { ...current.metadata, physical_object_key: physicalRoomKey(source) };
    const verified = await verifyLocationQr(qr.token);
    assert.equal(verified.ok, true);
    if (verified.ok) { assert.equal(verified.location.roomCode, 'CODE-CHANGED'); assert.equal(verified.location.nodeId, current.entry_node_id); }
  });
  it('does not claim a closed room for an active room whose current drawing has no doorway', async () => {
    const room = (await adminListBranchRooms(admin(), 'b1')).find((r) => r.object_type === 'room')!;
    const saved = db.indoor.objects.find((r) => r.id === room.id)!; saved.entry_node_id = null;
    const qr = await adminCreateLocationQr(admin(), { qr_type: 'room', branch_id: 'b1', building_id: room.building_id,
      floor_id: room.floor_id, room_object_id: room.id, room_code: room.code, label: 'Room without route' });
    const verified = await verifyLocationQr(qr.token);
    assert.equal(verified.ok, true);
    if (verified.ok) assert.equal(verified.location.nodeId, null);
    saved.is_active = false;
    const closed = await verifyLocationQr(qr.token);
    assert.equal(closed.ok, false);
    if (closed.ok === false) assert.equal(closed.errorCode, 'ROOM_CLOSED');
  });
  it('deletes a room everywhere, revokes its sticker, and blocks deleting an assigned room', async () => {
    const pub = (await getPublishedIndoorMap('b1'))!;
    const floor = pub.floors[0]; await adminCreateDraftMap(admin(), 'b1');
    await adminSaveBranchRoom(admin(), { branch_id: 'b1', building_id: floor.building_id, floor_id: floor.id,
      code: 'DELETE-900', name: 'Xóa thử', x: 0, y: 0, width: 2, height: 2 });
    const room = (await adminListBranchRooms(admin(), 'b1')).find((r) => r.code === 'DELETE-900')!;
    const qr = await adminCreateLocationQr(admin(), { qr_type: 'room', branch_id: 'b1', room_object_id: room.id,
      building_id: room.building_id, floor_id: room.floor_id, room_code: room.code, label: 'Delete sticker' });
    const doctor = db.doctors[0]; doctor.branch_id = 'b1'; doctor.room_object_id = room.id;
    await assert.rejects(() => adminDeleteBranchRoom(admin(), room.id), (e) => e instanceof AppError && e.code === 'IN_USE');
    doctor.room_object_id = null; doctor.room = '';
    await adminDeleteBranchRoom(admin(), room.id);
    assert.ok(db.indoor.objects.filter((o) => o.code === 'DELETE-900').every((o) => !o.is_active && !o.is_visible));
    assert.equal((await adminListBranchRooms(admin(), 'b1')).some((r) => r.code === 'DELETE-900'), false);
    assert.equal((await verifyLocationQr(qr.token)).ok, false);
    await adminSaveBranchRoom(admin(), { branch_id: 'b1', building_id: room.building_id, floor_id: room.floor_id,
      code: room.code, name: 'Recreated', x: room.x, y: room.y, width: room.width, height: room.height });
    for (const version of db.indoor.mapVersions.filter((v) => v.branch_id === 'b1')) {
      assert.equal(db.indoor.objects.filter((o) => o.map_version_id === version.id && o.code === room.code && o.is_active).length, 1);
    }
    assert.equal((await verifyLocationQr(qr.token)).ok, false);
  });
  it('keeps version selections after a new storage reader and isolates accounts and branches', async () => {
    const storage = new MemoryStorage();
    await writeIndoorSelection(storage, 'admin1', 'branch1', 'version3');
    await writeIndoorSelection(storage, 'admin1', 'branch2', 'version7');
    assert.equal(await readIndoorSelection(storage, 'admin1', 'branch1'), 'version3');
    assert.equal(await readIndoorSelection(storage, 'admin2', 'branch1'), undefined);
    await writeIndoorSelection(storage, 'admin1', 'branch1');
    assert.equal(await readIndoorSelection(storage, 'admin1', 'branch2'), 'version7');
  });
});
