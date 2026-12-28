import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  adminCheckBuildingDependencies,
  adminCreateDraftMap,
  adminDeleteBuilding,
  adminDeleteMapVersion,
  adminPublishMapVersion,
  adminRollbackMapVersion,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  adminSetBuildingStatus,
  adminUnpublishMapVersion,
  getPublishedIndoorMap,
} from '../src/core/data/indoor-repository';
import {
  adminCreateLocationQr,
  adminListLocationQrHistory,
  adminReactivateLocationQr,
  adminReplaceLocationQr,
  adminRevokeLocationQr,
  adminUpdateLocationQr,
  doctorCreateRoomQr,
  verifyLocationQr,
} from '../src/core/data/location-qr-repository';
import { db, resetDb } from '../src/core/data/store';
import { compareIndoorMapBundles } from '../src/core/domain/indoor-validation';
import { AppError } from '../src/core/errors';

describe('Indoor Map RBAC, QR Lifecycle, Building/Floor Guard & Version Lifecycle', () => {
  it('enforces QR create, edit, revoke, reactivate, replace uniqueness, history, and RBAC denial', async () => {
    resetDb();
    const admin = db.profiles.find((p) => p.role === 'admin')!;
    const doctor = db.profiles.find((p) => p.role === 'doctor')!;
    const patient = db.profiles.find((p) => p.role === 'patient')!;
    const branch = db.branches[0]!;
    const pub = await getPublishedIndoorMap(branch.id);
    assert.ok(pub, 'Expected published map');
    const room = pub.objects.find((o) => o.object_type === 'room' && o.is_active)!;

    // Non-admin cannot create/edit/revoke/reactivate/replace admin QR
    await assert.rejects(
      () => adminCreateLocationQr(patient.id, { qr_type: 'room', branch_id: branch.id, label: 'Hack QR' }),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => adminCreateLocationQr(doctor.id, { qr_type: 'room', branch_id: branch.id, label: 'Doctor Hack QR' }),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // Admin creates QR
    const qr1 = await adminCreateLocationQr(admin.id, {
      qr_type: 'room',
      branch_id: branch.id,
      building_id: room.building_id,
      floor_id: room.floor_id,
      room_object_id: room.id,
      room_code: room.code,
      node_id: room.entry_node_id,
      map_version_id: pub.version.id,
      label: `QR ${room.name}`,
      location_hint: 'Cửa phòng bên trái',
    });
    assert.equal(qr1.status, 'active');

    // Verify works
    const v1 = await verifyLocationQr(qr1.token, branch.id);
    assert.equal(v1.ok, true);

    // Edit QR metadata
    const edited = await adminUpdateLocationQr(admin.id, qr1.id, {
      label: `QR ${room.code} (Đã cập nhật)`,
      location_hint: 'Cửa phòng bên phải',
    });
    assert.equal(edited.label, `QR ${room.code} (Đã cập nhật)`);
    assert.equal(edited.location_hint, 'Cửa phòng bên phải');

    // Revoke -> verify fails with QR_REVOKED
    const revoked = await adminRevokeLocationQr(admin.id, qr1.id, 'Tem bị mờ');
    assert.equal(revoked.status, 'revoked');
    const vRevoked = await verifyLocationQr(qr1.token, branch.id);
    assert.equal(vRevoked.ok, false);
    if (vRevoked.ok === false) assert.equal(vRevoked.errorCode, 'QR_REVOKED');

    // Reactivate revoked QR -> verify works again
    const reactivated = await adminReactivateLocationQr(admin.id, qr1.id, 'Khôi phục tem');
    assert.equal(reactivated.status, 'active');
    const vReact = await verifyLocationQr(qr1.token, branch.id);
    assert.equal(vReact.ok, true);

    // Replace QR -> old QR becomes replaced & fails verify, new QR is active v2
    const qr2 = await adminReplaceLocationQr(admin.id, qr1.id, 'Đổi mã mới');
    assert.equal(qr2.version, 2);
    assert.equal(qr2.status, 'active');
    const vOld = await verifyLocationQr(qr1.token, branch.id);
    assert.equal(vOld.ok, false);
    if (vOld.ok === false) assert.equal(vOld.errorCode, 'QR_REPLACED');
    const vNew = await verifyLocationQr(qr2.token, branch.id);
    assert.equal(vNew.ok, true);

    // Replaced QR cannot be reactivated
    await assert.rejects(
      () => adminReactivateLocationQr(admin.id, qr1.id),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );

    // History recorded all transitions
    const history = await adminListLocationQrHistory(admin.id, branch.id);
    const actions = new Set(history.map((h) => h.action));
    assert.ok(actions.has('created'));
    assert.ok(actions.has('updated'));
    assert.ok(actions.has('revoked'));
    assert.ok(actions.has('reactivated'));
    assert.ok(actions.has('replaced'));
  });

  it('blocks creating floors in suspended buildings and protects building hard/soft delete', async () => {
    resetDb();
    const admin = db.profiles.find((p) => p.role === 'admin')!;
    const branch = db.branches[0]!;

    // Create new empty building
    const bld = await adminSaveBuilding(admin.id, {
      branch_id: branch.id,
      code: 'Z1',
      name: 'Tòa nhà Kiểm thử Z1',
      zone_name: 'Khu Kiểm thử',
    });
    assert.equal(bld.status, 'active');

    // Suspend building
    await adminSetBuildingStatus(admin.id, bld.id, 'inactive', 'Tạm ngừng bảo trì');

    // Creating a new floor under inactive building MUST fail
    await assert.rejects(
      () =>
        adminSaveFloor(admin.id, {
          branch_id: branch.id,
          building_id: bld.id,
          code: 'F1',
          floor_number: 1,
          name: 'Tầng 1 Z1',
          width_meters: 30,
          height_meters: 20,
        }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );

    // Empty building can be hard deleted cleanly
    const deps = await adminCheckBuildingDependencies(admin.id, bld.id);
    assert.equal(deps.canHardDelete, true);
    const del = await adminDeleteBuilding(admin.id, bld.id, 'hard', 'Dọn tòa thử');
    assert.equal(del.mode, 'hard');
  });

  it('supports map version diff, unpublish, rollback, safe delete & blocks deleting published or QR-referenced versions', async () => {
    resetDb();
    const admin = db.profiles.find((p) => p.role === 'admin')!;
    const patient = db.profiles.find((p) => p.role === 'patient')!;
    const branch = db.branches[0]!;
    const pub1 = await getPublishedIndoorMap(branch.id);
    assert.ok(pub1, 'Expected initial published map');

    // Create draft cloned from published
    const draft = await adminCreateDraftMap(admin.id, branch.id, {
      title: 'Bản nháp kiểm thử diff',
      cloneFromVersionId: pub1.version.id,
    });

    // Modify a coded room's name in draft and save
    const targetRoom = draft.objects.find((o) => o.object_type === 'room' && o.code.trim() !== '')!;
    const modObjs = draft.objects.map((o) => (o.id === targetRoom.id ? { ...o, name: `${o.name} (Mới)` } : o));
    const savedDraft = await adminSaveDraftContents(admin.id, draft.version.id, {
      objects: modObjs,
      nodes: draft.nodes,
      edges: draft.edges,
      expectedUpdatedAt: draft.version.updated_at,
      markSaved: true,
    });

    // Compare draft vs published
    const diff = compareIndoorMapBundles(pub1, savedDraft);
    assert.equal(diff.baseVersionNumber, pub1.version.version_number);
    assert.equal(diff.targetVersionNumber, savedDraft.version.version_number);
    assert.ok(diff.modifiedObjects.length >= 1, 'Expected modified object detected in diff');

    // Publish draft -> pub1 becomes archived
    const pubRes = await adminPublishMapVersion(admin.id, savedDraft.version.id);
    assert.equal(pubRes.published, true);
    assert.equal(pubRes.version.status, 'published');

    // Cannot delete published version
    await assert.rejects(
      () => adminDeleteMapVersion(admin.id, pubRes.version.id),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );

    // Patient cannot unpublish or delete versions
    await assert.rejects(
      () => adminUnpublishMapVersion(patient.id, pubRes.version.id),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // Unpublish published version -> becomes archived, patient sees no published map
    const unpub = await adminUnpublishMapVersion(admin.id, pubRes.version.id, 'Tạm ngừng kiểm tra');
    assert.equal(unpub.status, 'archived');
    assert.equal(await getPublishedIndoorMap(branch.id), null);

    // Rollback to pub1 -> pub1 is published again!
    const rolledBack = await adminRollbackMapVersion(admin.id, pub1.version.id);
    assert.equal(rolledBack.status, 'published');
    const afterRollback = await getPublishedIndoorMap(branch.id);
    assert.equal(afterRollback?.version.id, pub1.version.id);

    // Attach active QR to unpub -> deleting unpub must fail with IN_USE
    const refQr = await adminCreateLocationQr(admin.id, {
      qr_type: 'branch',
      branch_id: branch.id,
      map_version_id: unpub.id,
      label: 'QR gắn phiên bản cũ',
    });
    await assert.rejects(
      () => adminDeleteMapVersion(admin.id, unpub.id),
      (e: unknown) => e instanceof AppError && e.code === 'IN_USE',
    );

    // Revoke QR -> now deleting unreferenced archived version succeeds!
    await adminRevokeLocationQr(admin.id, refQr.id, 'Không còn dùng');
    const deletedVer = await adminDeleteMapVersion(admin.id, unpub.id, 'Xóa bản cũ');
    assert.equal(deletedVer.deleted, true);

    // Doctor can still create own room QR cleanly
    const doc = db.doctors.find((d) => d.is_active && d.branch_id === branch.id)!;
    const docQr = await doctorCreateRoomQr(doc.profile_id, { forceNew: true });
    assert.equal(docQr.status, 'active');
    assert.equal(docQr.qr_type, 'doctor_room');
  });
});
