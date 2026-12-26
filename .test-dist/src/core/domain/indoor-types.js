"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AMENITY_OBJECT_TYPES = exports.OBJECT_TYPES_REQUIRING_ROOM_META = void 0;
exports.OBJECT_TYPES_REQUIRING_ROOM_META = new Set([
    'room',
]);
exports.AMENITY_OBJECT_TYPES = new Set([
    'restroom',
    'pharmacy',
    'elevator',
    'stairs',
    'escalator',
    'reception',
    'waiting_area',
    'lab',
    'payment',
    'emergency',
    'exit',
    'entrance',
    'parking',
]);
