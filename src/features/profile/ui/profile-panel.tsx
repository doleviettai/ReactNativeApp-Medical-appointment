import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { normalizePhone, validateProfile } from '@/core/domain/profile-rules';
import type { Gender, PersonalInput, Profile, Role } from '@/core/domain/types';
import { errorCode } from '@/core/errors';
import { fmtDate, fmtDateTime, parseVNDate } from '@/core/utils/format';
import { ERROR_MESSAGE, GENDER_LABEL, PROFILE_FIELD_ERROR } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { Divider } from '@/shared/ui/misc';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

import { updateProfile, useProfile } from '../hooks/use-profile';
import { ChangePasswordCard } from './change-password-card';
import { PhotoActions } from './photo-actions';

export interface ProfileStatistic {
  label: string;
  value: number;
  icon: IconName;
  onPress?: () => void;
}

type Draft = Omit<PersonalInput, 'date_of_birth'> & { dob: string };
const toDraft = (p: Profile): Draft => ({
  full_name: p.full_name,
  phone: p.phone,
  dob: p.date_of_birth ? fmtDate(p.date_of_birth) : '',
  gender: p.gender,
  address: p.address,
});

const ROLE_TEXT: Record<Role, { name: string; title: string }> = {
  patient: { name: 'Bệnh nhân', title: 'Hồ sơ bệnh nhân' },
  doctor: { name: 'Bác sĩ', title: 'Thông tin cá nhân bác sĩ' },
  admin: { name: 'Quản trị viên', title: 'Thông tin cá nhân quản trị viên' },
};

/**
 * "Hồ sơ của tôi" — photo, personal info, password, account info, statistics and sign-out.
 * TODO: two-step verification (MFA) from the web app.
 */
export function ProfilePanel({
  userId,
  statistics = [],
  summaryAction,
  onSignOut,
}: {
  userId: string;
  statistics?: ProfileStatistic[];
  summaryAction?: { label: string; onPress: () => void };
  onSignOut: () => void;
}) {
  const theme = useTheme();
  const toast = useToast();
  const { data: profile, loading, error, reload } = useProfile(userId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  if (loading && !profile) return <SkeletonList count={3} height={140} />;
  if (error || !profile) return <ErrorState onRetry={reload} />;

  const role = ROLE_TEXT[profile.role].name;
  const editing = draft !== null;

  async function save() {
    if (!draft || !profile) return;
    const dob = parseVNDate(draft.dob);
    const input: PersonalInput = {
      full_name: draft.full_name,
      phone: draft.phone,
      date_of_birth: dob ?? '',
      gender: draft.gender,
      address: draft.address,
    };
    const errs = validateProfile(input);
    const next: Partial<Record<keyof Draft, string>> = {};
    if (errs.full_name) next.full_name = PROFILE_FIELD_ERROR[errs.full_name];
    if (errs.phone) next.phone = PROFILE_FIELD_ERROR[errs.phone];
    if (dob === null || errs.date_of_birth) next.dob = PROFILE_FIELD_ERROR.DOB_INVALID;
    if (errs.address) next.address = PROFILE_FIELD_ERROR[errs.address];
    setFieldErrors(next);
    if (Object.keys(next).length) {
      setFormError(ERROR_MESSAGE.VALIDATION.description);
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await updateProfile(profile.id, input, profile.updated_at);
      setDraft(null);
      toast({ tone: 'success', title: 'Đã lưu thông tin cá nhân.' });
    } catch (err) {
      setFormError(ERROR_MESSAGE[errorCode(err)].description);
    } finally {
      setSaving(false);
    }
  }

  const rows: [string, string][] = [
    ['Họ và tên', profile.full_name || 'Chưa cập nhật'],
    ['Số điện thoại', profile.phone || 'Chưa cập nhật'],
    ['Ngày sinh', profile.date_of_birth ? fmtDate(profile.date_of_birth) : 'Chưa cập nhật'],
    ['Giới tính', GENDER_LABEL[profile.gender]],
    ['Email đăng nhập', profile.email || 'Chưa cập nhật'],
    ['Địa chỉ liên hệ', profile.address || 'Chưa cập nhật'],
  ];

  return (
    <View style={styles.root}>
      <View style={[styles.banner, { backgroundColor: theme.primary }]}>
        <ThemedText type="caption" themeColor="onPrimary" style={styles.eyebrow}>
          HỒ SƠ CỦA TÔI
        </ThemedText>
        <ThemedText type="subtitle" themeColor="onPrimary">
          {ROLE_TEXT[profile.role].title}
        </ThemedText>
        <ThemedText type="small" themeColor="onPrimary" style={styles.bannerText}>
          Cập nhật thông tin để phòng khám liên hệ và hỗ trợ bạn chính xác hơn.
        </ThemedText>
      </View>

      <Card style={styles.identity}>
        <Avatar name={profile.full_name} url={profile.avatar_url} size={72} />
        <View style={styles.flex}>
          <ThemedText type="heading">{profile.full_name || role}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {profile.email}
          </ThemedText>
          <View style={[styles.rolePill, { backgroundColor: theme.primarySoft }]}>
            <Icon name="checkmark" size={13} color="primary" />
            <ThemedText type="smallBold" themeColor="primary">
              {role}
            </ThemedText>
          </View>
          <PhotoActions profile={profile} />
        </View>
      </Card>

      {statistics.length ? (
        <Card style={styles.gap}>
          <View style={styles.rowBetween}>
            <ThemedText type="heading">Tổng quan lịch khám</ThemedText>
            {summaryAction ? (
              <Button title={summaryAction.label} variant="ghost" size="sm" iconRight="chevron-forward" onPress={summaryAction.onPress} />
            ) : null}
          </View>
          <View style={styles.stats}>
            {statistics.map((s) =>
              s.onPress ? (
                <Pressable
                  key={s.label}
                  onPress={s.onPress}
                  accessibilityRole="button"
                  style={[styles.stat, { backgroundColor: theme.backgroundElement }]}>
                  <Icon name={s.icon} size={18} color="primary" />
                  <ThemedText type="small" themeColor="textSecondary">
                    {s.label}
                  </ThemedText>
                  <ThemedText type="number">{s.value}</ThemedText>
                </Pressable>
              ) : (
                <View key={s.label} style={[styles.stat, { backgroundColor: theme.backgroundElement }]}>
                  <Icon name={s.icon} size={18} color="primary" />
                  <ThemedText type="small" themeColor="textSecondary">
                    {s.label}
                  </ThemedText>
                  <ThemedText type="number">{s.value}</ThemedText>
                </View>
              ),
            )}
          </View>
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Thông tin cá nhân</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Thông tin liên hệ và hồ sơ đặt lịch của bạn.
            </ThemedText>
          </View>
          {!editing ? (
            <Button
              title="Chỉnh sửa"
              variant="secondary"
              size="sm"
              icon="create-outline"
              onPress={() => {
                setDraft(toDraft(profile));
                setFieldErrors({});
                setFormError('');
              }}
            />
          ) : null}
        </View>

        {formError ? (
          <Notice tone="danger" title="Chưa thể hoàn tất thay đổi">
            {formError}
          </Notice>
        ) : null}

        {!editing ? (
          <View style={styles.rows}>
            {rows.map(([label, value]) => (
              <View key={label} style={styles.dataRow}>
                <ThemedText type="small" themeColor="textSecondary">
                  {label}
                </ThemedText>
                {label === 'Số điện thoại' && profile.phone ? (
                  <ThemedText type="link" onPress={() => void Linking.openURL('tel:' + profile.phone).catch(() => undefined)}>
                    {value}
                  </ThemedText>
                ) : (
                  <ThemedText type="smallBold">{value}</ThemedText>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.rows}>
            <TextField
              label="Họ và tên"
              required
              value={draft.full_name}
              onChangeText={(v) => setDraft({ ...draft, full_name: v })}
              autoComplete="name"
              maxLength={100}
              error={fieldErrors.full_name}
            />
            <TextField
              label="Số điện thoại"
              value={draft.phone}
              onChangeText={(v) => setDraft({ ...draft, phone: normalizePhone(v) })}
              keyboardType="phone-pad"
              autoComplete="tel"
              hint="10 chữ số, bắt đầu bằng 0. Có thể để trống."
              error={fieldErrors.phone}
            />
            <TextField
              label="Ngày sinh"
              placeholder="dd/mm/yyyy"
              value={draft.dob}
              onChangeText={(v) => setDraft({ ...draft, dob: v.replace(/[^\d/]/g, '').slice(0, 10) })}
              keyboardType="numbers-and-punctuation"
              error={fieldErrors.dob}
            />
            <View style={styles.genderField}>
              <ThemedText type="label" themeColor="textSecondary">
                Giới tính
              </ThemedText>
              <View style={styles.genderRow}>
                {(['', 'male', 'female', 'other'] as (Gender | '')[]).map((g) => (
                  <FilterChip key={g || 'none'} label={GENDER_LABEL[g]} selected={draft.gender === g} onPress={() => setDraft({ ...draft, gender: g })} />
                ))}
              </View>
            </View>
            <TextField label="Email đăng nhập" value={profile.email} editable={false} hint="Email được đồng bộ từ tài khoản đăng nhập." />
            <TextField
              label="Địa chỉ liên hệ"
              multiline
              value={draft.address}
              onChangeText={(v) => setDraft({ ...draft, address: v })}
              maxLength={500}
              autoComplete="street-address"
              hint={`${draft.address.length}/500 ký tự`}
              error={fieldErrors.address}
            />
            <View style={styles.actions}>
              <Button
                title="Bỏ thay đổi"
                variant="secondary"
                onPress={() => {
                  setDraft(null);
                  setFieldErrors({});
                  setFormError('');
                }}
                disabled={saving}
                style={styles.flex}
              />
              <Button title="Lưu hồ sơ" icon="save-outline" onPress={save} loading={saving} style={styles.flex} />
            </View>
          </View>
        )}
        <Notice tone="info" icon="shield-checkmark-outline">
          Thông tin định danh, email và vai trò được bảo vệ. Chỉ người được cấp quyền mới truy cập được hồ sơ của bạn.
        </Notice>
      </Card>

      <ChangePasswordCard />

      <Card style={styles.gap}>
        <ThemedText type="heading">Thông tin tài khoản</ThemedText>
        <View style={styles.dataRow}>
          <ThemedText type="small" themeColor="textSecondary">
            Vai trò
          </ThemedText>
          <ThemedText type="smallBold">{role}</ThemedText>
        </View>
        <View style={styles.dataRow}>
          <ThemedText type="small" themeColor="textSecondary">
            Ngày tham gia
          </ThemedText>
          <ThemedText type="smallBold">{fmtDateTime(profile.created_at)}</ThemedText>
        </View>
        <View style={styles.dataRow}>
          <ThemedText type="small" themeColor="textSecondary">
            Cập nhật gần nhất
          </ThemedText>
          <ThemedText type="smallBold">{fmtDateTime(profile.updated_at)}</ThemedText>
        </View>
        <Divider />
        <Button title="Đăng xuất" variant="secondary" icon="log-out-outline" onPress={() => setConfirmSignOut(true)} fullWidth />
      </Card>

      <ConfirmDialog
        open={confirmSignOut}
        title="Đăng xuất?"
        message="Bạn sẽ cần đăng nhập lại để tiếp tục sử dụng ClinicCare."
        confirmLabel="Đăng xuất"
        tone="danger"
        onClose={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          onSignOut();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.three },
  flex: { flex: 1, gap: 2 },
  gap: { gap: Spacing.three },
  banner: { borderRadius: Radius.xl, padding: Spacing.four, gap: Spacing.one },
  eyebrow: { opacity: 0.8 },
  bannerText: { opacity: 0.9 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  rolePill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: Radius.full, paddingHorizontal: Spacing.two + 2, paddingVertical: 2, marginVertical: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  stats: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  stat: { flex: 1, minWidth: 140, borderRadius: Radius.md, padding: Spacing.three - 4, gap: 4 },
  rows: { gap: Spacing.three },
  dataRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three, flexWrap: 'wrap' },
  genderField: { gap: Spacing.one + 2 },
  genderRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.two },
});
