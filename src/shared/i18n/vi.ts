/**
 * Vietnamese UI strings that map domain codes to labels (texts taken from the ClinicCare web app).
 * Core/model layers return codes; only UI layers import this file.
 */
import type { DoctorStage } from '@/core/domain/appointment-rules';
import type { ProfileFieldError, RegisterFieldError } from '@/core/domain/profile-rules';
import type { SlotLock, SlotPlanError } from '@/core/domain/slot-rules';
import type { AppointmentStatus, EventAction, Gender, Role } from '@/core/domain/types';
import type { AppErrorCode } from '@/core/errors';

export const STATUS_META: Record<AppointmentStatus, { label: string; color: string; bg: string; text: string }> = {
  pending: { label: 'Chờ duyệt', color: '#F59E0B', bg: '#FEF3C7', text: '#B45309' },
  confirmed: { label: 'Đã xác nhận', color: '#16A34A', bg: '#DCFCE7', text: '#15803D' },
  completed: { label: 'Hoàn thành', color: '#64748B', bg: '#F1F5F9', text: '#475569' },
  cancelled: { label: 'Đã hủy', color: '#DC2626', bg: '#FEE2E2', text: '#B91C1C' },
  no_show: { label: 'Vắng mặt', color: '#7C3AED', bg: '#EDE9FE', text: '#6D28D9' },
};

export const DOCTOR_STAGE_META: Record<DoctorStage, { label: string; color: string; bg: string; text: string }> = {
  pending: { ...STATUS_META.pending, label: 'Chờ xác nhận' },
  confirmed: { ...STATUS_META.confirmed, label: 'Sắp khám' },
  waiting: { label: 'Đã đến · Chờ khám', color: '#0EA5E9', bg: '#E0F2FE', text: '#0369A1' },
  ongoing: { label: 'Đang khám', color: '#2563EB', bg: '#DBEAFE', text: '#1D4ED8' },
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
