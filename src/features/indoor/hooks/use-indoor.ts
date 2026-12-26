import {
  adminCreateDraftMap,
  adminCreateQrLocation,
  adminGetMapVersionBundle,
  adminListIndoorVersions,
  adminPublishMapVersion,
  adminRollbackMapVersion,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  adminToggleEdgeOpenStatus,
  adminValidateMapVersion,
  calculateIndoorRoute,
  getAppointmentIndoorTarget,
  getDoctorIndoorWorkspace,
  getPublishedIndoorMap,
  resolveIndoorQrCode,
  searchIndoorRooms,
} from '@/core/data/indoor-repository';
import type { IndoorObjectType } from '@/core/domain/indoor-types';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function usePublishedIndoorMap(branchId: string | undefined) {
  return useQuery(
    branchId ? `indoor:published:${branchId}` : null,
    () => getPublishedIndoorMap(branchId!),
  );
}

export function useIndoorRoomSearch(
  branchId: string | undefined,
  options: {
    query?: string;
    buildingId?: string;
    floorId?: string;
    objectType?: IndoorObjectType | 'all';
    amenitiesOnly?: boolean;
  } = {},
) {
  const key = branchId
    ? `indoor:search:${branchId}:${options.query ?? ''}:${options.buildingId ?? ''}:${options.floorId ?? ''}:${options.objectType ?? 'all'}:${options.amenitiesOnly ? 1 : 0}`
    : null;
  return useQuery(key, () => searchIndoorRooms(branchId!, options));
}

export function useAppointmentIndoorTarget(appointmentId: string | undefined) {
  return useQuery(
    appointmentId ? `indoor:appt:${appointmentId}` : null,
    () => getAppointmentIndoorTarget(appointmentId!),
  );
}

export function useDoctorIndoorWorkspace(userId: string | undefined) {
  return useQuery(
    userId ? `indoor:doctor:${userId}` : null,
    () => getDoctorIndoorWorkspace(userId!),
  );
}

export function useResolveIndoorQr() {
  return useMutation(resolveIndoorQrCode);
}

export function useCalculateIndoorRoute() {
  return useMutation(calculateIndoorRoute);
}

// ---------- Admin Hooks ----------

export function useAdminIndoorOverview(adminId: string | undefined, branchId: string | undefined) {
  return useQuery(
    adminId && branchId ? `indoor:admin:overview:${adminId}:${branchId}` : null,
    () => adminListIndoorVersions(adminId!, branchId!),
  );
}

export function useAdminIndoorBundle(adminId: string | undefined, versionId: string | undefined) {
  return useQuery(
    adminId && versionId ? `indoor:admin:bundle:${adminId}:${versionId}` : null,
    () => adminGetMapVersionBundle(adminId!, versionId!),
  );
}

export function useAdminSaveBuilding() {
  return useMutation(adminSaveBuilding);
}

export function useAdminSaveFloor() {
  return useMutation(adminSaveFloor);
}

export function useAdminCreateDraftMap() {
  return useMutation(adminCreateDraftMap);
}

export function useAdminSaveDraftContents() {
  return useMutation(adminSaveDraftContents);
}

export function useAdminValidateMap() {
  return useMutation(adminValidateMapVersion);
}

export function useAdminPublishMap() {
  return useMutation(adminPublishMapVersion);
}

export function useAdminRollbackMap() {
  return useMutation(adminRollbackMapVersion);
}

export function useAdminToggleEdgeStatus() {
  return useMutation(adminToggleEdgeOpenStatus);
}

export function useAdminCreateQr() {
  return useMutation(adminCreateQrLocation);
}
