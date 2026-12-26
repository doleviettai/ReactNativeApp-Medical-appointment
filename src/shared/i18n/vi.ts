/**
 * Vietnamese UI strings that map domain codes to labels (texts taken from the ClinicCare web app).
 * Core/model layers return codes; only UI layers import this file.
 */
import type { DoctorStage } from '@/core/domain/appointment-rules';
import type { ProfileFieldError, RegisterFieldError } from '@/core/domain/profile-rules';
import type { SlotLock, SlotPlanError } from '@/core/domain/slot-rules';
import type { AppointmentStatus, EventAction, Gender, Role } from '@/core/domain/types';
import type { AppErrorCode } from '@/core/errors';

import type { StatusTone } from '@/shared/theme/theme';

export const STATUS_META: Record<
  AppointmentStatus,
  { label: string; tone: StatusTone; color: string; bg: string; text: string }
> = {
  pending: { label: 'Chờ xác nhận', tone: 'warning', color: '#C97A10', bg: '#FEF5E7', text: '#945706' },
  confirmed: { label: 'Đã xác nhận', tone: 'success', color: '#0E8A5F', bg: '#E7F7F0', text: '#0A6646' },
  completed: { label: 'Hoàn thành', tone: 'neutral', color: '#5A6F7D', bg: '#EEF3F6', text: '#3E525F' },
  cancelled: { label: 'Đã hủy', tone: 'danger', color: '#C93B3B', bg: '#FDECEC', text: '#9E2626' },
  no_show: { label: 'Vắng mặt', tone: 'purple', color: '#6D4AC4', bg: '#F1ECFC', text: '#5333A3' },
};

export const DOCTOR_STAGE_META: Record<
  DoctorStage,
  { label: string; tone: StatusTone; color: string; bg: string; text: string }
> = {
  pending: STATUS_META.pending,
  confirmed: STATUS_META.confirmed,
  waiting: { label: 'Đã đến · Chờ khám', tone: 'info', color: '#0284C7', bg: '#E6F4FE', text: '#0369A1' },
  ongoing: { label: 'Đang khám', tone: 'info', color: '#0B7A75', bg: '#E6F4F3', text: '#075955' },
  completed: STATUS_META.completed,
  cancelled: STATUS_META.cancelled,
  no_show: STATUS_META.no_show,
};

export const GENDER_LABEL: Record<Gender | '', string> = { male: 'Nam', female: 'Nữ', other: 'Khác', '': 'Chưa cập nhật' };

export const WEEKDAY_SHORT = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
export const WEEKDAY_MINI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** One plain sentence per status for patients ("what does this mean for me?"). */
export const PATIENT_STATUS_HELP: Record<AppointmentStatus, string> = {
  pending: 'Phòng khám sẽ gọi điện để xác nhận lịch này.',
  confirmed: 'Lịch đã được xác nhận. Vui lòng đến trước giờ hẹn 15 phút.',
  completed: 'Bạn đã khám xong.',
  cancelled: 'Lịch hẹn này đã bị hủy.',
  no_show: 'Bạn đã không đến khám theo lịch này.',
};

export const ROLE_LABEL: Record<Role, string> = { admin: 'Quản trị viên', doctor: 'Bác sĩ', patient: 'Bệnh nhân' };

/** Web: modules/doctor/data.ts actionLabel. */
export const EVENT_LABEL: Record<EventAction, string> = {
  created: 'Đặt lịch',
  confirm: 'Xác nhận lịch',
  check_in: 'Tiếp nhận bệnh nhân',
  start: 'Bắt đầu khám',
  complete: 'Hoàn thành khám',
  cancel: 'Hủy lịch',
  no_show: 'Đánh dấu vắng',
  reschedule: 'Đổi lịch',
  save_note: 'Lưu ghi chú',
};

/** Preset reasons in the admin cancel dialog (web: admin/store/constants.ts). */
export const CANCEL_REASONS = [
  'Bệnh nhân bận việc đột xuất',
  'Trùng lịch cá nhân',
  'Đổi sang bác sĩ khác',
  'Bác sĩ có lịch công tác',
  'Đã khỏi bệnh',
  'Đặt nhầm ngày',
];

export const SLOT_PLAN_ERROR: Record<SlotPlanError, string> = {
  RANGE_INVALID: 'Chọn khoảng ngày hợp lệ (dd/mm/yyyy), ngày kết thúc không trước ngày bắt đầu.',
  RANGE_PAST: 'Không tạo khung giờ trong quá khứ.',
  RANGE_TOO_LONG: 'Tối đa 2 tháng mỗi lần tạo.',
  NO_WEEKDAY: 'Chọn ít nhất 1 ngày trong tuần.',
  TIME_INVALID: 'Nhập giờ dạng HH:mm, giờ kết thúc phải sau giờ bắt đầu.',
  TOO_SHORT: 'Khoảng thời gian ngắn hơn độ dài một khung.',
  REST_INVALID: 'Giờ nghỉ chưa hợp lệ.',
  TOO_MANY: 'Quá nhiều khung giờ trong một lần. Thu hẹp khoảng ngày hoặc giờ khám.',
};

export const SLOT_LOCK_LABEL: Record<SlotLock, string> = {
  BOOKED: 'Khung giờ đã có lịch hẹn nên không thể xóa.',
  HAS_HISTORY: 'Khung giờ còn được tham chiếu bởi lịch hẹn đã hủy.',
  PAST: 'Khung giờ đã qua hoặc đang diễn ra.',
  ABSENCE_LOCKED: 'Khung giờ đang bị khóa do bác sĩ nghỉ đột xuất.',
};
export const WEEKDAY_LONG = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

export const ERROR_MESSAGE: Record<AppErrorCode, { title: string; description: string }> = {
  INVALID_CREDENTIALS: { title: 'Đăng nhập không thành công', description: 'Email hoặc mật khẩu chưa đúng.' },
  EMAIL_TAKEN: { title: 'Email đã được sử dụng', description: 'Vui lòng đăng nhập hoặc dùng email khác.' },
  NOT_FOUND: { title: 'Không tìm thấy dữ liệu', description: 'Dữ liệu có thể đã bị thay đổi. Vui lòng tải lại.' },
  FORBIDDEN: { title: 'Không có quyền truy cập', description: 'Tài khoản của bạn không được phép thực hiện thao tác này.' },
  SLOT_TAKEN: { title: 'Khung giờ đã có người đặt', description: 'Khung giờ đã được đặt bởi người khác, vui lòng chọn khung giờ khác.' },
  SLOT_PAST: { title: 'Khung giờ đã qua', description: 'Vui lòng chọn một khung giờ khác trong tương lai.' },
  SELF_OVERLAP: { title: 'Trùng lịch hẹn của bạn', description: 'Bạn đã có một lịch hẹn khác trùng với khung giờ này. Vui lòng chọn giờ khác.' },
  STATE_CHANGED: { title: 'Không thể hủy lịch hẹn', description: 'Không thể hủy lịch hẹn này (trạng thái đã thay đổi).' },
  CONFLICT: { title: 'Hồ sơ vừa được cập nhật ở phiên khác', description: 'Tải lại hồ sơ để kiểm tra trước khi lưu.' },
  ACTION_NOT_ALLOWED: { title: 'Thao tác không hợp lệ', description: 'Trạng thái lịch hẹn đã thay đổi. Vui lòng tải lại.' },
  ANOTHER_ONGOING: { title: 'Đang có ca khám khác', description: 'Hoàn thành ca đang khám trước khi bắt đầu ca mới.' },
  NOTE_REQUIRED: { title: 'Thiếu kết luận khám', description: 'Cần nhập ghi chú/kết luận trước khi hoàn thành.' },
  REASON_REQUIRED: { title: 'Thiếu lý do', description: 'Vui lòng nhập lý do.' },
  VALIDATION: { title: 'Thông tin chưa hợp lệ', description: 'Kiểm tra thông tin được đánh dấu trong biểu mẫu.' },
  NAME_TAKEN: { title: 'Tên đã tồn tại', description: 'Tên chuyên khoa đã tồn tại.' },
  IN_USE: { title: 'Không thể xóa', description: 'Dữ liệu vẫn đang được sử dụng. Hãy ngừng hoạt động để giữ lịch sử.' },
  NO_ACCOUNT: { title: 'Email chưa có tài khoản', description: 'Bác sĩ cần đăng ký tài khoản trước khi được thêm hồ sơ.' },
  ALREADY_DOCTOR: { title: 'Đã có hồ sơ bác sĩ', description: 'Tài khoản này đã có hồ sơ bác sĩ.' },
  SELF_ROLE: { title: 'Không thể đổi vai trò', description: 'Bạn không thể tự đổi vai trò của chính mình.' },
  ROLE_BLOCKED: {
    title: 'Không thể hạ vai trò',
    description: 'Bác sĩ đã có lịch hẹn. Hãy dùng “Ngừng hoạt động” để giữ lịch sử.',
  },
  SLOT_LOCKED: {
    title: 'Khung giờ đã bị khóa',
    description: 'Khung giờ này đã bị khóa do bác sĩ nghỉ đột xuất.',
  },
  DOCTOR_ABSENT: {
    title: 'Bác sĩ đang nghỉ',
    description: 'Không thể đặt hoặc phân công lịch vào thời gian bác sĩ nghỉ.',
  },
  DEPOSIT_REQUIRED: {
    title: 'Yêu cầu đặt cọc trước khi đặt lịch',
    description: 'Tài khoản thuộc diện yêu cầu đặt cọc theo chính sách chống vắng mặt của phòng khám.',
  },
  OFFLINE_NOT_ALLOWED: {
    title: 'Cần kết nối Internet',
    description: 'Thao tác này bắt buộc phải được hệ thống máy chủ xác thực trực tuyến.',
  },
  DUPLICATE_REQUEST: {
    title: 'Yêu cầu đã được xử lý',
    description: 'Hệ thống đã ghi nhận yêu cầu này trước đó và ngăn gửi trùng.',
  },
  INVALID_COORDINATES: {
    title: 'Tọa độ không hợp lệ',
    description: 'Vĩ độ phải từ -90 đến 90 và kinh độ phải từ -180 đến 180.',
  },
  PRESCRIPTION_SCHEDULE_INCOMPLETE: {
    title: 'Đơn thuốc chưa có giờ uống cụ thể',
    description: 'Bác sĩ chưa kê rõ các khung giờ uống thuốc nên hệ thống không tự suy đoán lịch nhắc.',
  },
  INDOOR_VERSION_LOCKED: {
    title: 'Phiên bản sơ đồ đang khóa',
    description: 'Không thể chỉnh sửa trực tiếp sơ đồ đã xuất bản hoặc lưu trữ. Hãy tạo bản nháp mới.',
  },
  INDOOR_MAP_INVALID: {
    title: 'Sơ đồ chưa hợp lệ để xuất bản',
    description: 'Sơ đồ còn lỗi định tuyến hoặc phòng chưa hợp lệ. Hãy kiểm tra danh sách lỗi trước khi xuất bản.',
  },
  NETWORK_ERROR: {
    title: 'Mất kết nối mạng',
    description: 'Không thể kết nối máy chủ. Thao tác sẽ được lưu vào hàng đợi đồng bộ.',
  },
  UNKNOWN: { title: 'Đã có lỗi xảy ra', description: 'Vui lòng thử lại.' },
};

export const PROFILE_FIELD_ERROR: Record<ProfileFieldError, string> = {
  NAME_LENGTH: 'Nhập họ tên từ 2 đến 100 ký tự.',
  PHONE_FORMAT: 'Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.',
  DOB_INVALID: 'Nhập ngày sinh hợp lệ (dd/mm/yyyy) từ năm 1900 đến hôm nay.',
  GENDER_INVALID: 'Chọn giới tính hợp lệ.',
  ADDRESS_LENGTH: 'Địa chỉ tối đa 500 ký tự.',
};

export const REGISTER_FIELD_ERROR: Record<RegisterFieldError, string> = {
  NAME_LENGTH: 'Nhập họ tên từ 2 đến 100 ký tự.',
  PHONE_REQUIRED_FORMAT: 'Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.',
  EMAIL_FORMAT: 'Nhập địa chỉ email hợp lệ.',
  PASSWORD_LENGTH: 'Mật khẩu cần từ 12 đến 128 ký tự.',
  PASSWORD_MISMATCH: 'Mật khẩu xác nhận chưa khớp.',
  AGREE_REQUIRED: 'Bạn cần đồng ý để tiếp tục.',
};
