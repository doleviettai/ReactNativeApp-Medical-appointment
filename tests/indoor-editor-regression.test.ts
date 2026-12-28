import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adminSaveDoctor } from '../src/core/data/admin-repository';
import { adminCreateDraftMap, adminDeleteMapVersion, adminGetMapVersionBundle, adminPublishMapVersion, adminSaveDraftContents, adminSaveFloor, adminSaveDoctorLocationAssignment, getPublishedIndoorMap } from '../src/core/data/indoor-repository';
import { adminCreateLocationQr, adminReplaceLocationQr, verifyLocationQr } from '../src/core/data/location-qr-repository';
import { db, resetDb } from '../src/core/data/store';
import { getAssignableRooms } from '../src/core/domain/doctor-assignment-rules';
import { assertIndoorDraftStructure, updateIndoorObjectGeometry, removeIndoorObject } from '../src/core/domain/indoor-editor-rules';
import { AppError } from '../src/core/errors';

const actor = () => db.profiles.find((p) => p.role === 'admin')!.id;
const invalid = (e: unknown) => e instanceof AppError && e.code === 'VALIDATION';

describe('Reported doctor, editor and physical QR regressions', () => {
  it('removes a deleted room with its owned doorway and paths instead of leaving orphan nodes', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!;
    const room = pub.objects.find((o) => o.object_type === 'room' && o.entry_node_id)!;
    const updated = removeIndoorObject(pub, room.id);
    assert.equal(updated.objects.some((o) => o.id === room.id), false);
    assert.equal(updated.nodes.some((n) => n.room_id === room.id || n.id === room.entry_node_id), false);
    assert.equal(updated.edges.some((e) => e.from_node_id === room.entry_node_id || e.to_node_id === room.entry_node_id), false);
    assert.equal(pub.objects.some((o) => o.id === room.id), true);
  });

  it('moves the doorway and recalculates connected path lengths when a drawn room moves', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!;
    const room = pub.objects.find((o) => o.object_type === 'room' && o.entry_node_id)!;
    const door = pub.nodes.find((n) => n.id === room.entry_node_id)!;
    const updated = updateIndoorObjectGeometry(pub, room.id, { x: room.x + 1 });
    assert.equal(updated.nodes.find((n) => n.id === door.id)!.x, door.x + 1);
    assert.equal(pub.nodes.find((n) => n.id === door.id)!.x, door.x);
    const path = updated.edges.find((e) => e.from_node_id === door.id || e.to_node_id === door.id)!;
    const a = updated.nodes.find((n) => n.id === path.from_node_id)!, b = updated.nodes.find((n) => n.id === path.to_node_id)!;
    if (a.floor_id === b.floor_id) assert.equal(path.distance_meters, Math.max(0.1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100) / 100));
  });
  it('saves doctor profile and primary location together; invalid rooms do not change the profile', async () => {
    resetDb();
    const pub = (await getPublishedIndoorMap('b1'))!;
    const room = pub.objects.find((r) => getAssignableRooms(pub, 'b1', r.building_id, r.floor_id).some((x) => x.id === r.id))!;
    const doctor = db.doctors[0]; const profile = db.profiles.find((p) => p.id === doctor.profile_id)!;
    const input = { ...doctor, email: profile.email, full_name: 'Updated doctor', phone: '0901234567', branch_id: 'b1',
      building_id: room.building_id, floor_id: room.floor_id, room_object_id: room.id, room: room.code };
    await adminSaveDoctor(actor(), input, doctor.id);
    assert.equal(doctor.room_object_id, room.id); assert.equal(doctor.room, room.code);
    assert.equal(db.doctorLocationAssignments.filter((a) => a.doctor_id === doctor.id && a.status === 'active' && a.is_primary).length, 1);
    await assert.rejects(() => adminSaveDoctor(actor(), { ...input, full_name: 'Must not save', room_object_id: 'missing' }, doctor.id), invalid);
    assert.equal(profile.full_name, 'Updated doctor');
    await adminSaveDoctor(actor(), input, doctor.id);
    assert.equal(db.doctorLocationAssignments.filter((a) => a.doctor_id === doctor.id && a.status === 'active' && a.is_primary).length, 1);
  });

  it('suspending the primary assignment removes its live doctor location', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!;
    const room = pub.objects.find((r) => getAssignableRooms(pub, 'b1', r.building_id, r.floor_id).some((x) => x.id === r.id))!;
    const doctor = db.doctors[0];
    const a = await adminSaveDoctorLocationAssignment(actor(), { doctor_id: doctor.id, branch_id: 'b1', building_id: room.building_id,
      floor_id: room.floor_id, room_object_id: room.id, is_primary: true, status: 'active' });
    await adminSaveDoctorLocationAssignment(actor(), { ...a, status: 'inactive' });
    assert.equal(doctor.room_object_id, null); assert.equal(doctor.room, '');
    assert.equal(db.indoor.objects.find((o) => o.id === room.id)!.doctor_ids.includes(doctor.id), false);
    await adminSaveDoctorLocationAssignment(actor(), { ...a, is_primary: false, status: 'active' });
    assert.equal(doctor.room_object_id, room.id);
  });

  it('replaces exactly one QR even when another sticker uses the same room and node', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!; const room = pub.objects.find((o) => o.object_type === 'room' && o.is_active)!;
    const input = { qr_type: 'room' as const, branch_id: 'b1', building_id: room.building_id, floor_id: room.floor_id,
      room_object_id: room.id, room_code: room.code, node_id: room.entry_node_id, map_version_id: pub.version.id, label: 'Sticker A' };
    const a = await adminCreateLocationQr(actor(), input); const b = await adminCreateLocationQr(actor(), { ...input, label: 'Sticker B' });
    const next = await adminReplaceLocationQr(actor(), a.id);
    assert.equal((await verifyLocationQr(a.token)).ok, false); assert.equal((await verifyLocationQr(next.token)).ok, true);
    assert.equal((await verifyLocationQr(b.token)).ok, true);
    assert.equal(db.locationQrCodes.find((q) => q.id === b.id)!.token, b.token);
    await assert.rejects(() => adminReplaceLocationQr(actor(), a.id), (e) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED');
  });

  it('keeps a node-only physical QR resolvable after cloning, publishing and deleting the old version', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!; const node = pub.nodes.find((n) => n.is_active && n.node_type === 'entrance')!;
    const qr = await adminCreateLocationQr(actor(), { qr_type: 'indoor_location', branch_id: 'b1', building_id: node.building_id,
      floor_id: node.floor_id, node_id: node.id, map_version_id: pub.version.id, label: 'Physical entrance' });
    const draft = await adminCreateDraftMap(actor(), 'b1');
    const result = await adminPublishMapVersion(actor(), draft.version.id); assert.equal(result.published, true);
    await adminDeleteMapVersion(actor(), pub.version.id);
    const verified = await verifyLocationQr(qr.token, 'b1'); assert.equal(verified.ok, true);
    if (verified.ok) { assert.equal(verified.location.mapVersionId, draft.version.id); assert.ok(draft.nodes.some((n) => n.id === verified.location.nodeId)); }
  });

  it('persists incomplete drafts but rejects invalid geometry and leaves published maps protected', async () => {
    resetDb(); const draft = await adminCreateDraftMap(actor(), 'b1', { empty: true });
    const saved = await adminSaveDraftContents(actor(), draft.version.id, { objects: [], nodes: [], edges: [] });
    assert.equal(saved.version.status, 'saved');
    const pub = (await getPublishedIndoorMap('b1'))!;
    assert.throws(() => assertIndoorDraftStructure({ ...pub, objects: [{ ...pub.objects[0], x: NaN }] }), invalid);
    await assert.rejects(() => adminSaveDraftContents(actor(), pub.version.id, { objects: [], nodes: [], edges: [] }), invalid);
    assert.equal((await getPublishedIndoorMap('b1'))!.version.id, pub.version.id);
  });

  it('edits official objects without changing publication status and preserves QR node links', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!;
    const saved = await adminSaveDraftContents(actor(), pub.version.id, { objects: pub.objects.map((o, i) => i === 0 ? { ...o, name: 'Updated official component' } : o),
      nodes: pub.nodes, edges: pub.edges, expectedUpdatedAt: pub.version.updated_at });
    assert.equal(saved.version.status, 'published'); assert.equal(saved.objects[0].name, 'Updated official component');
    assert.equal(saved.qrLocations.length, pub.qrLocations.length);
    await assert.rejects(() => adminSaveDraftContents(actor(), pub.version.id, { objects: saved.objects, nodes: saved.nodes, edges: saved.edges, expectedUpdatedAt: '2000-01-01T00:00:00Z' }),
      (e) => e instanceof AppError && e.code === 'CONFLICT');
  });

  it('expands a floor and rejects shrinking through existing drawn objects', async () => {
    resetDb(); const pub = (await getPublishedIndoorMap('b1'))!; const floor = pub.floors[0];
    const expanded = await adminSaveFloor(actor(), { ...floor, width_meters: floor.width_meters + 30, height_meters: floor.height_meters + 20 });
    assert.equal(expanded.width_meters, floor.width_meters + 30);
    await assert.rejects(() => adminSaveFloor(actor(), { ...expanded, width_meters: 1, height_meters: 1 }), invalid);
    assert.equal(db.indoor.floors.find((f) => f.id === floor.id)!.width_meters, expanded.width_meters);
  });

  it('explicitly revokes QR references when deleting an unused draft version', async () => {
    resetDb(); const draft = await adminCreateDraftMap(actor(), 'b1', { empty: true });
    const qr = await adminCreateLocationQr(actor(), { qr_type: 'branch', branch_id: 'b1', map_version_id: draft.version.id, label: 'Draft reference' });
    await adminDeleteMapVersion(actor(), draft.version.id, 'Explicit delete', { revokeQrs: true });
    assert.equal(db.locationQrCodes.find((q) => q.id === qr.id)!.status, 'revoked');
    assert.equal(await adminGetMapVersionBundle(actor(), draft.version.id), null);
  });

  it('does not report an anchorless indoor QR as a valid patient position', async () => {
    resetDb(); const qr = await adminCreateLocationQr(actor(), { qr_type: 'reception', branch_id: 'b1', label: 'Missing position' });
    const result = await verifyLocationQr(qr.token); assert.equal(result.ok, false);
    if (result.ok === false) assert.equal(result.errorCode, 'ROOM_NOT_MAPPED');
  });
});
