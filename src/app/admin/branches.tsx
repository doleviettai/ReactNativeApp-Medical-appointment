import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { isValidCoordinates, type Coordinates, type GeocodedPlace } from '@/core/domain/geo-rules';
import type { Branch } from '@/core/domain/types';
import {
  useAddressSearch,
  useBranchLocationHistory,
  useBranches,
  useReverseGeocode,
  useSaveBranch,
} from '@/features/branches/hooks/use-branches';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { requestCurrentLocation } from '@/shared/platform/location';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox } from '@/shared/ui/checkbox';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminBranchesScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline } = useOffline();

  const { data: branches, loading } = useBranches({ includeInactive: true });
  const saveMut = useSaveBranch();
  const searchMut = useAddressSearch();
  const reverseMut = useReverseGeocode();

  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<{
    sourceKey: string;
    name: string;
    address: string;
    city: string;
    district: string;
    latText: string;
    lngText: string;
    phone: string;
    emergencyPhone: string;
    operatingHours: string;
    contactEmail: string;
    isActive: boolean;
    reason: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodedPlace[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [focusSeq, setFocusSeq] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const selectedBranch: Branch | null = useMemo(() => {
    if (selectedId === 'new') return null;
    if (!branches || branches.length === 0) return null;
    return branches.find((b) => b.id === selectedId) ?? branches[0] ?? null;
  }, [branches, selectedId]);

  const { data: history } = useBranchLocationHistory(user?.id, selectedBranch?.id);

  const activeSourceKey =
    selectedId === 'new'
      ? 'new'
      : selectedBranch
        ? `${selectedBranch.id}:v${selectedBranch.location_version}`
        : 'empty';

  const form = useMemo(() => {
    if (draft && draft.sourceKey === activeSourceKey) return draft;
    if (selectedId === 'new') {
      return {
        sourceKey: 'new',
        name: '',
        address: '',
        city: '',
        district: '',
        latText: '',
        lngText: '',
        phone: '',
        emergencyPhone: '1900 6868',
        operatingHours: '07:30 - 17:30 (Thứ 2 - Thứ 7)',
        contactEmail: '',
        isActive: true,
        reason: '',
      };
    }
    if (selectedBranch) {
      return {
        sourceKey: activeSourceKey,
        name: selectedBranch.name,
        address: selectedBranch.address,
        city: selectedBranch.city,
        district: selectedBranch.district,
        latText: selectedBranch.latitude !== null ? String(selectedBranch.latitude) : '',
        lngText: selectedBranch.longitude !== null ? String(selectedBranch.longitude) : '',
        phone: selectedBranch.phone,
        emergencyPhone: selectedBranch.emergency_phone,
        operatingHours: selectedBranch.operating_hours,
        contactEmail: selectedBranch.contact_email,
        isActive: selectedBranch.is_active,
        reason: '',
      };
    }
    return {
      sourceKey: 'empty',
      name: '',
      address: '',
      city: '',
      district: '',
      latText: '',
      lngText: '',
      phone: '',
      emergencyPhone: '',
      operatingHours: '',
      contactEmail: '',
      isActive: true,
      reason: '',
    };
  }, [draft, activeSourceKey, selectedId, selectedBranch]);

  const patchForm = (patch: Partial<Omit<typeof form, 'sourceKey'>>) => {
    setDraft({ ...form, ...patch, sourceKey: activeSourceKey });
  };

  const name = form.name;
  const address = form.address;
  const city = form.city;
  const district = form.district;
  const latText = form.latText;
  const lngText = form.lngText;
  const phone = form.phone;
  const emergencyPhone = form.emergencyPhone;
  const operatingHours = form.operatingHours;
  const contactEmail = form.contactEmail;
  const isActive = form.isActive;
  const reason = form.reason;

  const setName = (v: string) => patchForm({ name: v });
  const setAddress = (v: string) => patchForm({ address: v });
  const setCity = (v: string) => patchForm({ city: v });
  const setDistrict = (v: string) => patchForm({ district: v });
  const setLatText = (v: string) => patchForm({ latText: v });
  const setLngText = (v: string) => patchForm({ lngText: v });
  const setPhone = (v: string) => patchForm({ phone: v });
  const setEmergencyPhone = (v: string) => patchForm({ emergencyPhone: v });
  const setOperatingHours = (v: string) => patchForm({ operatingHours: v });
  const setContactEmail = (v: string) => patchForm({ contactEmail: v });
  const setIsActive = (v: boolean) => patchForm({ isActive: v });
  const setReason = (v: string) => patchForm({ reason: v });

  const loadBranchIntoForm = (branch: Branch) => {
    setSelectedId(branch.id);
    setDraft(null);
    setSearchResults([]);
    setSearchError(null);
    setFocusSeq((s) => s + 1);
  };

  const startCreateNew = () => {
    setSelectedId('new');
    setDraft(null);
    setSearchResults([]);
    setSearchError(null);
    setFocusSeq((s) => s + 1);
  };

  const focusKey = `${activeSourceKey}#${focusSeq}`;

  const parsedCoords: Coordinates | null = useMemo(() => {
    const lat = Number(latText.trim());
    const lng = Number(lngText.trim());
    if (!latText.trim() || !lngText.trim()) return null;
    return isValidCoordinates(lat, lng) ? { latitude: lat, longitude: lng } : null;
  }, [latText, lngText]);

  const handlePinChange = (coords: Coordinates) => {
    patchForm({ latText: String(coords.latitude), lngText: String(coords.longitude) });
  };

  const handleAddressSearch = async () => {
    setSearchError(null);
    const res = await searchMut.run(searchQuery, { isOnline });
    if (!res.ok) {
      setSearchError('Không thể kết nối dịch vụ tìm địa chỉ.');
      return;
    }
    if (!res.value.ok) {
      const msg =
        res.value.errorCode === 'EMPTY_QUERY'
          ? 'Nhập tên đường, quận/huyện hoặc tỉnh/thành phố để tìm kiếm.'
          : res.value.errorCode === 'OFFLINE'
            ? 'Đang ngoại tuyến — không thể tìm địa chỉ trực tuyến.'
            : 'Dịch vụ tìm địa chỉ tạm thời không phản hồi. Bạn vẫn có thể chọn ghim trên bản đồ hoặc nhập tọa độ.';
      setSearchError(msg);
      return;
    }
    setSearchResults(res.value.places);
    if (res.value.places.length === 0) {
      setSearchError('Không tìm thấy địa chỉ phù hợp. Thử nhập rõ tên quận/huyện, tỉnh/thành phố.');
    }
  };

  const handleSelectSearchPlace = (place: GeocodedPlace) => {
    patchForm({
      address: place.address,
      city: place.city || form.city,
      district: place.district || form.district,
      latText: String(place.latitude),
      lngText: String(place.longitude),
    });
    setSearchResults([]);
    setSearchError(null);
    setFocusSeq((s) => s + 1);
    toast({ tone: 'success', title: 'Đã chọn vị trí trên bản đồ', description: place.displayName });
  };

  const handleReverseGeocode = async () => {
    if (!parsedCoords) {
      toast({ tone: 'error', title: 'Chưa có tọa độ hợp lệ để tra cứu địa chỉ' });
      return;
    }
    const res = await reverseMut.run(parsedCoords, { isOnline });
    if (!res.ok || !res.value.ok) {
      toast({
        tone: 'error',
        title: 'Không thể lấy địa chỉ tự động',
        description: !isOnline ? 'Thiết bị đang ngoại tuyến.' : 'Vui lòng nhập địa chỉ thủ công.',
      });
      return;
    }
    if (!res.value.place) {
      toast({ tone: 'info', title: 'Không tìm thấy địa chỉ tại tọa độ này' });
      return;
    }
    patchForm({
      address: res.value.place.address,
      city: res.value.place.city || form.city,
      district: res.value.place.district || form.district,
    });
    toast({ tone: 'success', title: 'Đã cập nhật địa chỉ theo ghim bản đồ' });
  };

  const handleUseCurrentGps = async () => {
    setGpsBusy(true);
    try {
      const res = await requestCurrentLocation();
      if (res.status === 'granted') {
        const lat = Math.round(res.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(res.coords.longitude * 1_000_000) / 1_000_000;
        patchForm({ latText: String(lat), lngText: String(lng) });
        setFocusSeq((s) => s + 1);
        toast({ tone: 'success', title: 'Đã lấy tọa độ GPS hiện tại', description: `${lat}, ${lng}` });
      } else if (res.status === 'denied') {
        toast({
          tone: 'error',
          title: res.reason === 'blocked' ? 'Quyền vị trí đang bị chặn' : 'Quyền GPS bị từ chối',
          description:
            res.reason === 'blocked'
              ? 'Hãy bật lại quyền vị trí trong cài đặt trình duyệt/điện thoại hoặc chọn điểm trực tiếp trên bản đồ.'
              : 'Hãy cấp quyền vị trí hoặc chọn điểm trực tiếp trên bản đồ.',
        });
      } else {
        toast({
          tone: 'info',
          title:
            res.reason === 'timeout'
              ? 'Quá thời gian chờ tín hiệu GPS'
              : res.reason === 'insecure_context'
                ? 'Cần kết nối HTTPS để dùng GPS'
                : res.reason === 'gps_unavailable'
                  ? 'Không lấy được vị trí'
                  : 'Thiết bị chưa hỗ trợ GPS trực tiếp',
          description:
            res.reason === 'gps_unavailable'
              ? 'Hãy bật định vị trên điện thoại rồi thử lại, hoặc chạm/kéo ghim trên bản đồ.'
              : 'Bạn có thể tìm địa chỉ hoặc chạm/kéo ghim trên bản đồ.',
        });
      }
    } finally {
      setGpsBusy(false);
    }
  };

  const validateBeforeConfirm = () => {
    if (!user || user.role !== 'admin') {
      toast({ tone: 'error', ...ERROR_MESSAGE.FORBIDDEN });
      return;
    }
    if (!name.trim() || !address.trim()) {
      toast({ tone: 'error', title: 'Thiếu thông tin bắt buộc', description: 'Vui lòng nhập tên chi nhánh và địa chỉ phòng khám.' });
      return;
    }
    if (!parsedCoords) {
      toast({
        tone: 'error',
        title: 'Tọa độ không hợp lệ',
        description: 'Vui lòng chọn vị trí trên bản đồ hoặc nhập vĩ độ (-90..90), kinh độ (-180..180) hợp lệ.',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSave = async () => {
    if (!user || !parsedCoords) return;
    setConfirmOpen(false);
    const res = await saveMut.run(user.id, {
      id: selectedId === 'new' ? undefined : (selectedBranch?.id ?? undefined),
      name,
      address,
      city,
      district,
      latitude: parsedCoords.latitude,
      longitude: parsedCoords.longitude,
      phone,
      emergency_phone: emergencyPhone,
      operating_hours: operatingHours,
      contact_email: contactEmail,
      is_active: isActive,
      reason,
    });

    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    loadBranchIntoForm(res.value);
    toast({
      tone: 'success',
      title: 'Đã lưu & đồng bộ vị trí phòng khám',
      description: `${res.value.name} (phiên bản v${res.value.location_version}) đã đồng bộ tới Bác sĩ và Bệnh nhân.`,
    });
  };

  if (user?.role !== 'admin') {
    return (
      <Screen scroll>
        <EmptyState
          icon="lock-closed-outline"
          title="Không có quyền truy cập"
          description="Chỉ Quản trị viên (Admin) mới được quản lý và thay đổi vị trí phòng khám."
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <PageHeader
        eyebrow="Quản trị vị trí tập trung"
        title="Vị trí phòng khám & Chi nhánh"
        subtitle="Mọi thay đổi vị trí sẽ lưu tập trung, tăng phiên bản và đồng bộ tức thời đến Bác sĩ và Bệnh nhân."
        action={<Button title="Thêm chi nhánh" icon="add-circle-outline" size="sm" onPress={startCreateNew} />}
      />

      {/* Branch Selector List */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Danh sách chi nhánh ({branches?.length ?? 0})</ThemedText>
        {loading && !branches ? (
          <ActivityIndicator color={theme.primary} />
        ) : (branches ?? []).length === 0 ? (
          <EmptyState icon="business-outline" title="Chưa có chi nhánh nào" description="Nhấn Thêm chi nhánh để khởi tạo." />
        ) : (
          <View style={styles.branchList}>
            {(branches ?? []).map((b) => {
              const active = selectedId !== 'new' && selectedBranch?.id === b.id;
              return (
                <Pressable
                  key={b.id}
                  accessibilityRole="button"
                  onPress={() => loadBranchIntoForm(b)}
                  style={[
                    styles.branchItem,
                    {
                      borderColor: active ? theme.primary : theme.border,
                      backgroundColor: active ? theme.primarySoft : theme.surface,
                    },
                  ]}>
                  <View style={styles.flex}>
                    <View style={styles.rowBetween}>
                      <ThemedText type="smallBold">{b.name}</ThemedText>
                      <ThemedText type="caption" themeColor={b.is_active ? 'primary' : 'textTertiary'}>
                        v{b.location_version} · {b.is_active ? 'Đang hoạt động' : 'Tạm ngưng'}
                      </ThemedText>
                    </View>
                    <ThemedText type="caption" themeColor="textSecondary">
                      {b.address}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textTertiary">
                      {[b.district, b.city].filter(Boolean).join(', ')} · Tọa độ:{' '}
                      {b.latitude !== null && b.longitude !== null
                        ? `${b.latitude.toFixed(6)}, ${b.longitude.toFixed(6)}`
                        : 'Chưa thiết lập'}
                    </ThemedText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </Card>

      {/* Search Address & Interactive Pin Map */}
      <Card style={styles.gap}>
        <ThemedText type="heading">
          {selectedId === 'new' ? 'Thiết lập vị trí chi nhánh mới' : `Chỉnh sửa vị trí: ${selectedBranch?.name ?? ''}`}
        </ThemedText>

        <View style={styles.searchRow}>
          <View style={styles.flex}>
            <TextField
              label="Tìm địa chỉ trên bản đồ (VD: 155 Nguyễn Văn Linh, Hải Châu, Đà Nẵng)"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Nhập địa chỉ, quận/huyện, tỉnh/thành phố…"
              returnKeyType="search"
              onSubmitEditing={handleAddressSearch}
            />
          </View>
          <Button
            title="Tìm"
            icon="search-outline"
            size="sm"
            loading={searchMut.busy}
            onPress={handleAddressSearch}
          />
        </View>

        {searchError ? <Notice tone="warning">{searchError}</Notice> : null}

        {searchResults.length > 0 ? (
          <View style={[styles.resultsBox, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="caption" themeColor="textSecondary">
              Chọn một kết quả để tự động điền địa chỉ & tọa độ:
            </ThemedText>
            {searchResults.map((place, idx) => (
              <Pressable
                key={`${place.latitude}-${place.longitude}-${idx}`}
                accessibilityRole="button"
                onPress={() => handleSelectSearchPlace(place)}
                style={[styles.resultRow, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <Icon name="location-outline" size={18} color="primary" />
                <View style={styles.flex}>
                  <ThemedText type="smallBold">{place.displayName}</ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    {place.latitude.toFixed(6)}, {place.longitude.toFixed(6)}
                  </ThemedText>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.wrap}>
          <Button
            title="Lấy tọa độ GPS hiện tại"
            icon="locate-outline"
            size="sm"
            variant="secondary"
            loading={gpsBusy}
            onPress={handleUseCurrentGps}
          />
          <Button
            title="Lấy địa chỉ từ ghim hiện tại"
            icon="compass-outline"
            size="sm"
            variant="secondary"
            loading={reverseMut.busy}
            disabled={!parsedCoords}
            onPress={handleReverseGeocode}
          />
        </View>

        <InAppRouteMap
          branches={selectedBranch ? [selectedBranch] : []}
          selectedBranchId={selectedBranch?.id ?? null}
          userCoords={null}
          editablePin={parsedCoords}
          onEditablePinChange={handlePinChange}
          focusKey={focusKey}
          isOnline={isOnline}
          height={320}
        />

        {/* Selected Location Summary */}
        <View
          style={[
            styles.coordSummary,
            {
              backgroundColor: parsedCoords ? theme.primarySoft : theme.warningSoft,
              borderColor: parsedCoords ? theme.primary : theme.warning,
            },
          ]}>
          <ThemedText type="smallBold" themeColor={parsedCoords ? 'primary' : 'warningText'}>
            {parsedCoords ? 'Vị trí đang chọn' : 'Chưa có tọa độ hợp lệ'}
          </ThemedText>
          <ThemedText type="small">Địa chỉ: {address.trim() || 'Chưa nhập'}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            Vĩ độ (Lat): {parsedCoords ? parsedCoords.latitude.toFixed(6) : '--'} · Kinh độ (Lng):{' '}
            {parsedCoords ? parsedCoords.longitude.toFixed(6) : '--'}
          </ThemedText>
        </View>
      </Card>

      {/* Branch Details & Coordinates Form */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Thông tin chi nhánh & Tọa độ chính xác</ThemedText>
        <TextField label="Tên phòng khám / chi nhánh *" value={name} onChangeText={setName} placeholder="VD: ClinicCare Đà Nẵng" />
        <TextField
          label="Địa chỉ chi tiết *"
          value={address}
          onChangeText={setAddress}
          placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố"
          multiline
        />
        <View style={styles.twoCol}>
          <View style={styles.flex}>
            <TextField label="Tỉnh / Thành phố" value={city} onChangeText={setCity} placeholder="VD: Đà Nẵng" />
          </View>
          <View style={styles.flex}>
            <TextField label="Quận / Huyện" value={district} onChangeText={setDistrict} placeholder="VD: Quận Hải Châu" />
          </View>
        </View>
        <View style={styles.twoCol}>
          <View style={styles.flex}>
            <TextField
              label="Vĩ độ (Latitude) *"
              value={latText}
              onChangeText={setLatText}
              placeholder="16.054407"
              keyboardType="numeric"
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Kinh độ (Longitude) *"
              value={lngText}
              onChangeText={setLngText}
              placeholder="108.202167"
              keyboardType="numeric"
            />
          </View>
        </View>
        <View style={styles.twoCol}>
          <View style={styles.flex}>
            <TextField label="Điện thoại liên hệ" value={phone} onChangeText={setPhone} placeholder="0236 3888 999" keyboardType="phone-pad" />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Hotline khẩn cấp"
              value={emergencyPhone}
              onChangeText={setEmergencyPhone}
              placeholder="1900 6868"
              keyboardType="phone-pad"
            />
          </View>
        </View>
        <TextField
          label="Giờ hoạt động"
          value={operatingHours}
          onChangeText={setOperatingHours}
          placeholder="07:30 - 18:00 (Thứ 2 - Thứ 7)"
        />
        <TextField
          label="Email chi nhánh"
          value={contactEmail}
          onChangeText={setContactEmail}
          placeholder="danang@cliniccare.vn"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <TextField
          label="Lý do thay đổi vị trí (lưu vào lịch sử kiểm toán)"
          value={reason}
          onChangeText={setReason}
          placeholder="VD: Chuyển trụ sở sang Đà Nẵng"
        />
        <Checkbox
          checked={isActive}
          onChange={setIsActive}
          label="Chi nhánh đang hoạt động (hiển thị với Bệnh nhân và Bác sĩ)"
        />

        <Button
          title={selectedId === 'new' ? 'Lưu chi nhánh mới' : 'Lưu & Đồng bộ vị trí toàn hệ thống'}
          icon="save-outline"
          loading={saveMut.busy}
          onPress={validateBeforeConfirm}
        />
      </Card>

      {/* Immutable Audit History */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Lịch sử thay đổi vị trí ({history?.length ?? 0})</ThemedText>
        {(history ?? []).length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            Chưa có thay đổi vị trí nào được ghi nhận cho chi nhánh này.
          </ThemedText>
        ) : (
          <View style={styles.branchList}>
            {(history ?? []).map((h) => (
              <View
                key={h.id}
                style={[styles.historyRow, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
                <View style={styles.rowBetween}>
                  <ThemedText type="smallBold">
                    v{h.old_version} → v{h.new_version} · {h.changed_by_name}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    {fmtDateTime(h.changed_at)}
                  </ThemedText>
                </View>
                {h.old_address ? (
                  <ThemedText type="caption" themeColor="textSecondary">
                    Cũ: {h.old_address} ({h.old_latitude?.toFixed(5) ?? '--'}, {h.old_longitude?.toFixed(5) ?? '--'})
                  </ThemedText>
                ) : null}
                <ThemedText type="caption" themeColor="primary">
                  Mới: {h.new_address} ({h.new_latitude.toFixed(5)}, {h.new_longitude.toFixed(5)})
                </ThemedText>
                {h.reason ? (
                  <ThemedText type="caption" themeColor="textTertiary">
                    Lý do: {h.reason}
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title="Xác nhận cập nhật vị trí phòng khám?"
        message={
          selectedBranch
            ? `Chi nhánh "${name.trim()}" sẽ đổi từ:\n• Cũ: ${selectedBranch.address} (${selectedBranch.latitude?.toFixed(5) ?? '--'}, ${selectedBranch.longitude?.toFixed(5) ?? '--'})\n• Mới: ${address.trim()} (${parsedCoords?.latitude.toFixed(5) ?? '--'}, ${parsedCoords?.longitude.toFixed(5) ?? '--'})\n\nBác sĩ và Bệnh nhân sẽ nhận vị trí mới ngay lập tức.`
            : `Tạo chi nhánh mới "${name.trim()}" tại:\n${address.trim()} (${parsedCoords?.latitude.toFixed(5) ?? '--'}, ${parsedCoords?.longitude.toFixed(5) ?? '--'}).`
        }
        confirmLabel="Xác nhận & Lưu"
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSave}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, flexWrap: 'wrap' },
  twoCol: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start' },
  searchRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-end' },
  branchList: { gap: Spacing.two },
  branchItem: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 2,
    minHeight: 56,
  },
  resultsBox: {
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: Spacing.two,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 1,
    minHeight: 48,
  },
  coordSummary: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 2,
  },
  historyRow: {
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 1,
    gap: 3,
  },
});
