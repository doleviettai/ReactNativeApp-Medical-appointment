import type { LocationState, PlatformEnvironment } from '@/core/domain/location-rules';

export interface LocationStateCopy {
  badge: string;
  title: string;
  description: string;
  actionHint: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
}

/**
 * Patient-friendly Vietnamese copy for all 15 distinct Location & Permission states.
 * Never exposes technical jargon or collapses errors into a single generic message.
 */
export const LOCATION_STATE_COPY: Record<LocationState, LocationStateCopy> = {
  not_requested: {
    badge: 'Chưa bật định vị',
    title: 'Cho phép xác định vị trí của bạn',
    description:
      'Để tìm đường từ vị trí hiện tại đến bệnh viện, vui lòng cho phép ứng dụng truy cập vị trí.',
    actionHint: 'Ứng dụng chỉ dùng vị trí khi bạn bấm tìm đường và sẽ dừng ngay khi bạn thoát.',
    tone: 'info',
  },
  requesting_permission: {
    badge: 'Đang xin quyền…',
    title: 'Đang chờ bạn xác nhận quyền vị trí',
    description: 'Vui lòng chọn "Cho phép" trên hộp thoại của trình duyệt hoặc điện thoại.',
    actionHint: 'Nếu không thấy hộp thoại, hãy kiểm tra biểu tượng ổ khóa trên thanh địa chỉ.',
    tone: 'info',
  },
  granted_precise: {
    badge: 'GPS chính xác',
    title: 'Đã cấp quyền định vị chính xác',
    description: 'Ứng dụng đã sẵn sàng xác định vị trí và dẫn đường đến bệnh viện.',
    actionHint: '',
    tone: 'success',
  },
  granted_approximate: {
    badge: 'Vị trí gần đúng',
    title: 'Đang sử dụng vị trí gần đúng',
    description:
      'Thiết bị hiện chỉ cung cấp vị trí ước lượng khu vực. Bạn vẫn có thể tiếp tục xem khoảng cách hoặc chọn điểm xuất phát chính xác trên bản đồ.',
    actionHint: 'Để dẫn đường từng ngã rẽ chính xác hơn, hãy bật "Vị trí chính xác" trong cài đặt.',
    tone: 'warning',
  },
  denied: {
    badge: 'Đã từ chối quyền',
    title: 'Bạn đã từ chối quyền truy cập vị trí',
    description:
      'Bạn đã từ chối quyền vị trí. Hãy bật quyền vị trí trong cài đặt trình duyệt hoặc điện thoại, hoặc chọn điểm xuất phát thủ công.',
    actionHint: 'Bạn vẫn có thể tìm địa chỉ hoặc chạm trực tiếp trên bản đồ để xem tuyến đường.',
    tone: 'warning',
  },
  blocked: {
    badge: 'Quyền bị chặn',
    title: 'Quyền vị trí đang bị chặn trên thiết bị',
    description:
      'Trình duyệt hoặc hệ điều hành đang chặn quyền vị trí cho ứng dụng này nên hộp thoại xin quyền sẽ không hiện lại.',
    actionHint: 'Hãy mở cài đặt theo hướng dẫn bên dưới để bật lại, hoặc chọn vị trí thủ công.',
    tone: 'danger',
  },
  gps_unavailable: {
    badge: 'GPS không khả dụng',
    title: 'Không thể nhận tín hiệu GPS',
    description:
      'Dịch vụ vị trí (Location Services) trên điện thoại có thể đang tắt hoặc khu vực hiện tại bị che khuất tín hiệu.',
    actionHint: 'Hãy bật Dịch vụ vị trí trong Cài đặt điện thoại, di chuyển ra khu vực thoáng hơn hoặc chọn vị trí trên bản đồ.',
    tone: 'warning',
  },
  unsupported: {
    badge: 'Chưa hỗ trợ GPS',
    title: 'Thiết bị hoặc kết nối chưa hỗ trợ định vị trực tiếp',
    description:
      'Trình duyệt hiện tại không hỗ trợ GPS hoặc đang mở qua kết nối không phải HTTPS (bảo mật).',
    actionHint: 'Hãy mở ứng dụng qua HTTPS hoặc chọn địa chỉ / chạm điểm xuất phát trực tiếp trên bản đồ.',
    tone: 'info',
  },
  locating: {
    badge: 'Đang định vị…',
    title: 'Đang xác định vị trí hiện tại của bạn',
    description: 'Vui lòng giữ điện thoại ổn định trong giây lát…',
    actionHint: 'Nếu ở trong nhà kín, quá trình định vị có thể mất 5–10 giây.',
    tone: 'info',
  },
  located: {
    badge: 'GPS ổn định',
    title: 'Đã xác định vị trí của bạn',
    description: 'Tín hiệu định vị ổn định và sẵn sàng dẫn đường đến phòng khám.',
    actionHint: '',
    tone: 'success',
  },
  low_accuracy: {
    badge: 'Tín hiệu yếu',
    title: 'Tín hiệu vị trí chưa đủ chính xác',
    description:
      'Tín hiệu vị trí chưa đủ chính xác. Hãy di chuyển đến khu vực thoáng hơn hoặc chọn vị trí trên bản đồ.',
    actionHint: 'Khi ở bên trong tòa nhà, GPS ngoài trời thường bị nhiễu — hãy dùng mã QR nội viện.',
    tone: 'warning',
  },
  signal_lost: {
    badge: 'Mất tín hiệu GPS',
    title: 'Tạm thời mất tín hiệu GPS',
    description: 'Không nhận được cập nhật vị trí mới trong hơn 15 giây.',
    actionHint: 'Hãy kiểm tra Dịch vụ vị trí vẫn đang bật hoặc di chuyển ra ngoài khu vực hầm/nhà kín.',
    tone: 'danger',
  },
  timeout: {
    badge: 'Hết thời gian chờ',
    title: 'Quá thời gian chờ lấy vị trí',
    description: 'Thiết bị mất quá nhiều thời gian để xác định tọa độ GPS.',
    actionHint: 'Bấm "Thử lại" khi ra khu vực thoáng hơn, hoặc chọn điểm xuất phát thủ công bên dưới.',
    tone: 'warning',
  },
  network_error: {
    badge: 'Mất kết nối mạng',
    title: 'Không có kết nối Internet',
    description: 'Cần kết nối Wi-Fi hoặc 4G/5G để tải nền bản đồ và tính tuyến đường thực tế.',
    actionHint: 'Kiểm tra lại kết nối mạng rồi bấm "Thử lại".',
    tone: 'warning',
  },
  map_service_error: {
    badge: 'Lỗi dịch vụ bản đồ',
    title: 'Dịch vụ bản đồ hoặc tìm đường tạm gián đoạn',
    description: 'Máy chủ bản đồ/định tuyến hiện không phản hồi hoặc đang quá tải.',
    actionHint: 'Vui lòng thử lại sau ít phút hoặc gọi trực tiếp hotline phòng khám để được hỗ trợ.',
    tone: 'danger',
  },
};

/** Platform-specific step-by-step instructions to re-enable blocked Location permissions. */
export function getPermissionRecoverySteps(env: PlatformEnvironment): string {
  switch (env) {
    case 'ios_safari':
      return 'Trên iPhone (Safari): Mở Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị (Bật) → Trang web Safari → chọn "Hỏi hoặc Khi dùng ứng dụng" và bật "Vị trí chính xác".';
    case 'android_chrome':
      return 'Trên Chrome Android: Chạm biểu tượng khóa / cài đặt cạnh thanh địa chỉ → Quyền → Vị trí → chọn "Cho phép", đồng thời bật Vị trí (GPS) trên thanh thông báo điện thoại.';
    case 'android_firefox':
      return 'Trên Firefox Android: Chạm biểu tượng khóa cạnh thanh địa chỉ → Xóa quyền vị trí đã chặn → tải lại trang và chọn "Cho phép".';
    case 'android_samsung':
      return 'Trên Samsung Internet: Mở Menu (≡) → Cài đặt → Trang web và tải xuống → Quyền trang web → Vị trí → cho phép trang này.';
    case 'ios_native':
      return 'Trên iPhone: Bấm "Mở cài đặt" bên dưới → Vị trí → chọn "Khi dùng ứng dụng" và bật "Vị trí chính xác".';
    case 'android_native':
      return 'Trên Android: Bấm "Mở cài đặt" bên dưới → Quyền → Vị trí → chọn "Chỉ cho phép khi dùng ứng dụng" và bật "Dùng vị trí chính xác".';
    case 'desktop_web':
    default:
      return 'Trên trình duyệt: Nhấn vào biểu tượng ổ khóa / cài đặt trang web cạnh thanh địa chỉ → chọn Vị trí → chuyển sang "Cho phép", sau đó bấm "Thử lại".';
  }
}

export const INDOOR_GPS_DISCLAIMER =
  'GPS có thể không xác định chính xác vị trí trong tòa nhà. Vui lòng quét mã QR gần nhất hoặc chọn vị trí hiện tại trên sơ đồ.';
