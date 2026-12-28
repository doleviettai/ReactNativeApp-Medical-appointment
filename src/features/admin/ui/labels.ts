import type { FormError } from '../model/forms';

/** Vietnamese texts for admin form validation codes (web: DoctorForm / PatientForm messages). */
export const FORM_ERROR: Record<FormError, string> = {
  EMAIL: 'Email không hợp lệ',
  NAME: 'Nhập họ và tên (ít nhất 2 ký tự)',
  PHONE: 'Số điện thoại gồm 10 số, bắt đầu bằng 0',
  PHONE_REQUIRED: 'Số điện thoại gồm 10 số, bắt đầu bằng 0',
  SPECIALTY: 'Chọn chuyên khoa',
  BRANCH: 'Chọn chi nhánh làm việc đang hoạt động',
  BUILDING: 'Chọn tòa nhà thuộc chi nhánh đã chọn',
  FLOOR: 'Chọn tầng có bản đồ nội viện đã xuất bản',
  ROOM: 'Chọn phòng khám hợp lệ trên bản đồ nội viện đã xuất bản',
  YEARS: 'Số năm từ 0 đến 60',
  FEE: 'Nhập phí khám (VND), tối thiểu 1.000',
  DOB: 'Ngày sinh dạng dd/mm/yyyy, không sau hôm nay',
  SPECIALTY_NAME: 'Nhập tên chuyên khoa',
};
