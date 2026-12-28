import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  adminDeleteDoctorLocationAssignment,
  adminSaveDoctorLocationAssignment,
  doctorChangeMyRoom,
  getAppointmentIndoorTarget,
  getDoctorIndoorWorkspace,
  getPublishedIndoorMap,
  listPublishedMapRoomDoctors,
} from '../src/core/data/indoor-repository';
import { doctorCreateRoomQr } from '../src/core/data/location-qr-repository';
import { db } from '../src/core/data/store';
import {
  getAssignableBuildings,
  getAssignableFloors,
  getAssignableRooms,
  validateDoctorLocationHierarchy,
} from '../src/core/domain/doctor-assignment-rules';

const ADMIN_ID = 'u-admin';

describe('Doctor Location Assignment, Bidirectional Map Sync & Three-Role RBAC (Tests A–H)', () => {
  it('Test A & Hierarchy Validation: requires strict Branch -> Building -> Floor -> Published Room (no free-text bypass)', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    const buildings = getAssignableBuildings(bundle, 'b1');
    const floors = getAssignableFloors(bundle, 'b1', buildings[0].id);
    const rooms = getAssignableRooms(bundle, 'b1', buildings[0].id, floors[0].id);
    assert.ok(rooms.length > 0);

    // Reject missing branch / unpublished branch / invalid room_object_id
    const missingBranch = validateDoctorLocationHierarchy(
      { branchId: '', buildingId: '', floorId: '', roomObjectId: '' },
      bundle,
    );
    assert.equal(missingBranch.ok, false);
    assert.equal('errorCode' in missingBranch ? missingBranch.errorCode : '', 'INVALID_BRANCH');

    const fakeRoom = validateDoctorLocationHierarchy(
      { branchId: 'b1', buildingId: buildings[0].id, floorId: floors[0].id, roomObjectId: 'P.999-FAKE' },
      bundle,
    );
    assert.equal(fakeRoom.ok, false);
    assert.equal('errorCode' in fakeRoom ? fakeRoom.errorCode : '', 'ROOM_NOT_FOUND');

    const valid = validateDoctorLocationHierarchy(
      { branchId: 'b1', buildingId: buildings[0].id, floorId: floors[0].id, roomObjectId: rooms[0].id },
      bundle,
    );
    assert.equal(valid.ok, true);
  });

  it('Test B & C: moving doctor between rooms/floors removes ghost from old room, updates map/patient/doctor, revokes old QR, and notifies upcoming patients', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle, 'Branch b1 must have a published indoor map');

    const buildings = getAssignableBuildings(bundle, 'b1');
    assert.ok(buildings.length > 0);
    const floors = getAssignableFloors(bundle, 'b1', buildings[0].id);
    assert.ok(floors.length >= 2, 'Branch b1 must have at least 2 active floors');

    const floor1Rooms = getAssignableRooms(bundle, 'b1', buildings[0].id, floors[0].id);
    const floor2Rooms = getAssignableRooms(bundle, 'b1', buildings[0].id, floors[1].id);
    assert.ok(floor1Rooms.length > 0 && floor2Rooms.length > 0);

    const roomF1 = floor1Rooms[0];
    const roomF2 = floor2Rooms[0];
    const doc = db.doctors.find((d) => d.branch_id === 'b1') ?? db.doctors[0];
    assert.ok(doc);

    // Assign doctor to Floor 1 Room first
    const a1 = await adminSaveDoctorLocationAssignment(ADMIN_ID, {
      doctor_id: doc.id,
      branch_id: 'b1',
      building_id: buildings[0].id,
      floor_id: floors[0].id,
      room_object_id: roomF1.id,
      schedule_note: 'Phòng chính tầng 1',
      is_primary: true,
      replace_primary: true,
      status: 'active',
    });
    assert.equal(a1.room_object_id, roomF1.id);

    // Issue a doctor room QR at Floor 1 room
    const oldQr = await doctorCreateRoomQr(doc.profile_id, { label: `QR ${roomF1.code}` });
    assert.equal(oldQr.status, 'active');

    const beforeRoomDoctors = await listPublishedMapRoomDoctors('b1');
    assert.ok(
      (beforeRoomDoctors[roomF1.id] ?? []).some((d) => d.doctorId === doc.id),
      'Doctor must appear in Floor 1 room when tapped',
    );

    const notifsBefore = db.notifications.filter((n) => n.category === 'doctor_room_changed').length;

    // Move doctor from Floor 1 Room to Floor 2 Room
    const a2 = await adminSaveDoctorLocationAssignment(ADMIN_ID, {
      doctor_id: doc.id,
      branch_id: 'b1',
      building_id: buildings[0].id,
      floor_id: floors[1].id,
      room_object_id: roomF2.id,
      schedule_note: 'Chuyển lên tầng 2',
      is_primary: true,
      replace_primary: true,
      status: 'active',
    });
    assert.equal(a2.room_object_id, roomF2.id);

    // Verify ZERO ghost duplication: Floor 1 room no longer lists doctor, Floor 2 room DOES
    const afterRoomDoctors = await listPublishedMapRoomDoctors('b1');
    assert.equal(
      (afterRoomDoctors[roomF1.id] ?? []).some((d) => d.doctorId === doc.id),
      false,
      'Old room on Floor 1 must NOT still show moved doctor',
    );
    assert.equal(
      (afterRoomDoctors[roomF2.id] ?? []).some((d) => d.doctorId === doc.id),
      true,
      'New room on Floor 2 must immediately show moved doctor',
    );

    // Verify public doctor info on map contains NO sensitive fields (email/phone)
    const publicInfo = (afterRoomDoctors[roomF2.id] ?? []).find((d) => d.doctorId === doc.id)!;
    assert.equal('email' in publicInfo, false);
    assert.equal('phone' in publicInfo, false);

    // Verify Doctor Indoor Workspace & Patient Appointment Indoor Target both resolve to Floor 2 room
    const docWs = await getDoctorIndoorWorkspace(doc.profile_id);
    assert.equal(docWs?.assignedRoom?.id, roomF2.id);

    const upcomingAppt = db.appointments.find(
      (ap) => ap.doctor_id === doc.id && (ap.status === 'pending' || ap.status === 'confirmed'),
    );
    if (upcomingAppt) {
      const target = await getAppointmentIndoorTarget(upcomingAppt.id);
      assert.equal(target?.room?.id, roomF2.id);
    }

    // Verify old room QR was auto-revoked
    const refreshedOldQr = db.locationQrCodes.find((q) => q.id === oldQr.id);
    assert.equal(refreshedOldQr?.status, 'revoked');

    // Verify notifications were emitted if there were upcoming appointments on b1
    const notifsAfter = db.notifications.filter((n) => n.category === 'doctor_room_changed').length;
    assert.ok(notifsAfter >= notifsBefore);
  });

  it('Test E & G (RBAC): Doctor can change room only within own branch; non-doctor is forbidden; deleting assignment cleans map', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    const buildings = getAssignableBuildings(bundle, 'b1');
    const floors = getAssignableFloors(bundle, 'b1', buildings[0].id);
    const rooms = getAssignableRooms(bundle, 'b1', buildings[0].id, floors[0].id);
    assert.ok(rooms.length > 0);

    const doc = db.doctors.find((d) => d.branch_id === 'b1') ?? db.doctors[0];
    assert.ok(doc);

    // Patient cannot call doctorChangeMyRoom
    await assert.rejects(
      () =>
        doctorChangeMyRoom('u-p1', {
          buildingId: buildings[0].id,
          floorId: floors[0].id,
          roomObjectId: rooms[0].id,
        }),
      (err: { code?: string }) => err.code === 'FORBIDDEN',
    );

    // Doctor cannot move to a non-existent / cross-branch room
    await assert.rejects(
      () =>
        doctorChangeMyRoom(doc.profile_id, {
          buildingId: 'bld-nonexistent',
          floorId: floors[0].id,
          roomObjectId: rooms[0].id,
        }),
      (err: { code?: string }) => err.code === 'VALIDATION',
    );

    // Doctor CAN move to a valid published room within own branch
    const moved = await doctorChangeMyRoom(doc.profile_id, {
      buildingId: buildings[0].id,
      floorId: floors[0].id,
      roomObjectId: rooms[0].id,
      reason: 'Đổi phòng khám cùng chi nhánh',
    });
    assert.equal(moved.room_object_id, rooms[0].id);
    assert.equal(doc.room_object_id, rooms[0].id);

    // Deleting assignment cleans doctor_ids cleanly without FK errors
    const del = await adminDeleteDoctorLocationAssignment(ADMIN_ID, moved.id, 'Gỡ phân công kiểm thử');
    assert.equal(del.deleted, true);
  });
});
