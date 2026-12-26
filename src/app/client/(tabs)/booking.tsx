import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';

import { isSlotBookable } from '@/core/domain/appointment-rules';
import { onlinePaymentOn, prepayAmount } from '@/core/domain/payment-rules';
import type { PayChoice } from '@/core/domain/types';
import { addDays, clinicDate, fmtDate, fmtVND, timeLabel, weekdayOf } from '@/core/utils/format';
import { useBillingAction, useDepositRequirement, usePaymentSettings } from '@/features/billing/hooks/use-billing';
import { payChoices } from '@/features/billing/model/billing';
import { PayChoiceCard } from '@/features/billing/ui/pay-choice-card';
import {
  useBookAppointment,
  useDoctors,
  useDoctorsAvailability,
  useSlots,
  useSpecialties,
} from '@/features/patient/hooks/use-patient';
import { filterDoctors } from '@/features/patient/model/patient-selectors';
import { BookingStepper, DateStrip, SlotGrid } from '@/features/patient/ui/booking-parts';
import { DoctorOption } from '@/features/patient/ui/doctor-card';
import { useProfile } from '@/features/profile/hooks/use-profile';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { MaxContentWidth, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, ErrorState, Notice, Skeleton, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Divider } from '@/shared/ui/misc';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Step = 1 | 2 | 3;
interface Booked {
  doctor: string;
  specialty: string;
  date: string;
  time: string;
  room: string;
  fee: number;
}

const longDate = (iso: string) => `${WEEKDAY_LONG[weekdayOf(iso)]}, ${fmtDate(iso)}`;

/**
 * FR-06: 3-step booking (web: /client/booking?doctor_id=…):
 * - Mobile / Tablet (< 1024px): 1-column stepped flow with fixed BottomBar.
 * - Desktop (>= 1024px): 2-column Split View — left picks doctor/date/slot, right shows live booking summary & CTAs.
 */
export default function BookingScreen() {
  const params = useLocalSearchParams<{ doctorId?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { width, isDesktop } = useResponsiveLayout();
  const desktopSummaryWidth = width >= 1200 ? 360 : 316;
  const contentStyle = useListContentStyle();
  const navigation = useNavigation<{ setParams: (params: { doctorId?: string }) => void }>();
  const { user } = useSession();
  const { isOnline, enqueueMutation } = useOffline();
  const { data: profile } = useProfile(user?.id ?? '');
  const doctors = useDoctors();
  const specialties = useSpecialties();
  const booking = useBookAppointment();
  const payFee = useBillingAction('payFee');
  const paymentSettings = usePaymentSettings();
  const deposit = useDepositRequirement(user?.id);

  const [step, setStep] = useState<Step>(params.doctorId ? 2 : 1);
  const [specialtyId, setSpecialtyId] = useState('all');
  const [doctorId, setDoctorId] = useState(params.doctorId ?? '');
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState('');
  const [booked, setBooked] = useState<Booked | null>(null);
  const [pickedPay, setPickedPay] = useState<PayChoice | null>(null);

  // Pre-select a doctor passed from "Đội ngũ bác sĩ" (adjust state during render instead of an effect).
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

  const doctorIds = useMemo(() => (doctors.data ?? []).map((c) => c.doctor.id), [doctors.data]);
  const availability = useDoctorsAvailability(doctorIds);
  // Until a day is picked: today, or tomorrow when this doctor has nothing left today.
  const date = pickedDate ?? addDays(clinicDate(), availability.data?.[doctorId]?.status === 'tomorrow' ? 1 : 0);
  const slots = useSlots(doctorId || undefined, date);
  const selectedDoctor = doctors.data?.find((d) => d.doctor.id === doctorId) ?? null;
  const selectedSlot = slots.data?.find((s) => s.id === slotId && isSlotBookable(s)) ?? null;
  const effectiveStep: Step = !selectedDoctor ? 1 : step === 3 && !selectedSlot ? 2 : step;

  const fee = selectedDoctor?.doctor.consultation_fee ?? 0;
  const depositRequired = deposit.data?.required ?? false;
  const depositAmount = prepayAmount('deposit', fee, deposit.data?.depositAmountVnd ?? 0);
  const choices = payChoices({
    fee,
    online: isOnline && !!paymentSettings.data && onlinePaymentOn(paymentSettings.data),
    depositRequired,
    depositAmount,
  });
  const pay = pickedPay && choices.includes(pickedPay) ? pickedPay : choices[0];
  const prepay = pay === 'full' || pay === 'deposit' ? prepayAmount(pay, fee, depositAmount) : 0;
  const busy = booking.busy || payFee.busy;

  const reset = useCallback(() => {
    setStep(1);
    setSpecialtyId('all');
    setDoctorId('');
    setSlotId('');
    setReason('');
    setPickedDate(null);
    setBooked(null);
    setPickedPay(null);
    navigation.setParams({ doctorId: undefined });
  }, [navigation]);

  // The tab stays mounted: leaving after a booking clears the success screen, so "Đặt lịch" starts a new one.
  useFocusEffect(
    useCallback(
      () => () => {
        if (booked) reset();
      },
      [booked, reset],
    ),
  );

  function chooseSpecialty(id: string) {
    setSpecialtyId(id);
    if (id !== 'all' && selectedDoctor && selectedDoctor.doctor.specialty_id !== id) {
      setDoctorId('');
      setSlotId('');
    }
  }

  async function confirm() {
    if (!user || !selectedSlot || !selectedDoctor || !pay) return;
    const finalReason = reason.trim() || 'Khám bệnh';
    if (!isOnline) {
      await enqueueMutation({
        idempotencyKey: `book-${user.id}-${selectedSlot.id}`,
        type: 'book_appointment',
        payload: { slotId: selectedSlot.id, reason: finalReason },
      });
      toast({
        tone: 'info',
        title: 'Đã lưu yêu cầu đặt lịch vào hàng đợi đồng bộ',
        description: 'Hệ thống sẽ tự gửi đặt lịch lên máy chủ ngay khi có Internet.',
      });
      reset();
      router.navigate('/client/appointments');
      return;
    }
    const result = await booking.run(user.id, selectedSlot.id, finalReason, { pay });
    if (result.ok && result.value.appointment.hold_expires_at) {
      // The slot is held; the payment screen shows how long.
      const charge = await payFee.run(result.value.appointment.id);
      reset();
      router.navigate('/client/appointments');
      if (charge.ok) router.push({ pathname: '/client/payment', params: { id: charge.value } });
      else toast({ tone: 'error', ...ERROR_MESSAGE[charge.code] });
      return;
    }
    if (result.ok) {
      setBooked({
        doctor: selectedDoctor.profile.full_name,
        specialty: selectedDoctor.specialty?.name ?? '',
        date: longDate(selectedSlot.slot_date),
        time: `${timeLabel(selectedSlot.start_time)} – ${timeLabel(selectedSlot.end_time)}`,
        room: selectedDoctor.doctor.room,
        fee: selectedDoctor.doctor.consultation_fee,
      });
      return;
    }
    toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    if (['SLOT_TAKEN', 'SLOT_PAST', 'SELF_OVERLAP', 'SLOT_LOCKED', 'DOCTOR_ABSENT'].includes(result.code)) {
      setSlotId('');
      setStep(2);
      slots.reload();
    }
    if (result.code === 'DEPOSIT_REQUIRED') deposit.reload();
    if (result.code === 'ONLINE_PAYMENT_OFF') paymentSettings.reload();
  }

  const confirmTitle = prepay > 0 ? `Đặt lịch và trả ${fmtVND(prepay)}` : 'Xác nhận đặt lịch';
  const payCard =
    fee > 0 || depositRequired ? (
      <PayChoiceCard
        choices={choices}
        value={pay}
        onChange={setPickedPay}
        fee={fee}
        depositAmount={depositAmount}
        depositReason={depositRequired ? (deposit.data?.reason ?? '') : undefined}
      />
    ) : null;

  // ---------- Success ----------
  if (booked) {
    return (
      <Screen scroll narrow>
        <View style={styles.success}>
          <View style={[styles.successIcon, { backgroundColor: theme.successSoft }]}>
            <Icon name="checkmark-circle" size={64} color="success" />
          </View>
          <ThemedText type="title" style={styles.center}>
            Đặt lịch thành công
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.center}>
            Phòng khám sẽ gọi điện xác nhận lịch hẹn của bạn trong thời gian sớm nhất.
          </ThemedText>
        </View>

        <Card style={styles.summary} accent={theme.success}>
          <SummaryRow label="Bác sĩ" value={booked.doctor} />
          {booked.specialty ? <SummaryRow label="Chuyên khoa" value={booked.specialty} /> : null}
          <Divider />
          <SummaryRow label="Ngày khám" value={booked.date} />
          <SummaryRow label="Giờ khám" value={booked.time} big />
          {booked.room ? <SummaryRow label="Phòng khám" value={booked.room} /> : null}
          <SummaryRow label="Giá khám" value={booked.fee > 0 ? `${fmtVND(booked.fee)} · trả khi đến khám` : 'Miễn phí'} />
        </Card>

        <Notice tone="info" icon="information-circle-outline">
          Vui lòng đến trước giờ hẹn 15 phút và mang theo giấy tờ tùy thân.
        </Notice>

        <View style={styles.successActions}>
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
        </View>
      </Screen>
    );
  }

  // Desktop persistent right-hand booking summary panel
  const renderDesktopSummary = () => (
    <View style={[styles.desktopRight, { width: desktopSummaryWidth }]}>
      <Card style={styles.summary} accent={theme.primary}>
        <ThemedText type="subtitle">Tóm tắt lịch hẹn</ThemedText>
        <Divider />

        <SummaryRow label="Bác sĩ" value={selectedDoctor ? selectedDoctor.profile.full_name : 'Chưa chọn'} />
        {selectedDoctor?.specialty ? <SummaryRow label="Chuyên khoa" value={selectedDoctor.specialty.name} /> : null}
        {selectedDoctor?.doctor.room ? <SummaryRow label="Phòng khám" value={selectedDoctor.doctor.room} /> : null}
        <SummaryRow
          label="Giá khám"
          value={selectedDoctor ? fmtVND(selectedDoctor.doctor.consultation_fee) : '—'}
        />

        <Divider />

        <SummaryRow label="Ngày khám" value={selectedSlot ? longDate(selectedSlot.slot_date) : longDate(date)} />
        <SummaryRow
          label="Giờ khám"
          value={
            selectedSlot
              ? `${timeLabel(selectedSlot.start_time)} – ${timeLabel(selectedSlot.end_time)}`
              : 'Chưa chọn giờ'
          }
          big={!!selectedSlot}
        />

        <Divider />

        <SummaryRow label="Người khám" value={profile?.full_name || user?.full_name || '—'} />
        <SummaryRow label="Số điện thoại" value={profile?.phone || 'Chưa cập nhật'} />

        {profile && !profile.phone ? (
          <Notice tone="warning" icon="call-outline">
            Hãy cập nhật số điện thoại ở mục “Tài khoản” để phòng khám gọi xác nhận.
          </Notice>
        ) : null}

        <View style={styles.desktopActions}>
          {effectiveStep === 1 ? (
            <Button
              title={selectedDoctor ? 'Tiếp tục chọn ngày & giờ' : 'Chọn một bác sĩ'}
              size="lg"
              iconRight={selectedDoctor ? 'arrow-forward' : undefined}
              disabled={!selectedDoctor}
              onPress={() => setStep(2)}
              fullWidth
            />
          ) : effectiveStep === 2 ? (
            <>
              <Button
                title={selectedSlot ? 'Tiếp tục xác nhận' : 'Chọn giờ khám'}
                size="lg"
                iconRight={selectedSlot ? 'arrow-forward' : undefined}
                disabled={!selectedSlot}
                onPress={() => setStep(3)}
                fullWidth
              />
              <Button title="Quay lại chọn bác sĩ" variant="secondary" icon="arrow-back" onPress={() => setStep(1)} fullWidth />
            </>
          ) : (
            <>
              <Button
                title={confirmTitle}
                variant="primary"
                size="lg"
                icon="checkmark-circle-outline"
                loading={busy}
                disabled={!pay}
                onPress={() => void confirm()}
                fullWidth
              />
              <Button
                title="Quay lại chọn giờ"
                variant="secondary"
                icon="arrow-back"
                disabled={busy}
                onPress={() => setStep(2)}
                fullWidth
              />
            </>
          )}
        </View>
      </Card>
    </View>
  );

  // ---------- Step 1: specialty + doctor ----------
  if (effectiveStep === 1) {
    const list = filterDoctors(doctors.data ?? [], specialtyId, '');
    const listHeader = (
      <View style={styles.gap}>
        <SyncStatusBanner />
        <BookingStepper step={1} />
        <View style={styles.block}>
          <ThemedText type="heading">Chọn chuyên khoa</ThemedText>
          <View style={styles.chips}>
            {[{ id: 'all', name: 'Tất cả' }, ...(specialties.data ?? [])].map((s) => (
              <FilterChip key={s.id} label={s.name} selected={specialtyId === s.id} onPress={() => chooseSpecialty(s.id)} />
            ))}
          </View>
        </View>
        <ThemedText type="heading">Chọn bác sĩ ({list.length})</ThemedText>
        {doctors.loading && !doctors.data ? <SkeletonList count={3} height={96} /> : null}
        {doctors.error && !doctors.data ? <ErrorState onRetry={doctors.reload} /> : null}
      </View>
    );

    const listEl = (
      <FlatList
        data={doctors.loading && !doctors.data ? [] : list}
        keyExtractor={(c) => c.doctor.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={isDesktop ? styles.desktopLeftList : contentStyle}
        ListHeaderComponent={listHeader}
        renderItem={({ item }) => (
          <DoctorOption
            card={item}
            availability={availability.data?.[item.doctor.id]}
            selected={item.doctor.id === doctorId}
            onPress={() => {
              setDoctorId(item.doctor.id);
              setSlotId('');
            }}
          />
        )}
        ListEmptyComponent={doctors.data ? <EmptyState icon="people-outline" title="Chưa có bác sĩ thuộc chuyên khoa này" /> : undefined}
      />
    );

    if (isDesktop) {
      return (
        <Screen>
          <View style={[styles.desktopSplit, { paddingHorizontal: contentStyle.paddingHorizontal }]}>
            <View style={styles.desktopLeft}>{listEl}</View>
            {renderDesktopSummary()}
          </View>
        </Screen>
      );
    }

    return (
      <Screen narrow>
        {listEl}
        <BottomBar>
          {selectedDoctor ? (
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              Đã chọn: <ThemedText type="smallBold">{selectedDoctor.profile.full_name}</ThemedText>
            </ThemedText>
          ) : null}
          <Button
            title={selectedDoctor ? 'Tiếp tục chọn ngày & giờ' : 'Chọn một bác sĩ để tiếp tục'}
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

    const step2Body = (
      <View style={styles.gap}>
        <BookingStepper step={2} />

        <Card style={styles.doctorLine}>
          <Avatar name={doctor.profile.full_name} url={doctor.profile.avatar_url} size={44} />
          <View style={styles.flex}>
            <ThemedText type="heading" numberOfLines={1}>
              {doctor.profile.full_name}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              {doctor.specialty?.name ?? 'Chuyên khoa'} · {fmtVND(doctor.doctor.consultation_fee)}
            </ThemedText>
          </View>
          <Button title="Đổi" variant="secondary" size="sm" onPress={() => setStep(1)} accessibilityLabel="Đổi bác sĩ" />
        </Card>

        <View style={styles.block}>
          <ThemedText type="heading">Chọn ngày khám</ThemedText>
          <DateStrip
            value={date}
            onChange={(d) => {
              setPickedDate(d);
              setSlotId('');
            }}
          />
        </View>

        <View style={styles.block}>
          <ThemedText type="heading">Chọn giờ khám · {longDate(date)}</ThemedText>
          {slots.loading && !slots.data ? (
            <Skeleton height={140} radius={Radius.md} />
          ) : slots.error && !slots.data ? (
            <ErrorState onRetry={slots.reload} description="Không tải được khung giờ khám." />
          ) : free === 0 ? (
            <EmptyState
              icon="time-outline"
              title="Ngày này không còn giờ trống"
              description="Vui lòng chọn ngày khác trong 14 ngày tới."
              action={
                date < lastDay ? (
                  <Button
                    title="Xem ngày tiếp theo"
                    iconRight="arrow-forward"
                    variant="secondary"
                    onPress={() => {
                      setPickedDate(addDays(date, 1));
                      setSlotId('');
                    }}
                  />
                ) : undefined
              }
            />
          ) : (
            <SlotGrid
              slots={slots.data ?? []}
              selectedId={slotId}
              onSelect={(id) => {
                setSlotId(id);
                setPickedDate(date);
              }}
            />
          )}
        </View>
      </View>
    );

    if (isDesktop) {
      return (
        <Screen scroll>
          <View style={styles.desktopSplitScroll}>
            <View style={styles.desktopLeft}>{step2Body}</View>
            {renderDesktopSummary()}
          </View>
        </Screen>
      );
    }

    return (
      <Screen narrow>
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={contentStyle}>
          {step2Body}
        </ScrollView>

        <BottomBar>
          {selectedSlot ? (
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              Đã chọn:{' '}
              <ThemedText type="smallBold" themeColor="primary">
                {timeLabel(selectedSlot.start_time)}, {longDate(selectedSlot.slot_date)}
              </ThemedText>
            </ThemedText>
          ) : null}
          <View style={styles.nav}>
            <Button title="Quay lại" variant="secondary" size="lg" onPress={() => setStep(1)} style={styles.back} />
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
  if (isDesktop) {
    return (
      <Screen scroll>
        <View style={styles.desktopSplitScroll}>
          <View style={[styles.desktopLeft, styles.gap]}>
            <BookingStepper step={3} />
            <ThemedText type="small" themeColor="textSecondary">
              Kiểm tra lại thông tin bên phải và bổ sung triệu chứng nếu cần trước khi gửi yêu cầu.
            </ThemedText>
            <Card style={styles.summary}>
              <TextField
                label="Triệu chứng hoặc ghi chú (không bắt buộc)"
                placeholder="Ví dụ: đau đầu, ho nhẹ 3 ngày nay…"
                multiline
                value={reason}
                onChangeText={setReason}
                maxLength={1000}
              />
            </Card>
            {payCard}
            <Notice tone="info" icon="information-circle-outline">
              Phòng khám sẽ gọi điện xác nhận qua số điện thoại trong hồ sơ của bạn.
            </Notice>
          </View>
          {renderDesktopSummary()}
        </View>
      </Screen>
    );
  }

  return (
    <Screen narrow>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled">
        <BookingStepper step={3} />
        <ThemedText type="small" themeColor="textSecondary">
          Kiểm tra lại thông tin lịch hẹn trước khi gửi yêu cầu đến phòng khám.
        </ThemedText>

        <Card style={styles.summary} accent={theme.primary}>
          <SummaryRow label="Bác sĩ" value={doctor.profile.full_name} />
          {doctor.specialty ? <SummaryRow label="Chuyên khoa" value={doctor.specialty.name} /> : null}
          <Divider />
          <SummaryRow label="Ngày khám" value={longDate(slot.slot_date)} />
          <SummaryRow label="Giờ khám" value={`${timeLabel(slot.start_time)} – ${timeLabel(slot.end_time)}`} big />
          {doctor.doctor.room ? <SummaryRow label="Phòng khám" value={doctor.doctor.room} /> : null}
          <SummaryRow label="Giá khám" value={fmtVND(doctor.doctor.consultation_fee)} />
        </Card>
        {payCard}

        <Card style={styles.summary}>
          <SummaryRow label="Người khám" value={profile?.full_name || user?.full_name || '—'} />
          <SummaryRow label="Số điện thoại" value={profile?.phone || 'Chưa cập nhật'} />
          {profile && !profile.phone ? (
            <Notice tone="warning" icon="call-outline">
              Bạn chưa có số điện thoại. Hãy cập nhật ở mục “Tài khoản” để phòng khám gọi xác nhận.
            </Notice>
          ) : (
            <ThemedText type="caption" themeColor="textSecondary">
              Phòng khám sẽ liên hệ qua số này để xác nhận lịch hẹn.
            </ThemedText>
          )}
        </Card>

        <TextField
          label="Triệu chứng hoặc ghi chú (không bắt buộc)"
          placeholder="Ví dụ: đau đầu, ho nhẹ 3 ngày nay…"
          multiline
          value={reason}
          onChangeText={setReason}
          maxLength={1000}
        />
      </ScrollView>
      <BottomBar>
        <View style={styles.nav}>
          <Button
            title="Quay lại"
            variant="secondary"
            size="lg"
            disabled={busy}
            onPress={() => setStep(2)}
            style={styles.back}
          />
          <Button
            title={confirmTitle}
            variant="primary"
            size="lg"
            icon="checkmark-circle-outline"
            loading={busy}
            disabled={!pay}
            onPress={() => void confirm()}
            style={styles.flex}
          />
        </View>
      </BottomBar>
    </Screen>
  );
}

/** Fixed bottom area so the main button is always visible without scrolling on mobile/tablet. */
function BottomBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.bottomBar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>{children}</View>;
}

function SummaryRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.summaryRow}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.summaryLabel}>
        {label}
      </ThemedText>
      <ThemedText
        type={big ? 'subtitle' : 'heading'}
        themeColor={big ? 'primary' : 'text'}
        style={[styles.summaryValue, big && styles.tabular]}>
        {value}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: Spacing.lg },
  block: { gap: Spacing.sm + 2 },
  center: { textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  doctorLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  nav: { flexDirection: 'row', gap: Spacing.sm },
  back: { flexBasis: '36%' },
  bottomBar: {
    borderTopWidth: 1,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    gap: Spacing.sm,
  },
  summary: { gap: Spacing.md },
  summaryRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: Spacing.md, flexWrap: 'wrap' },
  summaryLabel: { minWidth: 108 },
  summaryValue: { flex: 1, textAlign: 'right' },
  tabular: { fontVariant: ['tabular-nums'] },
  success: { alignItems: 'center', gap: Spacing.md, paddingTop: Spacing.xxl },
  successIcon: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center' },
  successActions: { gap: Spacing.sm },
  desktopSplit: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: Spacing.xxl,
    paddingTop: Spacing.lg,
  },
  desktopSplitScroll: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.xxl,
  },
  desktopLeft: { flex: 1.5, minWidth: 0 },
  desktopLeftList: { gap: Spacing.md, paddingBottom: Spacing.xxxl },
  desktopRight: { width: 380, flexShrink: 0 },
  desktopActions: { gap: Spacing.sm, marginTop: Spacing.xs },
});
