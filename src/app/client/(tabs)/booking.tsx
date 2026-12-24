import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';

import { isSlotBookable } from '@/core/domain/appointment-rules';
import { addDays, clinicDate, fmtDate, fmtVND, timeLabel, weekdayOf } from '@/core/utils/format';
import { useBookAppointment, useDoctors, useSlots, useSpecialties } from '@/features/patient/hooks/use-patient';
import { filterDoctors } from '@/features/patient/model/patient-selectors';
import { BookingStepper, DateStrip, SlotGrid } from '@/features/patient/ui/booking-parts';
import { DoctorOption } from '@/features/patient/ui/doctor-card';
import { useProfile } from '@/features/profile/hooks/use-profile';
import { ERROR_MESSAGE, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, Notice, Skeleton, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Divider } from '@/shared/ui/misc';
import { listContentStyle, Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Step = 1 | 2 | 3;
interface Booked {
  doctor: string;
  date: string;
  time: string;
  room: string;
}

const longDate = (iso: string) => `${WEEKDAY_LONG[weekdayOf(iso)]}, ${fmtDate(iso)}`;

/**
 * FR-06: 3-step booking (web: /client/booking?doctor_id=…), tuned for older patients:
 * the "Tiếp tục / Quay lại" buttons stay fixed at the bottom, every specialty is visible
 * without swiping, only free times are shown, and success is a full screen instead of a toast.
 */
export default function BookingScreen() {
  const params = useLocalSearchParams<{ doctorId?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { data: profile } = useProfile(user?.id ?? '');
  const doctors = useDoctors();
  const specialties = useSpecialties();
  const booking = useBookAppointment();

  const [step, setStep] = useState<Step>(1);
  const [specialtyId, setSpecialtyId] = useState('all');
  const [doctorId, setDoctorId] = useState(params.doctorId ?? '');
  const [date, setDate] = useState(() => clinicDate());
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState('');
  const [booked, setBooked] = useState<Booked | null>(null);

  // Pre-select a doctor passed from "Danh sách bác sĩ" (adjust state during render instead of an effect).
  const [lastParam, setLastParam] = useState(params.doctorId);
  if (params.doctorId !== lastParam) {
    setLastParam(params.doctorId);
    if (params.doctorId) {
      setDoctorId(params.doctorId);
      setSlotId('');
      setBooked(null);
      setStep(2);
    }
  }

  const slots = useSlots(doctorId || undefined, date);
  const selectedDoctor = doctors.data?.find((d) => d.doctor.id === doctorId) ?? null;
  const selectedSlot = slots.data?.find((s) => s.id === slotId && isSlotBookable(s)) ?? null;
  // Never show a step whose prerequisites are missing.
  const effectiveStep: Step = !selectedDoctor ? 1 : step === 3 && !selectedSlot ? 2 : step;

  function reset() {
    setStep(1);
    setSpecialtyId('all');
    setDoctorId('');
    setSlotId('');
    setReason('');
    setDate(clinicDate());
    setBooked(null);
    router.setParams({ doctorId: undefined });
  }

  function chooseSpecialty(id: string) {
    setSpecialtyId(id);
    if (id !== 'all' && selectedDoctor && selectedDoctor.doctor.specialty_id !== id) {
      setDoctorId('');
      setSlotId('');
    }
  }

  async function confirm() {
    if (!user || !selectedSlot || !selectedDoctor) return;
    const result = await booking.run(user.id, selectedSlot.id, reason.trim() || 'Khám bệnh');
    if (result.ok) {
      setBooked({
        doctor: selectedDoctor.profile.full_name,
        date: longDate(selectedSlot.slot_date),
        time: timeLabel(selectedSlot.start_time),
        room: selectedDoctor.doctor.room,
      });
      return;
    }
    toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    if (['SLOT_TAKEN', 'SLOT_PAST', 'SELF_OVERLAP'].includes(result.code)) {
      setSlotId('');
      setStep(2);
      slots.reload();
    }
  }

  // ---------- Success ----------
  if (booked) {
    return (
      <Screen scroll>
        <View style={styles.success}>
          <View style={[styles.successIcon, { backgroundColor: theme.successSoft }]}>
            <Icon name="checkmark-circle" size={72} color="success" />
          </View>
          <ThemedText type="title" style={styles.center}>
            Đặt lịch thành công!
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.center}>
            Phòng khám sẽ gọi điện cho bạn để xác nhận lịch hẹn.
          </ThemedText>
        </View>
        <Card style={styles.summary}>
          <SummaryRow label="Bác sĩ" value={booked.doctor} />
          <SummaryRow label="Ngày khám" value={booked.date} />
          <SummaryRow label="Giờ khám" value={booked.time} big />
          {booked.room ? <SummaryRow label="Phòng khám" value={booked.room} /> : null}
        </Card>
        <Notice tone="info" icon="information-circle-outline">
          Vui lòng đến trước giờ hẹn 15 phút và mang theo giấy tờ tùy thân.
        </Notice>
        <Button
          title="Xem lịch hẹn của tôi"
          size="lg"
          icon="calendar"
          fullWidth
          onPress={() => {
            reset();
            router.navigate('/client/appointments');
          }}
        />
        <Button
          title="Về trang chủ"
          size="lg"
          variant="secondary"
          icon="home-outline"
          fullWidth
          onPress={() => {
            reset();
            router.navigate('/client');
          }}
        />
      </Screen>
    );
  }

  // ---------- Step 1: specialty + doctor ----------
  if (effectiveStep === 1) {
    const list = filterDoctors(doctors.data ?? [], specialtyId, '');
    return (
      <Screen>
        <FlatList
          data={doctors.loading && !doctors.data ? [] : list}
          keyExtractor={(c) => c.doctor.id}
          contentContainerStyle={listContentStyle}
          ListHeaderComponent={
            <View style={styles.gap}>
              <BookingStepper step={1} />
              <ThemedText type="heading">Bạn muốn khám chuyên khoa nào?</ThemedText>
              <View style={styles.chips}>
                {[{ id: 'all', name: 'Tất cả' }, ...(specialties.data ?? [])].map((s) => (
                  <FilterChip key={s.id} label={s.name} selected={specialtyId === s.id} onPress={() => chooseSpecialty(s.id)} />
                ))}
              </View>
              <ThemedText type="heading">Chạm để chọn một bác sĩ:</ThemedText>
              {doctors.loading && !doctors.data ? <SkeletonList count={3} height={96} /> : null}
            </View>
          }
          renderItem={({ item }) => (
            <DoctorOption
              card={item}
              selected={item.doctor.id === doctorId}
              onPress={() => {
                setDoctorId(item.doctor.id);
                setSlotId('');
              }}
            />
          )}
          ListEmptyComponent={doctors.data ? <EmptyState icon="people-outline" title="Chưa có bác sĩ thuộc chuyên khoa này" /> : undefined}
        />
        <BottomBar>
          {selectedDoctor ? (
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              Đã chọn: <ThemedText type="smallBold">{selectedDoctor.profile.full_name}</ThemedText>
            </ThemedText>
          ) : null}
          <Button
            title={selectedDoctor ? 'Tiếp tục' : 'Hãy chọn một bác sĩ ở trên'}
            size="lg"
            iconRight={selectedDoctor ? 'arrow-forward' : undefined}
            disabled={!selectedDoctor}
            onPress={() => setStep(2)}
            fullWidth
          />
        </BottomBar>
      </Screen>
    );
  }

  const doctor = selectedDoctor!;

  // ---------- Step 2: date + time ----------
  if (effectiveStep === 2) {
    const free = (slots.data ?? []).filter((s) => isSlotBookable(s)).length;
    const lastDay = addDays(clinicDate(), 13);
    return (
      <Screen>
        <ScrollView contentContainerStyle={listContentStyle}>
          <BookingStepper step={2} />
          <Card style={styles.doctorLine}>
            <ThemedText style={styles.flex}>
              Khám với <ThemedText type="heading">{doctor.profile.full_name}</ThemedText>
            </ThemedText>
            <Button title="Đổi" variant="secondary" size="sm" onPress={() => setStep(1)} accessibilityLabel="Đổi bác sĩ" />
          </Card>

          <ThemedText type="heading">1. Chọn ngày khám</ThemedText>
          <DateStrip
            value={date}
            onChange={(d) => {
              setDate(d);
              setSlotId('');
            }}
          />

          <ThemedText type="heading">2. Chọn giờ khám ({longDate(date)})</ThemedText>
          {slots.loading && !slots.data ? (
            <Skeleton height={140} />
          ) : free === 0 ? (
            <EmptyState
              icon="time-outline"
              title="Ngày này không còn giờ trống"
              description="Vui lòng chọn ngày khác."
              action={
                date < lastDay ? (
                  <Button
                    title="Xem ngày tiếp theo"
                    iconRight="arrow-forward"
                    variant="secondary"
                    onPress={() => {
                      setDate(addDays(date, 1));
                      setSlotId('');
                    }}
                  />
                ) : undefined
              }
            />
          ) : (
            <SlotGrid slots={slots.data ?? []} selectedId={slotId} onSelect={setSlotId} />
          )}
        </ScrollView>
        <BottomBar>
          {selectedSlot ? (
            <ThemedText type="small" themeColor="textSecondary">
              Đã chọn:{' '}
              <ThemedText type="smallBold">
                {timeLabel(selectedSlot.start_time)}, {longDate(selectedSlot.slot_date)}
              </ThemedText>
            </ThemedText>
          ) : null}
          <View style={styles.nav}>
            <Button title="Quay lại" variant="secondary" size="lg" icon="arrow-back" onPress={() => setStep(1)} style={styles.back} />
            <Button
              title={selectedSlot ? 'Tiếp tục' : 'Chọn giờ khám'}
              size="lg"
              iconRight={selectedSlot ? 'arrow-forward' : undefined}
              disabled={!selectedSlot}
              onPress={() => setStep(3)}
              style={styles.flex}
            />
          </View>
        </BottomBar>
      </Screen>
    );
  }

  // ---------- Step 3: review + send ----------
  const slot = selectedSlot!;
  return (
    <Screen>
      <ScrollView contentContainerStyle={listContentStyle} keyboardShouldPersistTaps="handled">
        <BookingStepper step={3} />
        <ThemedText themeColor="textSecondary">Vui lòng kiểm tra lại thông tin trước khi gửi.</ThemedText>
        <Card style={styles.summary}>
          <SummaryRow label="Bác sĩ" value={doctor.profile.full_name} />
          {doctor.specialty ? <SummaryRow label="Chuyên khoa" value={doctor.specialty.name} /> : null}
          <Divider />
          <SummaryRow label="Ngày khám" value={longDate(slot.slot_date)} />
          <SummaryRow label="Giờ khám" value={`${timeLabel(slot.start_time)} – ${timeLabel(slot.end_time)}`} big />
          {doctor.doctor.room ? <SummaryRow label="Phòng khám" value={doctor.doctor.room} /> : null}
          <SummaryRow label="Giá khám" value={fmtVND(doctor.doctor.consultation_fee)} />
        </Card>

        <Card style={styles.summary}>
          <SummaryRow label="Người khám" value={profile?.full_name || user?.full_name || '—'} />
          <SummaryRow label="Số điện thoại" value={profile?.phone || 'Chưa có'} />
          {profile && !profile.phone ? (
            <Notice tone="warning" icon="call-outline">
              Bạn chưa có số điện thoại. Hãy cập nhật ở mục “Tài khoản” để phòng khám gọi xác nhận.
            </Notice>
          ) : (
            <ThemedText type="small" themeColor="textSecondary">
              Phòng khám sẽ gọi số này để xác nhận lịch hẹn.
            </ThemedText>
          )}
        </Card>

        <TextField
          label="Bạn thấy không khỏe ở đâu? (không bắt buộc)"
          placeholder="Ví dụ: đau đầu, ho 3 ngày nay…"
          multiline
          value={reason}
          onChangeText={setReason}
          maxLength={1000}
        />
      </ScrollView>
      <BottomBar>
        <View style={styles.nav}>
          <Button title="Quay lại" variant="secondary" size="lg" icon="arrow-back" disabled={booking.busy} onPress={() => setStep(2)} style={styles.back} />
          <Button title="Gửi đặt lịch" variant="success" size="lg" icon="checkmark" loading={booking.busy} onPress={confirm} style={styles.flex} />
        </View>
      </BottomBar>
    </Screen>
  );
}

/** Fixed bottom area so the main button is always visible without scrolling. */
function BottomBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.bottomBar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>{children}</View>;
}

function SummaryRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.summaryRow}>
      <ThemedText themeColor="textSecondary" style={styles.summaryLabel}>
        {label}
      </ThemedText>
      <ThemedText type={big ? 'subtitle' : 'heading'} themeColor={big ? 'primary' : 'text'} style={styles.flex}>
        {value}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: Spacing.three },
  center: { textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  doctorLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  nav: { flexDirection: 'row', gap: Spacing.two },
  back: { flexBasis: '35%' },
  bottomBar: { borderTopWidth: 1, paddingHorizontal: Spacing.three, paddingVertical: Spacing.three - 4, gap: Spacing.two },
  summary: { gap: Spacing.three - 4 },
  summaryRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.three, flexWrap: 'wrap' },
  summaryLabel: { minWidth: 120 },
  success: { alignItems: 'center', gap: Spacing.three, paddingTop: Spacing.four },
  successIcon: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center' },
});
