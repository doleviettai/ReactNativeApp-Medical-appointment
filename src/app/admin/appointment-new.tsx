import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Gender } from '@/core/domain/types';
import { ageOf, fmtDate, fmtVND, searchText, timeLabel } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { freeSlotsOf } from '@/features/admin/model/admin-selectors';
import { toPatientInput, validatePatientDraft, type PatientDraft } from '@/features/admin/model/forms';
import { DetailRow } from '@/features/admin/ui/admin-parts';
import { FORM_ERROR } from '@/features/admin/ui/labels';
import { ERROR_MESSAGE, GENDER_LABEL, STATUS_META } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotPicker } from '@/shared/ui/slot-picker';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const STEPS = ['Bệnh nhân', 'Chuyên khoa', 'Bác sĩ', 'Thời gian', 'Lý do', 'Xác nhận'];
const EMPTY_PATIENT: PatientDraft = { full_name: '', email: '', phone: '', gender: '', dob: '', address: '' };

/** Web: admin CreateAppointment stepper (7 steps; date + slot are merged into one step here). */
export default function AdminCreateAppointmentScreen() {
  const params = useLocalSearchParams<{ patientId?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const createPatient = useAdminAction('adminCreatePatient');
  const create = useAdminAction('adminCreateAppointment');

  const [step, setStep] = useState(0);
  const [patientId, setPatientId] = useState<string | null>(params.patientId ?? null);
  const [newMode, setNewMode] = useState(false);
  const [np, setNp] = useState<PatientDraft>(EMPTY_PATIENT);
  const [npTouched, setNpTouched] = useState(false);
  const [query, setQuery] = useState('');
  const [specialtyId, setSpecialtyId] = useState<string | null>(null);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'confirmed' | 'pending'>('confirmed');

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={3} />;

  const patients = data.profiles.filter((p) => p.role === 'patient');
  const q = searchText(query);
  const matches = patients.filter((p) => !q || searchText(p.full_name).includes(q) || p.phone.includes(q)).slice(0, 8);
  const patient = patients.find((p) => p.id === patientId);
  const doctors = data.doctors.filter((d) => d.doctor.is_active && d.doctor.specialty_id === specialtyId);
  const doctor = data.doctors.find((d) => d.doctor.id === doctorId);
  const slot = slotId ? data.slots.find((s) => s.id === slotId) : undefined;
  const npErrors = validatePatientDraft(np);
  const busy = create.busy || createPatient.busy;

  const canNext = [newMode || !!patientId, !!specialtyId, !!doctorId, !!slotId, !!reason.trim(), !!(patient && doctor && slot)][step];

  async function next() {
    if (step === 0 && newMode) {
      setNpTouched(true);
      if (Object.keys(npErrors).length) return;
      const r = await createPatient.run(toPatientInput(np));
      if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
      setPatientId(r.value.id);
      setNewMode(false);
      toast({ tone: 'success', title: 'Đã tạo hồ sơ bệnh nhân', description: r.value.full_name });
    }
    if (step === STEPS.length - 1) {
      const r = await create.run({ patientId: patientId!, slotId: slotId!, reason, status });
      if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
      toast({ tone: 'success', title: `Đã tạo lịch hẹn #${r.value}`, description: patient?.full_name });
      router.replace({ pathname: '/admin/appointment/[id]', params: { id: r.value } });
      return;
    }
    setStep(step + 1);
  }

  const choice = (selected: boolean) => [
    styles.choice,
    { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primarySoft : theme.surface },
  ];

  return (
    <Screen scroll>
      <View style={styles.steps} accessibilityLabel={`Bước ${step + 1} trên ${STEPS.length}: ${STEPS[step]}`}>
        {STEPS.map((s, i) => (
          <View key={s} style={[styles.bar, { backgroundColor: i <= step ? theme.primary : theme.backgroundSelected }]} />
        ))}
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        Bước {step + 1}/{STEPS.length} · <ThemedText type="smallBold">{STEPS[step]}</ThemedText>
      </ThemedText>

      <Card style={styles.gap}>
        {step === 0 && !newMode ? (
          <>
            <View style={styles.row}>
              <View style={styles.flex}>
                <TextField icon="search-outline" placeholder="Tìm theo tên hoặc số điện thoại" value={query} onChangeText={setQuery} autoCorrect={false} />
              </View>
              <Button title="Mới" icon="person-add-outline" variant="secondary" onPress={() => setNewMode(true)} />
            </View>
            {matches.length === 0 ? (
              <EmptyState
                icon="search-outline"
                title="Không tìm thấy bệnh nhân"
                action={<Button title="Tạo bệnh nhân mới" size="sm" variant="secondary" onPress={() => setNewMode(true)} />}
              />
            ) : (
              matches.map((p) => {
                const age = ageOf(p.date_of_birth);
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: patientId === p.id }}
                    onPress={() => setPatientId(p.id)}
                    style={choice(patientId === p.id)}>
                    <Avatar name={p.full_name} url={p.avatar_url} size={36} />
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">{p.full_name}</ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {p.phone || '—'}
                        {age !== null ? ` · ${age} tuổi` : ''}
                      </ThemedText>
                    </View>
                    {patientId === p.id ? <Icon name="checkmark-circle" size={22} color="primary" /> : null}
                  </Pressable>
                );
              })
            )}
          </>
        ) : null}

        {step === 0 && newMode ? (
          <>
            <ThemedText type="small" themeColor="textSecondary">
              Tạo hồ sơ cho bệnh nhân đến khám trực tiếp; không cần tài khoản. Email là tùy chọn.
            </ThemedText>
            <TextField label="Họ và tên" required value={np.full_name} onChangeText={(full_name) => setNp({ ...np, full_name })} error={npTouched && npErrors.full_name ? FORM_ERROR[npErrors.full_name] : undefined} />
            <TextField label="Số điện thoại" required keyboardType="phone-pad" maxLength={10} value={np.phone} onChangeText={(phone) => setNp({ ...np, phone })} error={npTouched && npErrors.phone ? FORM_ERROR[npErrors.phone] : undefined} />
            <TextField label="Email (tùy chọn)" keyboardType="email-address" autoCapitalize="none" value={np.email} onChangeText={(email) => setNp({ ...np, email })} error={npTouched && npErrors.email ? FORM_ERROR[npErrors.email] : undefined} />
            <TextField label="Ngày sinh" placeholder="dd/mm/yyyy" keyboardType="numbers-and-punctuation" maxLength={10} value={np.dob} onChangeText={(dob) => setNp({ ...np, dob })} error={npTouched && npErrors.dob ? FORM_ERROR[npErrors.dob] : undefined} />
            <View style={styles.wrap}>
              {(['male', 'female', 'other'] as Gender[]).map((g) => (
                <FilterChip key={g} label={GENDER_LABEL[g]} selected={np.gender === g} onPress={() => setNp({ ...np, gender: g })} />
              ))}
            </View>
            <Button title="Chọn bệnh nhân có sẵn" icon="arrow-back" variant="ghost" size="sm" onPress={() => setNewMode(false)} />
          </>
        ) : null}

        {step === 1
          ? data.specialties.map((s) => {
              const n = data.doctors.filter((d) => d.doctor.is_active && d.doctor.specialty_id === s.id).length;
              return (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: specialtyId === s.id, disabled: !n }}
                  disabled={!n}
                  onPress={() => {
                    setSpecialtyId(s.id);
                    setDoctorId(null);
                    setSlotId(null);
                  }}
                  style={[choice(specialtyId === s.id), !n && styles.disabled]}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">{s.name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {n} bác sĩ đang hoạt động
                    </ThemedText>
                  </View>
                </Pressable>
              );
            })
          : null}

        {step === 2
          ? doctors.map((d) => {
              const free = freeSlotsOf(data, d.doctor.id).length;
              return (
                <Pressable
                  key={d.doctor.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: doctorId === d.doctor.id }}
                  onPress={() => {
                    setDoctorId(d.doctor.id);
                    setSlotId(null);
                  }}
                  style={choice(doctorId === d.doctor.id)}>
                  <Avatar name={d.profile.full_name} url={d.profile.avatar_url} size={40} />
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">{d.profile.full_name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {d.doctor.room || '—'} · {d.doctor.years_experience} năm kinh nghiệm
                    </ThemedText>
                  </View>
                  <View style={styles.right}>
                    <ThemedText type="smallBold">{fmtVND(d.doctor.consultation_fee)}</ThemedText>
                    <ThemedText type="small" themeColor={free ? 'success' : 'danger'}>
                      {free} khung trống
                    </ThemedText>
                  </View>
                </Pressable>
              );
            })
          : null}

        {step === 3 && doctorId ? <SlotPicker slots={freeSlotsOf(data, doctorId)} value={slotId} onChange={setSlotId} /> : null}

        {step === 4 ? (
          <TextField
            label="Lý do khám"
            required
            multiline
            maxLength={1000}
            value={reason}
            onChangeText={setReason}
            placeholder="Ví dụ: Sốt, ho kéo dài 3 ngày"
          />
        ) : null}

        {step === 5 && patient && doctor && slot ? (
          <>
            <DetailRow label="Bệnh nhân" value={`${patient.full_name} · ${patient.phone || '—'}`} />
            <DetailRow label="Chuyên khoa" value={doctor.specialty?.name ?? '—'} />
            <DetailRow label="Bác sĩ" value={doctor.profile.full_name} />
            <DetailRow label="Thời gian" value={`${timeLabel(slot.start_time)}–${timeLabel(slot.end_time)} · ${fmtDate(slot.slot_date)}`} />
            <DetailRow label="Phòng" value={doctor.doctor.room || '—'} />
            <DetailRow label="Phí khám" value={fmtVND(doctor.doctor.consultation_fee)} />
            <DetailRow label="Lý do khám" value={reason.trim()} />
            <ThemedText type="label" themeColor="textSecondary">
              Trạng thái ban đầu
            </ThemedText>
            <View style={styles.wrap}>
              {(['confirmed', 'pending'] as const).map((s) => (
                <FilterChip key={s} label={STATUS_META[s].label} selected={status === s} onPress={() => setStatus(s)} />
              ))}
            </View>
          </>
        ) : null}
      </Card>

      {step > 0 && patient ? (
        <ThemedText type="small" themeColor="textSecondary">
          {[patient.full_name, specialtyId && data.specialties.find((s) => s.id === specialtyId)?.name, doctor?.profile.full_name, slot && `${timeLabel(slot.start_time)} ${fmtDate(slot.slot_date)}`]
            .filter(Boolean)
            .join(' · ')}
        </ThemedText>
      ) : null}

      <View style={[styles.row, { borderRadius: Radius.md }]}>
        {step > 0 ? (
          <Button title="Quay lại" icon="chevron-back" variant="secondary" disabled={busy} onPress={() => setStep(step - 1)} style={styles.flex} />
        ) : (
          <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        )}
        <Button
          title={step === STEPS.length - 1 ? 'Tạo lịch hẹn' : step === 0 && newMode ? 'Tạo & tiếp tục' : 'Tiếp tục'}
          iconRight={step === STEPS.length - 1 ? undefined : 'chevron-forward'}
          loading={busy}
          disabled={!canNext}
          onPress={next}
          style={styles.flex}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  steps: { flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 6, borderRadius: 3 },
  gap: { gap: Spacing.three - 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 2 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, borderWidth: 1, borderRadius: Radius.md, padding: Spacing.three - 4, minHeight: 52 },
  disabled: { opacity: 0.5 },
});
