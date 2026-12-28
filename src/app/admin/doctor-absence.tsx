import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AbsencePreview, BulkRescheduleInstruction } from '@/core/data/absence-repository';
import { isSlotInAbsenceSession } from '@/core/domain/absence-rules';
import { isSlotBookable } from '@/core/domain/appointment-rules';
import type { AbsenceSession, AffectedCategory, RescheduleBatch, RescheduleStrategy } from '@/core/domain/types';
import { addDays, clinicDate, fmtDate, timeLabel } from '@/core/utils/format';
import {
  useCreateDoctorAbsence,
  useDoctorAbsences,
  useExecuteBulkReschedule,
  usePreviewDoctorAbsence,
  useReopenDoctorAbsence,
} from '@/features/admin/hooks/use-absence';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { useBranches } from '@/features/branches/hooks/use-branches';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const SESSION_LABELS: { id: AbsenceSession; label: string }[] = [
  { id: 'full_day', label: 'Cả ngày' },
  { id: 'morning', label: 'Buổi sáng' },
  { id: 'afternoon', label: 'Buổi chiều' },
];

const CATEGORY_LABELS: Record<AffectedCategory, string> = {
  pending: 'Chưa xác nhận',
  confirmed: 'Đã xác nhận',
  paid: 'Đã thanh toán',
  checked_in: 'Đã check-in (giữ nguyên)',
  ongoing: 'Đang khám (giữ nguyên)',
  completed: 'Đã hoàn thành (giữ nguyên)',
  cancelled: 'Đã hủy (bỏ qua)',
};

export default function AdminDoctorAbsenceScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { data: snapshot, error, reload } = useAdminSnapshot();
  const { data: branches } = useBranches();
  const { data: absenceData } = useDoctorAbsences();

  const previewMut = usePreviewDoctorAbsence();
  const createMut = useCreateDoctorAbsence();
  const reopenMut = useReopenDoctorAbsence();
  const bulkMut = useExecuteBulkReschedule();

  const today = clinicDate();
  const [doctorId, setDoctorId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [absenceDate, setAbsenceDate] = useState(today);
  const [session, setSession] = useState<AbsenceSession>('full_day');
  const [reason, setReason] = useState('');

  const [preview, setPreview] = useState<AbsencePreview | null>(null);
  const [confirmLockOpen, setConfirmLockOpen] = useState(false);
  const [activeAbsenceId, setActiveAbsenceId] = useState<string | null>(null);
  const [selectedSubstituteId, setSelectedSubstituteId] = useState<string>('');
  const [perApptStrategy, setPerApptStrategy] = useState<Record<string, RescheduleStrategy>>({});
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const [lastBatch, setLastBatch] = useState<RescheduleBatch | null>(null);

  const doctorOptions = useMemo(
    () =>
      (snapshot?.doctors ?? [])
        .filter((d) => d.doctor.is_active)
        .map((d) => ({
          value: d.doctor.id,
          label: d.profile.full_name,
          subtitle: `${d.specialty?.name ?? ''} · ${d.doctor.room}`,
        })),
    [snapshot?.doctors],
  );

  const branchOptions = useMemo(
    () => (branches ?? []).map((b) => ({ value: b.id, label: b.name, subtitle: b.address })),
    [branches],
  );

  const selectedDoctorId = doctorOptions.some((o) => o.value === doctorId) ? doctorId : (doctorOptions[0]?.value ?? '');
  const selectedDoctorBranch = snapshot?.doctors.find((d) => d.doctor.id === selectedDoctorId)?.doctor.branch_id ?? '';
  const selectedBranchId = branchOptions.some((o) => o.value === branchId)
    ? branchId
    : branchOptions.some((o) => o.value === selectedDoctorBranch)
      ? selectedDoctorBranch
      : (branchOptions[0]?.value ?? '');

  if (!snapshot) return <ScreenFallback error={error} onRetry={reload} />;
  if (!user) return null;

  async function handlePreview() {
    if (!user || !selectedDoctorId) return;
    const res = await previewMut.run(user.id, { doctorId: selectedDoctorId, branchId: selectedBranchId, absenceDate, session });
    if (res.ok) {
      setPreview(res.value);
      setLastBatch(null);
      setActiveAbsenceId(null);
      const topSub = res.value.substitutes.find((s) => s.sameSpecialty)?.doctor.doctor.id ?? '';
      setSelectedSubstituteId(topSub);
      const defaults: Record<string, RescheduleStrategy> = {};
      for (const item of res.value.affected.items) {
        if (item.reassignable) {
          defaults[item.view.appointment.id] = topSub ? 'reassign_doctor' : 'notify_patient_reselect';
        }
      }
      setPerApptStrategy(defaults);
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  async function handleConfirmLock() {
    if (!user || !preview) return;
    const res = await createMut.run(user.id, {
      doctorId: preview.doctor.doctor.id,
      branchId: preview.branchId,
      absenceDate: preview.absenceDate,
      session: preview.session,
      reason: reason.trim() || 'Bác sĩ nghỉ đột xuất',
    });
    setConfirmLockOpen(false);
    if (res.ok) {
      setActiveAbsenceId(res.value.absence.id);
      toast({
        tone: 'success',
        title: 'Đã khóa lịch bác sĩ',
        description: `Đã khóa ${res.value.lockedSlotsCount} khung giờ và ghi nhận ${res.value.affectedCount} lịch bị ảnh hưởng.`,
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  function buildBulkInstructions(): BulkRescheduleInstruction[] {
    if (!preview) return [];
    const sub = preview.substitutes.find((s) => s.doctor.doctor.id === selectedSubstituteId);
    const usedSlotIds = new Set<string>();
    const instructions: BulkRescheduleInstruction[] = [];

    const sameDoctorFreeSlots = (snapshot?.slots ?? [])
      .filter(
        (s) =>
          s.doctor_id === preview.doctor.doctor.id &&
          isSlotBookable(s) &&
          !isSlotInAbsenceSession(s, preview.absenceDate, preview.session),
      )
      .sort((a, b) => a.slot_date.localeCompare(b.slot_date) || a.start_time.localeCompare(b.start_time));

    for (const item of preview.affected.items) {
      if (!item.reassignable) continue;
      const apptId = item.view.appointment.id;
      const strategy = perApptStrategy[apptId] ?? (sub ? 'reassign_doctor' : 'notify_patient_reselect');

      if (strategy === 'reassign_doctor' && sub) {
        const freeSlot = sub.availableSlots.find((s) => !usedSlotIds.has(s.id));
        if (freeSlot) {
          usedSlotIds.add(freeSlot.id);
          instructions.push({
            appointmentId: apptId,
            strategy: 'reassign_doctor',
            targetDoctorId: sub.doctor.doctor.id,
            targetSlotId: freeSlot.id,
          });
        } else {
          instructions.push({
            appointmentId: apptId,
            strategy: 'notify_patient_reselect',
          });
        }
      } else if (strategy === 'change_slot') {
        const freeSlot = sameDoctorFreeSlots.find((s) => !usedSlotIds.has(s.id));
        if (freeSlot) {
          usedSlotIds.add(freeSlot.id);
          instructions.push({
            appointmentId: apptId,
            strategy: 'change_slot',
            targetSlotId: freeSlot.id,
          });
        } else {
          instructions.push({
            appointmentId: apptId,
            strategy: 'notify_patient_reselect',
          });
        }
      } else {
        instructions.push({ appointmentId: apptId, strategy });
      }
    }
    return instructions;
  }

  async function handleExecuteBulk() {
    if (!user || !activeAbsenceId) return;
    const instructions = buildBulkInstructions();
    const res = await bulkMut.run(user.id, {
      absenceId: activeAbsenceId,
      reason: reason.trim() || 'Điều phối lại do bác sĩ nghỉ đột xuất',
      instructions,
    });
    setConfirmBulkOpen(false);
    if (res.ok) {
      setLastBatch(res.value);
      toast({
        tone: res.value.failed_count > 0 ? 'info' : 'success',
        title: `Hoàn tất xử lý ${res.value.succeeded_count}/${res.value.total_count} lịch`,
        description:
          res.value.failed_count > 0
            ? `Có ${res.value.failed_count} lịch chưa thành công, vui lòng kiểm tra chi tiết.`
            : 'Tất cả bệnh nhân bị ảnh hưởng đã được cập nhật và gửi thông báo.',
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  async function handleReopen(absenceId: string) {
    if (!user) return;
    const res = await reopenMut.run(user.id, absenceId, 'Admin mở lại lịch bác sĩ');
    if (res.ok) {
      toast({ tone: 'success', title: 'Đã mở lại lịch làm việc' });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  const reassignableItems = preview?.affected.items.filter((i) => i.reassignable) ?? [];

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <ThemedText type="heading">Khóa lịch bác sĩ nghỉ đột xuất</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Xem trước toàn bộ lịch khám bị ảnh hưởng và xác nhận trước khi khóa khung giờ.
        </ThemedText>

        <SelectField
          label="Bác sĩ"
          value={selectedDoctorId}
          options={doctorOptions}
          onChange={(nextDocId) => {
            setDoctorId(nextDocId);
            setPreview(null);
            const doc = snapshot.doctors.find((d) => d.doctor.id === nextDocId);
            if (doc?.doctor.branch_id) setBranchId(doc.doctor.branch_id);
          }}
          placeholder="Chọn bác sĩ"
        />

        {branchOptions.length > 0 ? (
          <SelectField
            label="Chi nhánh"
            value={selectedBranchId}
            options={branchOptions}
            onChange={(nextBranchId) => {
              setBranchId(nextBranchId);
              setPreview(null);
            }}
            placeholder="Chọn chi nhánh"
          />
        ) : null}

        <View style={styles.gapSm}>
          <ThemedText type="smallBold">Ngày nghỉ</ThemedText>
          <View style={styles.wrap}>
            {[0, 1, 2, 3].map((offset) => {
              const d = addDays(today, offset);
              return (
                <FilterChip
                  key={d}
                  label={offset === 0 ? `Hôm nay (${fmtDate(d).slice(0, 5)})` : fmtDate(d)}
                  selected={absenceDate === d}
                  onPress={() => setAbsenceDate(d)}
                />
              );
            })}
          </View>
          <TextField
            label="Hoặc nhập ngày (YYYY-MM-DD)"
            value={absenceDate}
            onChangeText={setAbsenceDate}
            placeholder="2026-12-25"
          />
        </View>

        <View style={styles.gapSm}>
          <ThemedText type="smallBold">Phạm vi nghỉ</ThemedText>
          <View style={styles.wrap}>
            {SESSION_LABELS.map((s) => (
              <FilterChip
                key={s.id}
                label={s.label}
                selected={session === s.id}
                onPress={() => setSession(s.id)}
              />
            ))}
          </View>
        </View>

        <TextField
          label="Lý do nghỉ (bắt buộc khi khóa)"
          value={reason}
          onChangeText={setReason}
          placeholder="Ví dụ: Nghỉ ốm đột xuất, hội chẩn khẩn cấp…"
          multiline
        />

        <Button
          title="Xem trước lịch khám bị ảnh hưởng"
          icon="eye-outline"
          loading={previewMut.busy}
          onPress={handlePreview}
        />
      </Card>

      {preview ? (
        <Card accent={theme.warning} style={styles.gap}>
          <ThemedText type="heading">
            Xem trước ảnh hưởng · {preview.doctor.profile.full_name}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Ngày {fmtDate(preview.absenceDate)} · Khóa {preview.slotsToLock.length} khung giờ ·{' '}
            {preview.affected.totalAffected} lịch bị ảnh hưởng ({preview.affected.reassignableCount} có thể điều phối,{' '}
            {preview.affected.protectedCount} được bảo vệ).
          </ThemedText>

          <View style={styles.wrap}>
            {(Object.keys(CATEGORY_LABELS) as AffectedCategory[]).map((cat) => {
              const count = preview.affected.byCategory[cat];
              if (count === 0) return null;
              return (
                <View key={cat} style={[styles.badge, { backgroundColor: theme.backgroundElement }]}>
                  <ThemedText type="caption">
                    {CATEGORY_LABELS[cat]}: {count}
                  </ThemedText>
                </View>
              );
            })}
          </View>

          {preview.affected.items.length === 0 ? (
            <Notice tone="info">Không có lịch khám nào bị ảnh hưởng trong khung thời gian này.</Notice>
          ) : (
            <View style={styles.gapSm}>
              {preview.affected.items.map(({ view, category, reassignable }) => (
                <View
                  key={view.appointment.id}
                  style={[styles.apptRow, { backgroundColor: theme.backgroundElement }]}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">
                      #{view.appointment.id} · {view.patient.full_name}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {timeLabel(view.slot.start_time)}–{timeLabel(view.slot.end_time)} · {CATEGORY_LABELS[category]}
                    </ThemedText>
                  </View>
                  {!reassignable ? (
                    <ThemedText type="caption" themeColor="warning">
                      Không tự đổi
                    </ThemedText>
                  ) : null}
                </View>
              ))}
            </View>
          )}

          {!activeAbsenceId ? (
            <Button
              title="Xác nhận khóa lịch bác sĩ"
              variant="danger"
              icon="lock-closed-outline"
              disabled={!reason.trim()}
              onPress={() => setConfirmLockOpen(true)}
            />
          ) : (
            <Notice tone="success">
              Đã khóa lịch thành công (Mã: {activeAbsenceId}). Bạn có thể tiến hành Bulk Reschedule bên dưới.
            </Notice>
          )}
        </Card>
      ) : null}

      {preview && activeAbsenceId && reassignableItems.length > 0 ? (
        <Card accent={theme.primary} style={styles.gap}>
          <ThemedText type="heading">Điều phối hàng loạt (Bulk Reschedule)</ThemedText>

          {preview.substitutes.length > 0 ? (
            <SelectField
              label="Bác sĩ thay thế gợi ý (ưu tiên cùng chuyên khoa & chi nhánh)"
              value={selectedSubstituteId}
              options={preview.substitutes.map((s) => ({
                value: s.doctor.doctor.id,
                label: s.doctor.profile.full_name,
                subtitle: `${s.sameSpecialty ? 'Cùng chuyên khoa' : s.doctor.specialty?.name ?? ''} · ${
                  s.sameBranch ? 'Cùng chi nhánh' : 'Khác chi nhánh'
                } · ${s.availableSlots.length} khung trống`,
              }))}
              onChange={setSelectedSubstituteId}
            />
          ) : (
            <Notice tone="warning">
              Không tìm thấy bác sĩ thay thế có khung giờ trống. Hệ thống mặc định gửi thông báo mời bệnh nhân chọn lại lịch.
            </Notice>
          )}

          <View style={styles.gapSm}>
            {reassignableItems.map(({ view }) => {
              const id = view.appointment.id;
              const strategy = perApptStrategy[id] ?? 'notify_patient_reselect';
              return (
                <View key={id} style={[styles.apptRowCol, { borderColor: theme.border }]}>
                  <ThemedText type="smallBold">
                    #{id} · {view.patient.full_name} ({timeLabel(view.slot.start_time)})
                  </ThemedText>
                  <View style={styles.wrap}>
                    {(
                      [
                        ['reassign_doctor', 'Chuyển BS thay thế'],
                        ['change_slot', 'Đổi khung giờ khác'],
                        ['notify_patient_reselect', 'Mời BN chọn lại'],
                        ['manual_handling', 'Xử lý thủ công'],
                      ] as const
                    ).map(([st, label]) => (
                      <FilterChip
                        key={st}
                        label={label}
                        selected={strategy === st}
                        onPress={() => setPerApptStrategy((prev) => ({ ...prev, [id]: st }))}
                      />
                    ))}
                  </View>
                </View>
              );
            })}
          </View>

          <Button
            title={`Thực hiện điều phối (${reassignableItems.length} lịch)`}
            icon="swap-horizontal"
            loading={bulkMut.busy}
            onPress={() => setConfirmBulkOpen(true)}
          />
        </Card>
      ) : null}

      {lastBatch ? (
        <Card style={styles.gap}>
          <ThemedText type="heading">Kết quả Bulk Reschedule</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Thành công: {lastBatch.succeeded_count}/{lastBatch.total_count} · Thất bại: {lastBatch.failed_count}
          </ThemedText>
          {lastBatch.items.map((item) => (
            <View key={item.id} style={[styles.apptRow, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="smallBold">Lịch #{item.appointment_id}</ThemedText>
              <ThemedText
                type="caption"
                themeColor={item.status === 'succeeded' ? 'success' : 'danger'}>
                {item.status === 'succeeded' ? 'Đã xử lý' : `Lỗi: ${item.error_code ?? 'UNKNOWN'}`}
              </ThemedText>
            </View>
          ))}
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="heading">Lịch nghỉ bác sĩ đã tạo</ThemedText>
        {!absenceData?.absences.length ? (
          <EmptyState
            icon="calendar-outline"
            title="Chưa có lịch nghỉ đột xuất"
            description="Các lịch nghỉ bác sĩ đã khóa sẽ xuất hiện tại đây."
          />
        ) : (
          absenceData.absences.map((ab, i) => {
            const doc = snapshot.doctors.find((d) => d.doctor.id === ab.doctor_id);
            return (
              <View key={ab.id} style={styles.gapSm}>
                {i > 0 ? <Divider /> : null}
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">{doc?.profile.full_name ?? ab.doctor_id}</ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {fmtDate(ab.absence_date)} · {SESSION_LABELS.find((s) => s.id === ab.session)?.label} ·{' '}
                      {ab.status === 'active' ? 'Đang khóa' : 'Đã mở lại'}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textTertiary">
                      Lý do: {ab.reason}
                    </ThemedText>
                  </View>
                  {ab.status === 'active' ? (
                    <Button
                      title="Mở lại"
                      size="sm"
                      variant="secondary"
                      loading={reopenMut.busy}
                      onPress={() => handleReopen(ab.id)}
                    />
                  ) : null}
                </View>
              </View>
            );
          })
        )}
      </Card>

      <ConfirmDialog
        open={confirmLockOpen}
        tone="danger"
        title="Xác nhận khóa lịch bác sĩ?"
        message={`Hệ thống sẽ khóa ${preview?.slotsToLock.length ?? 0} khung giờ và gửi thông báo tới ${
          preview?.affected.reassignableCount ?? 0
        } bệnh nhân bị ảnh hưởng.`}
        confirmLabel="Khóa lịch ngay"
        loading={createMut.busy}
        onClose={() => setConfirmLockOpen(false)}
        onConfirm={handleConfirmLock}
      />

      <ConfirmDialog
        open={confirmBulkOpen}
        tone="primary"
        title="Xác nhận Bulk Reschedule?"
        message={`Thực hiện điều phối cho ${reassignableItems.length} lịch khám. Mọi thay đổi sẽ được ghi vào Audit Log và gửi thông báo tới bệnh nhân.`}
        confirmLabel="Thực hiện"
        loading={bulkMut.busy}
        onClose={() => setConfirmBulkOpen(false)}
        onConfirm={handleExecuteBulk}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  gapSm: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  flex: { flex: 1 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  badge: { paddingHorizontal: Spacing.two, paddingVertical: 4, borderRadius: Radius.sm },
  apptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.two + 2,
    borderRadius: Radius.md,
    gap: Spacing.two,
  },
  apptRowCol: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.two + 2,
    gap: Spacing.two,
  },
});
