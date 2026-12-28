import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import {
  adminCheckBuildingDependencies,
  adminCheckFloorDependencies,
  adminCloneFloor,
  adminCreateDraftMap,
  adminCreateQrLocation,
  adminDeleteBuilding,
  adminDeleteDoctorLocationAssignment,
  adminDeleteFloor,
  adminDeleteMapVersion,
  adminExportMapJson,
  adminGetMapVersionBundle,
  adminImportMapJson,
  adminListIndoorVersions,
  adminPublishMapVersion,
  adminRestoreVersionAsNew,
  adminRollbackMapVersion,
  adminSaveBuilding,
  adminSaveDoctorLocationAssignment,
  adminSaveDraftContents,
  adminSaveFloor,
  adminSetBuildingStatus,
  adminSetFloorStatus,
  adminToggleEdgeOpenStatus,
  adminUnpublishMapVersion,
  adminUploadFloorplanImage,
  adminValidateMapVersion,
  calculateIndoorRoute,
  doctorChangeMyRoom,
  getAppointmentIndoorTarget,
  getDoctorIndoorWorkspace,
  getPublishedIndoorMap,
  listDoctorLocationAssignments,
  listPublishedMapRoomDoctors,
  resolveIndoorQrCode,
  searchIndoorRooms,
} from '@/core/data/indoor-repository';
import {
  adminCreateLocationQr,
  adminDeleteLocationQr,
  adminListLocationQrHistory,
  adminListLocationQrs,
  adminReactivateLocationQr,
  adminReplaceLocationQr,
  adminRevokeLocationQr,
  adminUpdateLocationQr,
  doctorCreateRoomQr,
  doctorRevokeMyQr,
  getDoctorQrWorkspace,
  verifyLocationQr,
} from '@/core/data/location-qr-repository';
import type { IndoorObjectType } from '@/core/domain/indoor-types';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function usePublishedIndoorMap(branchId: string | undefined) {
  const freshRequest = useRef(true);
  const previousBranch = useRef<string | undefined>(undefined);
  const query = useQuery(branchId ? `indoor:published:${branchId}` : null, () => {
    const fresh = freshRequest.current || previousBranch.current !== branchId;
    freshRequest.current = false;
    previousBranch.current = branchId;
    return getPublishedIndoorMap(branchId!, { fresh });
  });
  const reloadQuery = query.reload;
  const reload = useCallback(() => { freshRequest.current = true; reloadQuery(); }, [reloadQuery]);
  useEffect(() => {
    if (!branchId) return;
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') reload(); });
    const timer = setInterval(() => { if (!AppState.currentState || AppState.currentState === 'active') reload(); }, 60_000);
    return () => { listener.remove(); clearInterval(timer); };
  }, [branchId, reload]);
  return { ...query, reload };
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

export function useAdminCheckBuildingDependencies() {
  return useMutation(adminCheckBuildingDependencies);
}

export function useAdminSetBuildingStatus() {
  return useMutation(adminSetBuildingStatus);
}

export function useAdminDeleteBuilding() {
  return useMutation(adminDeleteBuilding);
}

export function useAdminSaveFloor() {
  return useMutation(adminSaveFloor);
}

export function useAdminCheckFloorDependencies() {
  return useMutation(adminCheckFloorDependencies);
}

export function useAdminSetFloorStatus() {
  return useMutation(adminSetFloorStatus);
}

export function useAdminDeleteFloor() {
  return useMutation(adminDeleteFloor);
}

export function useAdminCloneFloor() {
  return useMutation(adminCloneFloor);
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

export function useAdminUnpublishMap() {
  return useMutation(adminUnpublishMapVersion);
}

export function useAdminDeleteMapVersion() {
  return useMutation(adminDeleteMapVersion);
}

export function useAdminRollbackMap() {
  return useMutation(adminRollbackMapVersion);
}

export function useAdminRestoreVersionAsNew() {
  return useMutation(adminRestoreVersionAsNew);
}

export function useAdminExportMapJson() {
  return useMutation(adminExportMapJson);
}

export function useAdminImportMapJson() {
  return useMutation(adminImportMapJson);
}

export function useAdminToggleEdgeStatus() {
  return useMutation(adminToggleEdgeOpenStatus);
}

export function useAdminCreateQr() {
  return useMutation(adminCreateQrLocation);
}

export function useAdminUploadFloorplan() {
  return useMutation(adminUploadFloorplanImage);
}

// ---------- Unified Location & Doctor QR Hooks ----------

export function useAdminLocationQrs(adminId: string | undefined, branchId?: string) {
  return useQuery(
    adminId ? `location-qr:admin:${adminId}:${branchId ?? 'all'}` : null,
    () => adminListLocationQrs(adminId!, branchId),
  );
}

export function useAdminLocationQrHistory(adminId: string | undefined, branchId?: string, qrId?: string) {
  return useQuery(
    adminId ? `location-qr:history:${adminId}:${branchId ?? 'all'}:${qrId ?? 'all'}` : null,
    () => adminListLocationQrHistory(adminId!, branchId, qrId),
  );
}

export const useAdminDeleteLocationQr = () => useMutation(adminDeleteLocationQr);
export const useAdminCreateLocationQr = () => useMutation(adminCreateLocationQr);
export const useAdminUpdateLocationQr = () => useMutation(adminUpdateLocationQr);
export const useAdminRevokeLocationQr = () => useMutation(adminRevokeLocationQr);
export const useAdminReplaceLocationQr = () => useMutation(adminReplaceLocationQr);
export const useAdminReactivateLocationQr = () => useMutation(adminReactivateLocationQr);

export function useDoctorQrWorkspace(userId: string | undefined) {
  return useQuery(
    userId ? `location-qr:doctor:${userId}` : null,
    () => getDoctorQrWorkspace(userId!),
  );
}

export const useDoctorCreateRoomQr = () => useMutation(doctorCreateRoomQr);
export const useDoctorRevokeMyQr = () => useMutation(doctorRevokeMyQr);
export const useVerifyLocationQr = () => useMutation(verifyLocationQr);

// ---------- Doctor Location Assignment Hooks ----------

export function useDoctorLocationAssignments(doctorId: string | undefined) {
  return useQuery(
    doctorId ? `doctor-location-assignments:${doctorId}` : null,
    () => listDoctorLocationAssignments(doctorId),
  );
}

export function usePublishedMapRoomDoctors(branchId: string | undefined) {
  return useQuery(
    branchId ? `indoor:room-doctors:${branchId}` : null,
    () => listPublishedMapRoomDoctors(branchId!),
  );
}

export const useAdminSaveDoctorAssignment = () => useMutation(adminSaveDoctorLocationAssignment);
export const useAdminDeleteDoctorAssignment = () => useMutation(adminDeleteDoctorLocationAssignment);
export const useDoctorChangeMyRoom = () => useMutation(doctorChangeMyRoom);
