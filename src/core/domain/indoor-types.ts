/**
 * Hospital Indoor Navigation (2D/3D) Domain Types (R5: pure TS, no React/RN/Expo imports).
 *
 * Hierarchy:
 *   Branch (Hospital / Chi nhánh)
 *     → IndoorBuilding (Tòa nhà / Khu vực)
 *       → IndoorFloor (Tầng)
 *         → IndoorMapObject (Phòng, tường, hành lang, thang máy, cầu thang, tiện ích, khu vực cấm...)
 *         → IndoorNavNode & IndoorNavEdge (Mạng lưới định tuyến Navigation Graph)
 *         → IndoorQrLocation (Điểm định vị QR xác thực)
 */

import type { EntityLifecycleStatus } from './types';

export type IndoorMapStatus = 'draft' | 'saved' | 'published' | 'archived';

export type IndoorVerificationStatus = 'sample' | 'draft' | 'verified';

export type MeasurementUnit = 'm' | 'cm' | 'mm';

export type IndoorObjectType =
  | 'wall'
  | 'corridor'
  | 'room'
  | 'doctor_office'
  | 'ultrasound'
  | 'xray'
  | 'waiting_area'
  | 'entrance'
  | 'exit'
  | 'emergency_exit'
  | 'door'
  | 'elevator'
  | 'stairs'
  | 'escalator'
  | 'restroom'
  | 'pharmacy'
  | 'lab'
  | 'reception'
  | 'payment'
  | 'emergency'
  | 'parking'
  | 'outdoor_walkway'
  | 'utility'
  | 'restricted_area'
  | 'wheelchair_path'
  | 'qr_point'
  | 'waypoint'
  | 'junction'
  | 'landmark';

export type IndoorNavNodeType =
  | 'corridor'
  | 'room_door'
  | 'entrance'
  | 'exit'
  | 'elevator'
  | 'stairs'
  | 'escalator'
  | 'connector'
  | 'landmark'
  | 'qr_point';

export type IndoorNavEdgeType =
  | 'corridor'
  | 'doorway'
  | 'elevator'
  | 'stairs'
  | 'escalator'
  | 'bridge'
  | 'outdoor_link';

export type IndoorRouteCriteria =
  | 'shortest'
  | 'fewest_floor_changes'
  | 'prefer_elevator'
  | 'wheelchair';

export type IndoorPositionSource =
  | 'qr_verified'
  | 'manual_landmark'
  | 'outdoor_gps_only'
  | 'beacon_hardware'
  | 'wifi_hardware'
  | 'uwb_hardware';

export interface IndoorBuilding {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  zone_name: string;
  description: string;
  expected_floors?: number;
  display_info?: string;
  sort_order: number;
  status?: EntityLifecycleStatus;
  is_active: boolean;
  archived_at?: string | null;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BuildingDependencies {
  floors: number;
  rooms: number;
  nodes: number;
  edges: number;
  qrs: number;
  doctors: number;
  appointments: number;
  canHardDelete: boolean;
}

export interface IndoorFloor {
  id: string;
  branch_id: string;
  building_id: string;
  code?: string;
  floor_number: number;
  name: string;
  description?: string;
  /** Physical floor dimensions in meters. */
  width_meters: number;
  height_meters: number;
  /** Physical floor-to-ceiling height in meters (shared by 2D metadata & 3D extrusion). */
  ceiling_height_meters?: number;
  /** Optional blueprint/image reference layer (must be digitized to be routable). */
  reference_image_uri: string;
  reference_image_opacity: number;
  reference_scale: number;
  /** Measurement calibration metadata. */
  calibration_unit?: MeasurementUnit;
  pixels_per_meter?: number;
  grid_size_meters?: number;
  verification_status?: IndoorVerificationStatus;
  sort_order: number;
  status?: EntityLifecycleStatus;
  is_active: boolean;
  archived_at?: string | null;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FloorDependencies {
  rooms: number;
  objects: number;
  nodes: number;
  edges: number;
  qrs: number;
  doctors: number;
  appointments: number;
  canHardDelete: boolean;
}

export interface IndoorMapVersion {
  id: string;
  branch_id: string;
  version_number: number;
  status: IndoorMapStatus;
  title: string;
  notes: string;
  /** Parent version ID if cloned from an existing version. */
  parent_version_id: string | null;
  created_by: string;
  saved_by?: string | null;
  saved_at?: string | null;
  min_corridor_width_meters?: number;
  verification_status?: IndoorVerificationStatus;
  published_by: string | null;
  published_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IndoorMapObject {
  id: string;
  map_version_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  object_type: IndoorObjectType;
  /** Bounding box in meters on the floor coordinate plane (origin top-left). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional rotation in degrees clockwise. */
  rotation_deg?: number;
  /** Optional physical ceiling/structure height in meters (only when relevant). */
  elevation_meters?: number | null;
  /** Optional structured metadata (e.g. stair stepCount, startFloor, endFloor, corridorType, accessible). */
  metadata?: Record<string, unknown>;
  /** Display room code (e.g., P.203, TM-01). Required for room objects. */
  code: string;
  /** Display name (e.g., Phòng khám Nội tổng quát 203). */
  name: string;
  /** Optional clinical metadata for search & appointment linking. */
  department: string;
  specialty_id: string | null;
  doctor_ids: string[];
  service_tags: string[];
  description: string;
  /** Whether users can walk through this object. Walls and restricted areas are false. */
  is_walkable: boolean;
  is_restricted: boolean;
  is_active: boolean;
  is_visible: boolean;
  /** Editor position lock (prevents accidental move/resize). */
  is_locked?: boolean;
  /** Optional custom display color hex (overrides default type fill/border). */
  color?: string;
  /** Optional custom icon name. */
  icon?: string;
  /** Optional linked floor ID (e.g., for vertical connectors / stairs / elevators). */
  linked_floor_id?: string | null;
  /** Whether dimensions/position are sample/draft or verified by Admin. */
  verification_status?: IndoorVerificationStatus;
  /** Navigation node directly outside this room/facility door. */
  entry_node_id: string | null;
  sort_order: number;
}

export interface IndoorNavNode {
  id: string;
  /** Stable physical anchor across cloned map versions. */
  anchor_key?: string;
  map_version_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  /** Coordinates in meters on the floor plane. */
  x: number;
  y: number;
  node_type: IndoorNavNodeType;
  label: string;
  /** Linked room/object ID if this node is a room doorway or facility anchor. */
  room_id: string | null;
  /** Shared shaft ID for vertical connectors (elevators, stairs, escalators) across floors. */
  connector_group_id: string | null;
  /** Whether patients can pick this node as a manual starting point when QR is unavailable. */
  is_public_start: boolean;
  is_active: boolean;
}

export interface IndoorNavEdge {
  id: string;
  map_version_id: string;
  branch_id: string;
  from_node_id: string;
  to_node_id: string;
  /** Physical distance in meters (vertical connectors use equivalent walking effort in meters). */
  distance_meters: number;
  edge_type: IndoorNavEdgeType;
  is_bidirectional: boolean;
  is_open: boolean;
  closed_reason: string;
  wheelchair_accessible: boolean;
  is_restricted: boolean;
  restriction_note: string;
}

export interface IndoorQrLocation {
  id: string;
  map_version_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  node_id: string;
  /** Signed/verified QR identifier, e.g. `CC-INDOOR:<branchId>:<id>:<checksum>`. */
  qr_code: string;
  label: string;
  location_hint: string;
  is_active: boolean;
  created_at: string;
}

export type IndoorMapChangeAction =
  | 'create_building'
  | 'update_building'
  | 'delete_building'
  | 'set_building_status'
  | 'create_floor'
  | 'update_floor'
  | 'delete_floor'
  | 'set_floor_status'
  | 'clone_floor'
  | 'create_draft'
  | 'save_draft'
  | 'publish_map'
  | 'rollback_map'
  | 'archive_map'
  | 'import_map'
  | 'toggle_edge_status'
  | 'create_qr'
  | 'deactivate_qr';

export interface IndoorMapChangeHistory {
  id: string;
  branch_id: string;
  map_version_id: string | null;
  action: IndoorMapChangeAction;
  actor_id: string;
  actor_name: string;
  summary: string;
  created_at: string;
}

/** Full self-contained indoor map payload for a specific branch and map version. */
export interface IndoorMapBundle {
  branchId: string;
  version: IndoorMapVersion;
  buildings: IndoorBuilding[];
  floors: IndoorFloor[];
  objects: IndoorMapObject[];
  nodes: IndoorNavNode[];
  edges: IndoorNavEdge[];
  qrLocations: IndoorQrLocation[];
}

export type IndoorValidationSeverity = 'error' | 'warning' | 'info';

export type IndoorValidationCode =
  | 'ROOM_MISSING_NAME'
  | 'ROOM_MISSING_CODE'
  | 'DUPLICATE_ROOM_CODE'
  | 'OUT_OF_FLOOR_BOUNDS'
  | 'INVALID_COORDINATES'
  | 'INVALID_SCALE'
  | 'ZERO_DIMENSION'
  | 'ROOM_OVERLAP'
  | 'CORRIDOR_TOO_NARROW'
  | 'DOOR_NOT_ADJACENT'
  | 'FLOOR_MISSING_BUILDING'
  | 'BUILDING_INACTIVE'
  | 'FLOOR_INACTIVE'
  | 'NO_ROOMS_DEFINED'
  | 'WHEELCHAIR_PATH_BROKEN'
  | 'DUPLICATE_NODE_COORDS'
  | 'ORPHAN_NODE'
  | 'DISCONNECTED_CORRIDOR'
  | 'UNLINKED_VERTICAL_CONNECTOR'
  | 'ROOM_UNREACHABLE_FROM_ENTRANCE'
  | 'EDGE_CROSSES_WALL'
  | 'EDGE_CROSSES_RESTRICTED_AREA'
  | 'IMAGE_ONLY_MAP_NOT_ROUTABLE'
  | 'NO_ENTRANCE_NODE'
  | 'ROOM_MISSING_ENTRY_NODE'
  | 'MAP_SUMMARY_INFO';

export interface IndoorValidationIssue {
  id: string;
  severity: IndoorValidationSeverity;
  code: IndoorValidationCode;
  floorId: string | null;
  buildingId: string | null;
  entityId: string | null;
  detail: string;
}

export interface IndoorValidationReport {
  isValid: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  issues: IndoorValidationIssue[];
}

export type IndoorStepAction =
  | 'start'
  | 'straight'
  | 'turn_left'
  | 'turn_right'
  | 'slight_left'
  | 'slight_right'
  | 'u_turn'
  | 'take_elevator'
  | 'take_stairs'
  | 'take_escalator'
  | 'change_building'
  | 'arrive';

export interface IndoorRouteStep {
  index: number;
  action: IndoorStepAction;
  distanceMeters: number;
  buildingId: string;
  buildingName: string;
  floorId: string;
  floorNumber: number;
  floorName: string;
  toFloorId?: string;
  toFloorNumber?: number;
  toFloorName?: string;
  fromNodeId: string;
  toNodeId: string;
  landmarkHint: string;
  /** Generated Vietnamese instruction from real graph geometry. */
  instructionVi: string;
  /** Concise Vietnamese TTS sentence. */
  voiceTextVi: string;
  edgeIds: string[];
  nodeIds: string[];
}

export interface IndoorRoute {
  branchId: string;
  mapVersionId: string;
  mapVersionNumber: number;
  criteria: IndoorRouteCriteria;
  startNodeId: string;
  destinationRoomId: string | null;
  destinationNodeId: string;
  destinationLabel: string;
  totalDistanceMeters: number;
  estimatedWalkSeconds: number;
  floorChanges: number;
  wheelchairAccessible: boolean;
  usesElevator: boolean;
  usesStairs: boolean;
  nodeIds: string[];
  edgeIds: string[];
  floorIdsVisited: string[];
  steps: IndoorRouteStep[];
  computedAtIso: string;
}

export type IndoorRouteErrorCode =
  | 'NO_PUBLISHED_MAP'
  | 'START_NODE_NOT_FOUND'
  | 'DESTINATION_NOT_FOUND'
  | 'ROOM_INACTIVE'
  | 'NO_ROUTE_FOUND'
  | 'NO_WHEELCHAIR_ROUTE'
  | 'ALL_PATHS_BLOCKED';

export type IndoorRouteResult =
  | { ok: true; route: IndoorRoute }
  | {
      ok: false;
      errorCode: IndoorRouteErrorCode;
      fallbackAvailable?: boolean;
      detail?: string;
      suggestedStarts?: { id: string; label: string }[];
    };

export interface ResolvedIndoorPosition {
  source: IndoorPositionSource;
  branchId: string;
  buildingId: string;
  floorId: string;
  nodeId: string;
  label: string;
  qrId?: string;
  mapVersionId: string;
  resolvedAtIso: string;
}

export interface IndoorRoomSearchResult {
  room: IndoorMapObject;
  building: IndoorBuilding;
  floor: IndoorFloor;
  branchId: string;
  mapVersionId: string;
  matchedDoctors: { id: string; name: string; specialtyName: string }[];
  score: number;
}

/**
 * Open adapter contract for future indoor positioning infrastructure (Bluetooth Beacons, Wi-Fi RTT, UWB).
 * Adapters MUST honestly report `available: false` when real hardware/infrastructure is absent.
 */
export interface IndoorPositioningAdapter {
  readonly kind: 'beacon' | 'wifi' | 'uwb';
  readonly displayName: string;
  isInfrastructureAvailable(): boolean;
  locate(bundle: IndoorMapBundle): Promise<ResolvedIndoorPosition | null>;
}

export const OBJECT_TYPES_REQUIRING_ROOM_META: ReadonlySet<IndoorObjectType> = new Set([
  'room',
  'doctor_office',
]);

export const AMENITY_OBJECT_TYPES: ReadonlySet<IndoorObjectType> = new Set([
  'restroom',
  'pharmacy',
  'elevator',
  'stairs',
  'escalator',
  'reception',
  'waiting_area',
  'lab',
  'ultrasound',
  'xray',
  'payment',
  'emergency',
  'emergency_exit',
  'exit',
  'entrance',
  'parking',
  'utility',
]);
