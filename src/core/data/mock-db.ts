/**
 * In-memory mock database with the same shape as the Supabase tables of the original web app.
 * Seeded relative to "today" (clinic time) so the demo always has upcoming/past/today data.
 * TODO: replace with Supabase (see clinic-repository.ts) — this file then becomes test fixtures.
 */
import { slotInstant } from '../domain/appointment-rules';
import { addDays, clinicDate } from '../utils/format';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentStatus,
  Doctor,
  EventAction,
  Profile,
  Role,
  Specialty,
  TimeSlot,
} from '../domain/types';

export interface MockDb {
  profiles: Profile[];
  specialties: Specialty[];
  doctors: Doctor[];
  slots: TimeSlot[];
  appointments: Appointment[];
  events: AppointmentEvent[];
  /** profile id → password (mock only; real auth lives in Supabase). */
  passwords: Record<string, string>;
}

export const DEMO_ACCOUNTS = {
  patient: { email: 'benhnhan@cliniccare.vn', password: 'cliniccare123' },
  doctor: { email: 'bacsi@cliniccare.vn', password: 'cliniccare123' },
  admin: { email: 'admin@cliniccare.vn', password: 'cliniccare123' },
} as const;

/** Seed data only (the admin cancel dialog has its own preset list in the UI layer). */
const SEED_CANCEL_REASONS = [
  'Bệnh nhân bận việc đột xuất',
  'Trùng lịch cá nhân',
  'Đổi sang bác sĩ khác',
  'Bác sĩ có lịch công tác',
  'Đã khỏi bệnh',
  'Đặt nhầm ngày',
];
const SEED_REASONS = [
  'Khám sức khỏe định kỳ.',
  'Sốt, ho kéo dài 3 ngày.',
  'Đau đầu, chóng mặt buổi sáng.',
  'Tái khám theo hẹn.',
  'Mẩn ngứa, nổi mề đay.',
  'Đau họng, khàn tiếng.',
  'Đau bụng âm ỉ sau ăn.',
  'Kiểm tra răng định kỳ, ê buốt răng.',
  'Trẻ biếng ăn, chậm tăng cân.',
  'Mất ngủ, mệt mỏi kéo dài.',
];
const SEED_NOTES = [
  'Tình trạng ổn định. Tiếp tục theo dõi, tái khám sau 1 tháng.',
  'Kê đơn 5 ngày, uống nhiều nước, nghỉ ngơi hợp lý.',
  'Chỉ định xét nghiệm máu tổng quát, hẹn đọc kết quả sau 2 ngày.',
  'Hướng dẫn chế độ ăn, hạn chế muối và đồ chiên rán.',
  'Không phát hiện bất thường. Duy trì vận động đều đặn.',
];

/** Deterministic PRNG so the demo data is the same on every reload. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MORNING = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00'];
const AFTERNOON = ['13:30', '14:00', '14:30', '15:00', '15:30', '16:00'];

function plus30(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + 30;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function createMockDb(now: Date = new Date()): MockDb {
  const today = clinicDate(now);
  const stamp = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();

  const profile = (
    id: string,
    full_name: string,
    email: string,
    role: Profile['role'],
    extra: Partial<Profile> = {},
  ): Profile => ({
    id,
    email,
    full_name,
    phone: '',
    role,
    date_of_birth: '',
    gender: '',
    address: '',
    avatar_url: '',
    created_at: stamp(24 * 120),
    updated_at: stamp(24 * 30),
    ...extra,
  });

  const specialties: Specialty[] = (
    [
      ['s1', 'Tim mạch', 'Khám, tầm soát và điều trị các bệnh lý tim mạch, tăng huyết áp, rối loạn nhịp tim.'],
      ['s2', 'Nội tổng quát', 'Khám sức khỏe tổng quát, tư vấn và điều trị các bệnh nội khoa thường gặp.'],
      ['s3', 'Da liễu', 'Điều trị mụn, viêm da, dị ứng và chăm sóc da chuyên sâu.'],
      ['s4', 'Nhi khoa', 'Chăm sóc sức khỏe toàn diện cho trẻ sơ sinh, trẻ nhỏ và thanh thiếu niên.'],
      ['s5', 'Tai Mũi Họng', 'Khám và điều trị viêm xoang, viêm họng, viêm tai giữa và các bệnh lý TMH.'],
      ['s6', 'Răng Hàm Mặt', 'Khám răng định kỳ, điều trị sâu răng, nha chu và tư vấn chỉnh nha.'],
      ['s7', 'Mắt', 'Khám khúc xạ, điều trị viêm kết mạc và tầm soát bệnh lý võng mạc.'],
    ] as const
  ).map(([id, name, description], i) => ({ id, name, description, created_at: stamp(24 * (200 - i * 10)) }));

  const doctorRows: [string, string, string, number, number, string, string, Profile['gender']][] = [
    ['d1', 'BS. Trần Thị Bích Ngọc', 's1', 15, 350_000, 'P.201', 'Nguyên bác sĩ khoa Tim mạch bệnh viện tuyến trung ương. Thế mạnh: tăng huyết áp, suy tim, rối loạn nhịp.', 'female'],
    ['d2', 'BS. Nguyễn Văn Hùng', 's2', 12, 250_000, 'P.105', 'Hơn 12 năm khám và điều trị nội khoa tổng quát, đái tháo đường, rối loạn mỡ máu.', 'male'],
    ['d3', 'BS. Lê Minh Châu', 's3', 8, 300_000, 'P.302', 'Chuyên điều trị mụn trứng cá, viêm da cơ địa và các bệnh da liễu thẩm mỹ.', 'female'],
    ['d4', 'BS. Phạm Thu Hà', 's4', 10, 280_000, 'P.110', 'Bác sĩ Nhi khoa tận tâm, chuyên dinh dưỡng và bệnh hô hấp ở trẻ em.', 'female'],
    ['d5', 'BS. Hoàng Quốc Bảo', 's5', 6, 220_000, 'P.207', 'Điều trị viêm xoang, viêm họng mạn tính, nội soi Tai Mũi Họng.', 'male'],
    ['d6', 'BS. Đỗ Thanh Tâm', 's6', 9, 300_000, 'P.308', 'Chuyên nha tổng quát, điều trị tủy và phục hình răng.', 'male'],
    ['d7', 'BS. Vũ Đức Anh', 's1', 5, 300_000, 'P.203', 'Siêu âm tim, tầm soát bệnh mạch vành và tư vấn phòng ngừa tim mạch.', 'male'],
  ];

  const profiles: Profile[] = [
    profile('u-p1', 'Nguyễn Minh Anh', DEMO_ACCOUNTS.patient.email, 'patient', {
      phone: '0912345678',
      date_of_birth: '1995-04-12',
      gender: 'female',
      address: '12 Nguyễn Trãi, Quận 1, TP. Hồ Chí Minh',
    }),
    profile('u-p2', 'Lê Văn Khoa', 'khoa.le@example.com', 'patient', { phone: '0903111222', date_of_birth: '1988-09-02', gender: 'male' }),
    profile('u-p3', 'Trần Thị Mai', 'mai.tran@example.com', 'patient', { phone: '0938222333', date_of_birth: '1972-01-20', gender: 'female' }),
    profile('u-p4', 'Phạm Gia Huy', 'huy.pham@example.com', 'patient', { phone: '0977333444', date_of_birth: '2001-06-15', gender: 'male' }),
    profile('u-p5', 'Đặng Thu Trang', 'trang.dang@example.com', 'patient', { phone: '0965444555', date_of_birth: '1990-11-30', gender: 'female' }),
    profile('u-p6', 'Bùi Văn Long', 'long.bui@example.com', 'patient', { phone: '0918555666', date_of_birth: '1965-03-08', gender: 'male' }),
    profile('u-p7', 'Võ Ngọc Hân', 'han.vo@example.com', 'patient', { phone: '0932666777', date_of_birth: '2015-08-21', gender: 'female', address: '45 Lê Lợi, Quận 3, TP. Hồ Chí Minh', created_at: stamp(24 * 12) }),
    profile('u-p8', 'Ngô Minh Quân', 'quan.ngo@example.com', 'patient', { phone: '0941777888', date_of_birth: '1983-12-05', gender: 'male', created_at: stamp(24 * 8) }),
    profile('u-p9', 'Lý Thanh Thảo', 'thao.ly@example.com', 'patient', { phone: '0956888999', date_of_birth: '1999-02-14', gender: 'female', created_at: stamp(24 * 20) }),
    profile('u-p10', 'Trương Văn Phát', '', 'patient', { phone: '0987999000', date_of_birth: '1958-07-30', gender: 'male', address: 'Bệnh nhân đến khám trực tiếp', created_at: stamp(24 * 4) }),
    profile('u-p11', 'Hồ Thị Yến', 'yen.ho@example.com', 'patient', { phone: '0909000111', date_of_birth: '1977-10-10', gender: 'female', created_at: stamp(24 * 45) }),
    profile('u-p12', 'Châu Gia Bảo', 'bao.chau@example.com', 'patient', { phone: '0919111222', date_of_birth: '2010-05-01', gender: 'other', created_at: stamp(24 * 2) }),
    profile('u-admin', 'Quản trị hệ thống', DEMO_ACCOUNTS.admin.email, 'admin', { phone: '0280000000', created_at: stamp(24 * 365) }),
    ...doctorRows.map(([id, name, , , , , , gender], i) =>
      profile('u-' + id, name, i === 0 ? DEMO_ACCOUNTS.doctor.email : `${id}@cliniccare.vn`, 'doctor', {
        phone: `090${i}123456`.slice(0, 10),
        gender,
      }),
    ),
  ];

  const doctors: Doctor[] = doctorRows.map(([id, , specialty_id, years_experience, consultation_fee, room, bio]) => ({
    id,
    profile_id: 'u-' + id,
    specialty_id,
    bio,
    room,
    years_experience,
    consultation_fee,
    // d7 is inactive so the admin portal shows the "Ngừng hoạt động" state.
    is_active: id !== 'd7',
    created_at: stamp(24 * (180 - Number(id.slice(1)) * 15)),
  }));

  const slots: TimeSlot[] = [];
  for (const doctor of doctors) {
    for (let offset = -28; offset < 14; offset++) {
      const date = addDays(today, offset);
      for (const start of [...MORNING, ...AFTERNOON]) {
        slots.push({
          id: `${doctor.id}-${date}-${start.replace(':', '')}`,
          doctor_id: doctor.id,
          slot_date: date,
          start_time: start + ':00',
          end_time: plus30(start) + ':00',
          is_booked: false,
        });
      }
    }
  }

  const appointments: Appointment[] = [];
  let seq = 1000;
  /** Books the slot of (doctor, today + dayOffset, time) if it is still free. */
  function book(
    patient: string,
    doctor: string,
    dayOffset: number,
    time: string,
    status: AppointmentStatus,
    extra: Partial<Appointment> = {},
  ) {
    const date = addDays(today, dayOffset);
    const slot = slots.find((s) => s.doctor_id === doctor && s.slot_date === date && s.start_time.startsWith(time));
    if (!slot || slot.is_booked) return;
    if (appointments.some((a) => a.slot_id === slot.id)) return;
    const clash = appointments.some((a) => {
      if (a.patient_id !== patient || a.status === 'cancelled') return false;
      const other = slots.find((s) => s.id === a.slot_id);
      return other?.slot_date === slot.slot_date && other.start_time === slot.start_time;
    });
    if (clash) return;
    slot.is_booked = status !== 'cancelled';
    const created = stamp(24 * Math.max(1, 3 - dayOffset));
    appointments.push({
      id: String(++seq),
      patient_id: patient,
      doctor_id: doctor,
      slot_id: slot.id,
      status,
      reason: '',
      doctor_note: '',
      cancel_reason: '',
      checked_in_at: null,
      started_at: null,
      completed_at: null,
      created_at: created,
      updated_at: created,
      ...extra,
    });
  }

  // Demo patient (u-p1)
  book('u-p1', 'd1', 2, '09:00', 'confirmed', { reason: 'Đau tức ngực nhẹ khi leo cầu thang, kéo dài khoảng 1 tuần.' });
  book('u-p1', 'd3', 5, '14:00', 'pending', { reason: 'Nổi mẩn đỏ ở tay sau khi đổi bột giặt.' });
  book('u-p1', 'd2', -5, '08:30', 'completed', {
    reason: 'Khám sức khỏe định kỳ.',
    doctor_note: 'Các chỉ số trong giới hạn bình thường. Tái khám sau 6 tháng, duy trì vận động 30 phút mỗi ngày.',
    checked_in_at: stamp(24 * 5 + 1),
    started_at: stamp(24 * 5 + 0.8),
    completed_at: stamp(24 * 5 + 0.5),
  });
  book('u-p1', 'd4', -3, '10:00', 'cancelled', { reason: 'Tư vấn dinh dưỡng cho bé.', cancel_reason: 'Có việc bận đột xuất, muốn dời lịch hẹn.' });

  // Demo doctor (d1) — today's workflow in every stage
  book('u-p2', 'd1', 0, '08:00', 'completed', {
    reason: 'Tái khám tăng huyết áp.',
    doctor_note: 'Huyết áp ổn định 125/80. Tiếp tục phác đồ hiện tại.',
    checked_in_at: stamp(3),
    started_at: stamp(2.8),
    completed_at: stamp(2.5),
  });
  book('u-p3', 'd1', 0, '08:30', 'confirmed', { reason: 'Hồi hộp, đánh trống ngực về đêm.', checked_in_at: stamp(1.2), started_at: stamp(0.4) });
  book('u-p4', 'd1', 0, '09:00', 'confirmed', { reason: 'Khó thở khi gắng sức.', checked_in_at: stamp(0.5) });
  book('u-p5', 'd1', 0, '09:30', 'confirmed', { reason: 'Kiểm tra định kỳ sau đặt stent.' });
  book('u-p6', 'd1', 0, '16:00', 'pending', { reason: 'Đau ngực trái âm ỉ.' });
  book('u-p2', 'd1', 1, '08:30', 'pending', { reason: 'Muốn đo điện tim.' });
  book('u-p3', 'd1', 3, '09:00', 'pending', { reason: 'Tư vấn chế độ ăn cho người bệnh tim.' });
  book('u-p5', 'd1', -1, '10:00', 'completed', {
    reason: 'Đau đầu, chóng mặt.',
    doctor_note: 'Thiếu ngủ kéo dài. Hướng dẫn nghỉ ngơi, hẹn đo Holter huyết áp.',
    checked_in_at: stamp(26),
    started_at: stamp(25.8),
    completed_at: stamp(25.5),
  });
  book('u-p6', 'd1', -1, '14:00', 'no_show', { reason: 'Tái khám.' });
  book('u-p4', 'd1', -2, '15:00', 'cancelled', { reason: 'Khám tim mạch.', cancel_reason: 'Bệnh nhân yêu cầu hủy lịch' });

  // Four weeks of history + two weeks ahead for the other doctors (admin dashboard / reports).
  // The demo patient (u-p1) and today's schedule of the demo doctor (d1) stay hand-curated.
  const rnd = mulberry32(20261115);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(rnd() * items.length)];
  const crowd = profiles.filter((p) => p.role === 'patient' && p.id !== 'u-p1').map((p) => p.id);
  const times = [...MORNING, ...AFTERNOON];
  for (let offset = -28; offset < 14; offset++) {
    for (const doctor of doctors) {
      if (doctor.id === 'd1' && offset >= -2 && offset <= 3) continue;
      const count = Math.floor(rnd() * (offset < 0 ? 4 : 3));
      for (let i = 0; i < count; i++) {
        const time = pick(times);
        const r = rnd();
        const status: AppointmentStatus =
          offset < 0
            ? r < 0.68 ? 'completed' : r < 0.84 ? 'cancelled' : 'no_show'
            : offset === 0
              ? r < 0.5 ? 'confirmed' : r < 0.85 ? 'pending' : 'cancelled'
              : r < 0.45 ? 'pending' : r < 0.9 ? 'confirmed' : 'cancelled';
        const slotStart = Date.parse(`${addDays(today, offset)}T${time}:00+07:00`);
        const at = (minutes: number) => new Date(slotStart + minutes * 60_000).toISOString();
        const duration = 12 + Math.floor(rnd() * 20);
        book(pick(crowd), doctor.id, offset, time, status, {
          reason: pick(SEED_REASONS),
          cancel_reason: status === 'cancelled' ? pick(SEED_CANCEL_REASONS) : '',
          doctor_note: status === 'completed' ? pick(SEED_NOTES) : '',
          checked_in_at: status === 'completed' ? at(-10) : null,
          started_at: status === 'completed' ? at(2) : null,
          completed_at: status === 'completed' ? at(2 + duration) : null,
          created_at: new Date(slotStart - (1 + Math.floor(rnd() * 6)) * 86_400_000).toISOString(),
        });
      }
    }
  }
  // Seeds may have been created "in the future" relative to now for today's slots; clamp them.
  for (const a of appointments) {
    if (a.created_at > now.toISOString()) a.created_at = stamp(1);
    a.updated_at = a.completed_at ?? a.created_at;
  }

  return {
    profiles,
    specialties,
    doctors,
    slots,
    appointments,
    events: seedEvents(appointments, slots),
    passwords: {
      'u-p1': DEMO_ACCOUNTS.patient.password,
      'u-d1': DEMO_ACCOUNTS.doctor.password,
      'u-admin': DEMO_ACCOUNTS.admin.password,
    },
  };
}

/** Rebuilds a plausible audit trail from each seeded appointment's final state. */
function seedEvents(appointments: readonly Appointment[], slots: readonly TimeSlot[]): AppointmentEvent[] {
  const events: AppointmentEvent[] = [];
  let seq = 0;
  for (const a of appointments) {
    const slot = slots.find((s) => s.id === a.slot_id);
    if (!slot) continue;
    const startMs = slotInstant(slot);
    const createdMs = Date.parse(a.created_at);
    const push = (action: EventAction, actor: Role, atMs: number, reason = '') =>
      events.push({
        id: `e${++seq}`,
        appointment_id: a.id,
        patient_id: a.patient_id,
        doctor_id: a.doctor_id,
        action,
        actor_role: actor,
        reason,
        old_slot_id: null,
        new_slot_id: a.slot_id,
        created_at: new Date(Math.max(createdMs, atMs)).toISOString(),
      });
    push('created', 'patient', createdMs);
    const confirmed = a.status !== 'pending' && !(a.status === 'cancelled' && !a.checked_in_at && Number(a.id) % 2 === 0);
    if (confirmed) push('confirm', 'doctor', createdMs + 3_600_000);
    if (a.checked_in_at) push('check_in', 'doctor', Date.parse(a.checked_in_at));
    if (a.started_at) push('start', 'doctor', Date.parse(a.started_at));
    if (a.status === 'completed') push('complete', 'doctor', Date.parse(a.completed_at ?? a.updated_at));
    if (a.status === 'cancelled') push('cancel', Number(a.id) % 3 === 0 ? 'doctor' : 'patient', Math.min(startMs, Date.parse(a.updated_at) + 7_200_000), a.cancel_reason);
    if (a.status === 'no_show') push('no_show', 'doctor', startMs + 30 * 60_000);
  }
  return events.sort((x, y) => y.created_at.localeCompare(x.created_at));
}
