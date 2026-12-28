import type {
  IndoorMapStatus,
  IndoorNavEdgeType,
  IndoorNavNodeType,
  IndoorObjectType,
  IndoorPositionSource,
  IndoorRouteCriteria,
  IndoorStepAction,
  IndoorVerificationStatus,
} from '@/core/domain/indoor-types';
import type { EntityLifecycleStatus } from '@/core/domain/types';
import type { IconName } from '@/shared/ui/icon';

export const ENTITY_STATUS_LABEL: Record<EntityLifecycleStatus, { label: string; color: string; bg: string }> = {
  draft: { label: 'Bản nháp', color: '#92400E', bg: '#FEF3C7' },
  active: { label: 'Đang hoạt động', color: '#065F46', bg: '#D1FAE5' },
  inactive: { label: 'Tạm ngưng', color: '#B45309', bg: '#FFEDD5' },
  archived: { label: 'Đã lưu trữ', color: '#475569', bg: '#F1F5F9' },
  deleted: { label: 'Đã xóa', color: '#991B1B', bg: '#FEE2E2' },
};

export const VERIFICATION_STATUS_LABEL: Record<IndoorVerificationStatus, { label: string; color: string; bg: string }> = {
  sample: { label: 'MẪU (chưa xác minh)', color: '#9A3412', bg: '#FFEDD5' },
  draft: { label: 'Bản nháp', color: '#92400E', bg: '#FEF3C7' },
  verified: { label: 'Đã xác minh thực tế', color: '#065F46', bg: '#D1FAE5' },
};

export const INDOOR_OBJECT_META: Record<
  IndoorObjectType,
  { label: string; shortLabel: string; icon: IconName; fill: string; border: string; text: string }
> = {
  room: { label: 'Phòng khám', shortLabel: 'Phòng', icon: 'medkit-outline', fill: '#E8F4FD', border: '#1B74B8', text: '#0F4C81' },
  doctor_office: { label: 'Phòng bác sĩ', shortLabel: 'P. Bác sĩ', icon: 'person-outline', fill: '#E0E7FF', border: '#4338CA', text: '#312E81' },
  ultrasound: { label: 'Phòng siêu âm', shortLabel: 'Siêu âm', icon: 'radio-outline', fill: '#ECFEFF', border: '#0891B2', text: '#164E63' },
  xray: { label: 'Phòng chụp X-quang', shortLabel: 'X-Quang', icon: 'scan-outline', fill: '#F5F3FF', border: '#6D28D9', text: '#4C1D95' },
  corridor: { label: 'Hành lang', shortLabel: 'Hành lang', icon: 'walk-outline', fill: '#F1F5F9', border: '#CBD5E1', text: '#475569' },
  wall: { label: 'Tường ngăn', shortLabel: 'Tường', icon: 'remove-outline', fill: '#334155', border: '#1E293B', text: '#FFFFFF' },
  waiting_area: { label: 'Khu chờ', shortLabel: 'Khu chờ', icon: 'people-outline', fill: '#FEF3C7', border: '#D97706', text: '#92400E' },
  entrance: { label: 'Lối vào', shortLabel: 'Lối vào', icon: 'enter-outline', fill: '#DCFCE7', border: '#16A34A', text: '#14532D' },
  exit: { label: 'Lối ra', shortLabel: 'Lối ra', icon: 'exit-outline', fill: '#DCFCE7', border: '#15803D', text: '#14532D' },
  emergency_exit: { label: 'Lối thoát hiểm', shortLabel: 'Thoát hiểm', icon: 'warning-outline', fill: '#FEE2E2', border: '#DC2626', text: '#991B1B' },
  door: { label: 'Cửa ra vào', shortLabel: 'Cửa', icon: 'open-outline', fill: '#E0F2FE', border: '#0284C7', text: '#0C4A6E' },
  elevator: { label: 'Thang máy', shortLabel: 'Thang máy', icon: 'swap-vertical-outline', fill: '#EDE9FE', border: '#7C3AED', text: '#4C1D95' },
  stairs: { label: 'Cầu thang bộ', shortLabel: 'Cầu thang', icon: 'trending-up-outline', fill: '#FFEDD5', border: '#EA580C', text: '#7C2D12' },
  escalator: { label: 'Thang cuốn', shortLabel: 'Thang cuốn', icon: 'arrow-up-outline', fill: '#FCE7F3', border: '#DB2777', text: '#831843' },
  restroom: { label: 'Nhà vệ sinh', shortLabel: 'WC', icon: 'water-outline', fill: '#E0F2FE', border: '#0284C7', text: '#0C4A6E' },
  pharmacy: { label: 'Nhà thuốc', shortLabel: 'Nhà thuốc', icon: 'bandage-outline', fill: '#D1FAE5', border: '#059669', text: '#064E3B' },
  lab: { label: 'Phòng xét nghiệm', shortLabel: 'Xét nghiệm', icon: 'flask-outline', fill: '#F3E8FF', border: '#9333EA', text: '#581C87' },
  reception: { label: 'Khu tiếp đón', shortLabel: 'Tiếp đón', icon: 'desktop-outline', fill: '#CCFBF1', border: '#0D9488', text: '#134E4A' },
  payment: { label: 'Quầy thanh toán', shortLabel: 'Thanh toán', icon: 'card-outline', fill: '#FEF9C3', border: '#CA8A04', text: '#713F12' },
  emergency: { label: 'Cấp cứu', shortLabel: 'Cấp cứu', icon: 'pulse-outline', fill: '#FEE2E2', border: '#DC2626', text: '#7F1D1D' },
  parking: { label: 'Bãi đỗ xe', shortLabel: 'Bãi xe', icon: 'car-outline', fill: '#E2E8F0', border: '#64748B', text: '#1E293B' },
  outdoor_walkway: { label: 'Lối đi bộ ngoài trời', shortLabel: 'Lối đi bộ', icon: 'footsteps-outline', fill: '#ECFDF5', border: '#10B981', text: '#065F46' },
  utility: { label: 'Tiện ích khác', shortLabel: 'Tiện ích', icon: 'cafe-outline', fill: '#FEF3C7', border: '#B45309', text: '#78350F' },
  restricted_area: { label: 'Khu vực hạn chế', shortLabel: 'Khu cấm', icon: 'ban-outline', fill: '#FECACA', border: '#B91C1C', text: '#7F1D1D' },
  wheelchair_path: { label: 'Lối đi xe lăn', shortLabel: 'Xe lăn', icon: 'accessibility-outline', fill: '#DBEAFE', border: '#2563EB', text: '#1E40AF' },
  qr_point: { label: 'Điểm QR', shortLabel: 'QR', icon: 'qr-code-outline', fill: '#F3E8FF', border: '#7C3AED', text: '#4C1D95' },
  waypoint: { label: 'Điểm định vị', shortLabel: 'Định vị', icon: 'navigate-outline', fill: '#CCFBF1', border: '#0D9488', text: '#134E4A' },
  junction: { label: 'Điểm giao nhau', shortLabel: 'Giao lộ', icon: 'git-merge-outline', fill: '#E0E7FF', border: '#4F46E5', text: '#312E81' },
  landmark: { label: 'Mốc nhận biết', shortLabel: 'Mốc', icon: 'flag-outline', fill: '#F1F5F9', border: '#64748B', text: '#334155' },
};

export const INDOOR_NODE_LABEL: Record<IndoorNavNodeType, string> = {
  corridor: 'Giao điểm hành lang',
  room_door: 'Cửa phòng',
  entrance: 'Lối vào chính',
  exit: 'Lối ra',
  elevator: 'Thang máy',
  stairs: 'Cầu thang bộ',
  escalator: 'Thang cuốn',
  connector: 'Điểm nối khu vực / tòa nhà',
  landmark: 'Mốc nhận biết',
  qr_point: 'Điểm quét QR',
};

export const INDOOR_EDGE_LABEL: Record<IndoorNavEdgeType, string> = {
  corridor: 'Hành lang',
  doorway: 'Cửa ra vào',
  elevator: 'Thang máy (liên tầng)',
  stairs: 'Cầu thang bộ (liên tầng)',
  escalator: 'Thang cuốn (liên tầng)',
  bridge: 'Cầu nối tòa nhà',
  outdoor_link: 'Lối đi ngoài trời nối tòa',
};

export const INDOOR_STATUS_LABEL: Record<IndoorMapStatus, { label: string; color: string; bg: string }> = {
  draft: { label: 'Bản nháp', color: '#92400E', bg: '#FEF3C7' },
  saved: { label: 'Đã lưu (chưa xuất bản)', color: '#1D4ED8', bg: '#DBEAFE' },
  published: { label: 'Đã xuất bản chính thức', color: '#065F46', bg: '#D1FAE5' },
  archived: { label: 'Đã lưu trữ', color: '#475569', bg: '#F1F5F9' },
};

export const INDOOR_CRITERIA_OPTIONS: { id: IndoorRouteCriteria; label: string; shortLabel: string; icon: IconName }[] = [
  { id: 'shortest', label: 'Đường ngắn nhất', shortLabel: 'Ngắn nhất', icon: 'flash-outline' },
  { id: 'prefer_elevator', label: 'Ưu tiên thang máy', shortLabel: 'Thang máy', icon: 'swap-vertical-outline' },
  { id: 'wheelchair', label: 'Xe lăn / Tiếp cận', shortLabel: 'Xe lăn', icon: 'accessibility-outline' },
  { id: 'fewest_floor_changes', label: 'Ít đổi tầng nhất', shortLabel: 'Ít đổi tầng', icon: 'layers-outline' },
];

export const INDOOR_STEP_ICON: Record<IndoorStepAction, IconName> = {
  start: 'location',
  straight: 'arrow-up',
  turn_left: 'return-up-back',
  turn_right: 'return-up-forward',
  slight_left: 'arrow-back',
  slight_right: 'arrow-forward',
  u_turn: 'refresh',
  take_elevator: 'swap-vertical',
  take_stairs: 'trending-up',
  take_escalator: 'arrow-up-circle',
  change_building: 'business-outline',
  arrive: 'flag',
};

export const POSITION_SOURCE_META: Record<IndoorPositionSource, { label: string; tone: 'success' | 'info' | 'warning' }> = {
  qr_verified: { label: 'Vị trí xác thực từ QR nội viện', tone: 'success' },
  manual_landmark: { label: 'Vị trí xuất phát chọn thủ công', tone: 'info' },
  outdoor_gps_only: { label: 'GPS ngoài trời (không dùng định vị phòng)', tone: 'warning' },
  beacon_hardware: { label: 'Bluetooth Beacon', tone: 'success' },
  wifi_hardware: { label: 'Wi-Fi Positioning', tone: 'success' },
  uwb_hardware: { label: 'UWB Positioning', tone: 'success' },
};

export const QUICK_AMENITY_FILTERS: { type: IndoorObjectType; label: string; icon: IconName }[] = [
  { type: 'restroom', label: 'Nhà vệ sinh', icon: 'water-outline' },
  { type: 'pharmacy', label: 'Nhà thuốc', icon: 'bandage-outline' },
  { type: 'elevator', label: 'Thang máy', icon: 'swap-vertical-outline' },
  { type: 'stairs', label: 'Cầu thang', icon: 'trending-up-outline' },
  { type: 'reception', label: 'Tiếp đón', icon: 'desktop-outline' },
  { type: 'payment', label: 'Thanh toán', icon: 'card-outline' },
  { type: 'waiting_area', label: 'Khu chờ', icon: 'people-outline' },
  { type: 'lab', label: 'Xét nghiệm', icon: 'flask-outline' },
  { type: 'ultrasound', label: 'Siêu âm', icon: 'radio-outline' },
  { type: 'xray', label: 'X-Quang', icon: 'scan-outline' },
  { type: 'emergency_exit', label: 'Thoát hiểm', icon: 'warning-outline' },
  { type: 'entrance', label: 'Lối vào/ra', icon: 'enter-outline' },
];

export const FLOOR_COLOR_PALETTE = ['#0B7A75', '#1B74B8', '#7C3AED', '#D97706', '#DC2626'] as const;

export function floorAccentColor(floorNumber: number): string {
  const idx = Math.abs(floorNumber - 1) % FLOOR_COLOR_PALETTE.length;
  return FLOOR_COLOR_PALETTE[idx];
}
