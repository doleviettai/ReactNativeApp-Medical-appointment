import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';

import { env } from '@/core/config/env';
import { resolveBranchStatus } from '@/core/data/branch-repository';
import { isValidCoordinates, type Coordinates, type GeocodedPlace } from '@/core/domain/geo-rules';
import { isEmail } from '@/core/domain/profile-rules';
import type {
  Branch,
  BranchDependencies,
  BranchSuspendAppointmentAction,
  EntityLifecycleStatus,
} from '@/core/domain/types';
import { searchText } from '@/core/utils/format';
import {
  useAddressSearch,
  useBranchLocationHistory,
  useBranches,
  useCheckBranchDependencies,
  useDeleteBranch,
  useRestoreBranchLocation,
  useReverseGeocode,
  useSaveBranch,
  useSetBranchStatus,
} from '@/features/branches/hooks/use-branches';
import { AdminGpsSettingsCard } from '@/features/branches/ui/admin-gps-settings-card';
import { BranchBuildingsSection } from '@/features/indoor/ui/branch-buildings-section';
import { ENTITY_STATUS_LABEL } from '@/features/indoor/ui/indoor-labels';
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
import { EmptyState, ErrorState, Notice } from '@/shared/ui/feedback';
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

  const { data: branches, loading, error: branchesError, reload: reloadBranches } = useBranches({ includeInactive: true });
  const saveMut = useSaveBranch();
  const setStatusMut = useSetBranchStatus();
  const checkDepsMut = useCheckBranchDependencies();
  const deleteMut = useDeleteBranch();
  const restoreMut = useRestoreBranchLocation();
  const searchMut = useAddressSearch();
  const reverseMut = useReverseGeocode();

  // Filter, search & pagination for the redesigned branch management list
  const [statusFilter, setStatusFilter] = useState<'all' | EntityLifecycleStatus>('all');
  const [listSearch, setListSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 6;

  // Suspend & Delete modals with dependency checks
  const [suspendTarget, setSuspendTarget] = useState<Branch | null>(null);
  const [suspendDeps, setSuspendDeps] = useState<BranchDependencies | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendAction, setSuspendAction] = useState<BranchSuspendAppointmentAction>('keep');
  const [transferTargetBranchId, setTransferTargetBranchId] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<Branch | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<BranchDependencies | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [touched, setTouched] = useState(false);
  const [draft, setDraft] = useState<{
    sourceKey: string;
    code: string;
    name: string;
    address: string;
    country: string;
    city: string;
    district: string;
    description: string;
    latText: string;
    lngText: string;
    phone: string;
    emergencyPhone: string;
    operatingHours: string;
    contactEmail: string;
    status: EntityLifecycleStatus;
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

  const { data: history, error: historyError, reload: reloadHistory } = useBranchLocationHistory(user?.id, selectedBranch?.id);

  const activeSourceKey =
    selectedId === 'new'
      ? 'new'
      : selectedBranch
        ? `${selectedBranch.id}:v${selectedBranch.location_version}:${resolveBranchStatus(selectedBranch)}:${selectedBranch.updated_at}`
        : 'empty';

  const form = useMemo(() => {
    if (draft && draft.sourceKey === activeSourceKey) return draft;
    if (selectedId === 'new') {
      return {
        sourceKey: 'new',
        code: '',
        name: '',
        address: '',
        country: 'Việt Nam',
        city: '',
        district: '',
        description: '',
        latText: '',
        lngText: '',
        phone: '',
        emergencyPhone: env.clinicPhone,
        operatingHours: '',
        contactEmail: '',
        status: 'active' as EntityLifecycleStatus,
        isActive: true,
        reason: '',
      };
    }
    if (selectedBranch) {
      const st = resolveBranchStatus(selectedBranch);
      return {
        sourceKey: activeSourceKey,
        code: selectedBranch.code ?? '',
        name: selectedBranch.name,
        address: selectedBranch.address,
        country: selectedBranch.country ?? 'Việt Nam',
        city: selectedBranch.city,
        district: selectedBranch.district,
        description: selectedBranch.description ?? '',
        latText: selectedBranch.latitude !== null ? String(selectedBranch.latitude) : '',
        lngText: selectedBranch.longitude !== null ? String(selectedBranch.longitude) : '',
        phone: selectedBranch.phone,
        emergencyPhone: selectedBranch.emergency_phone,
        operatingHours: selectedBranch.operating_hours,
        contactEmail: selectedBranch.contact_email,
        status: st,
        isActive: st === 'active',
        reason: '',
      };
    }
    return {
      sourceKey: 'empty',
      code: '',
      name: '',
      address: '',
      country: 'Việt Nam',
      city: '',
      district: '',
      description: '',
      latText: '',
      lngText: '',
      phone: '',
      emergencyPhone: '',
      operatingHours: '',
      contactEmail: '',
      status: 'active' as EntityLifecycleStatus,
      isActive: true,
      reason: '',
    };
  }, [draft, activeSourceKey, selectedId, selectedBranch]);

  const patchForm = (patch: Partial<Omit<typeof form, 'sourceKey'>>) => {
    setDraft({ ...form, ...patch, sourceKey: activeSourceKey });
  };

  const code = form.code;
  const name = form.name;
  const address = form.address;
  const country = form.country;
  const city = form.city;
  const district = form.district;
  const description = form.description;
  const latText = form.latText;
  const lngText = form.lngText;
  const phone = form.phone;
  const emergencyPhone = form.emergencyPhone;
  const operatingHours = form.operatingHours;
  const contactEmail = form.contactEmail;
  const branchStatus = form.status;
  const isActive = form.status === 'active';
  const reason = form.reason;

  const setCode = (v: string) => patchForm({ code: v });
  const setName = (v: string) => patchForm({ name: v });
  const setAddress = (v: string) => patchForm({ address: v });
  const setCountry = (v: string) => patchForm({ country: v });
  const setCity = (v: string) => patchForm({ city: v });
  const setDistrict = (v: string) => patchForm({ district: v });
  const setDescription = (v: string) => patchForm({ description: v });
  const setLatText = (v: string) => patchForm({ latText: v });
  const setLngText = (v: string) => patchForm({ lngText: v });
  const setPhone = (v: string) => patchForm({ phone: v });
  const setEmergencyPhone = (v: string) => patchForm({ emergencyPhone: v });
  const setOperatingHours = (v: string) => patchForm({ operatingHours: v });
  const setContactEmail = (v: string) => patchForm({ contactEmail: v });
  const setBranchStatus = (st: EntityLifecycleStatus) => patchForm({ status: st, isActive: st === 'active' });
  const setIsActive = (v: boolean) => patchForm({ status: v ? 'active' : 'inactive', isActive: v });
  const setReason = (v: string) => patchForm({ reason: v });

  const filteredBranches = useMemo(() => {
    const q = searchText(listSearch);
    return (branches ?? []).filter((b) => {
      const st = resolveBranchStatus(b);
      if (st === 'deleted') return false;
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (q && !searchText(`${b.name} ${b.code ?? ''} ${b.address} ${b.district} ${b.city}`).includes(q)) {
        return false;
      }
      return true;
    });
  }, [branches, statusFilter, listSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredBranches.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedBranches = useMemo(
    () => filteredBranches.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredBranches, safePage],
  );

  const openSuspendModal = async (b: Branch) => {
    if (!user) return;
    setSuspendTarget(b);
    setSuspendDeps(null);
    setSuspendReason('');
    setSuspendAction('keep');
    const otherActive = (branches ?? []).find((x) => x.id !== b.id && resolveBranchStatus(x) === 'active');
    setTransferTargetBranchId(otherActive?.id ?? '');
    const res = await checkDepsMut.run(user.id, b.id);
    if (res.ok) setSuspendDeps(res.value);
    else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      setSuspendTarget(null);
    }
  };

  const handleConfirmSuspend = async () => {
    if (!user || !suspendTarget) return;
    const key = `suspend:${suspendTarget.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await setStatusMut.run(user.id, suspendTarget.id, 'inactive', {
        reason: suspendReason.trim() || 'Tạm ngưng chi nhánh',
        appointmentAction: suspendAction,
        targetBranchId: suspendAction === 'transfer' ? transferTargetBranchId : null,
      });
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      toast({
        tone: 'success',
        title: `Đã tạm ngưng chi nhánh "${suspendTarget.name}"`,
        description:
          res.value.affectedAppointments > 0
            ? `Đã xử lý ${res.value.affectedAppointments} lịch hẹn tương lai theo phương án đã chọn.`
            : 'Không có lịch hẹn tương lai bị ảnh hưởng.',
      });
      setSuspendTarget(null);
      setDraft(null);
      reloadBranches();
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleQuickStatusChange = async (b: Branch, nextStatus: EntityLifecycleStatus, reasonText: string) => {
    if (!user) return;
    const key = `status:${b.id}:${nextStatus}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await setStatusMut.run(user.id, b.id, nextStatus, { reason: reasonText, appointmentAction: 'keep' });
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      setDraft(null);
      reloadBranches();
      toast({ tone: 'success', title: `Đã chuyển "${b.name}" sang ${ENTITY_STATUS_LABEL[nextStatus].label}` });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const openDeleteModal = async (b: Branch) => {
    if (!user) return;
    setDeleteTarget(b);
    setDeleteDeps(null);
    setDeleteReason('');
    const res = await checkDepsMut.run(user.id, b.id);
    if (res.ok) setDeleteDeps(res.value);
    else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      setDeleteTarget(null);
    }
  };

  const handleConfirmDelete = async (mode: 'hard' | 'soft') => {
    if (!user || !deleteTarget) return;
    const key = `delete:${deleteTarget.id}:${mode}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await deleteMut.run(user.id, deleteTarget.id, mode, deleteReason);
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      toast({
        tone: 'success',
        title: mode === 'hard' ? 'Đã xóa vĩnh viễn chi nhánh trống' : 'Đã xóa mềm chi nhánh',
        description: 'Lịch sử khám và dữ liệu liên quan vẫn được bảo toàn.',
      });
      if (selectedBranch?.id === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      setDraft(null);
      reloadBranches();
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const loadBranchIntoForm = (branch: Branch) => {
    setSelectedId(branch.id);
    setDraft(null);
    setTouched(false);
    setSearchResults([]);
    setSearchError(null);
    setFocusSeq((s) => s + 1);
  };

  const startCreateNew = () => {
    setSelectedId('new');
    setDraft(null);
    setTouched(false);
    setSearchResults([]);
    setSearchError(null);
    setFocusSeq((s) => s + 1);
  };

  const focusKey = `${activeSourceKey}#${focusSeq}`;

  const parseCoordNumber = (raw: string): number | null => {
    const cleaned = raw.trim().replace(',', '.');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : Number.NaN;
  };

  const coordValidation = useMemo(() => {
    const lat = parseCoordNumber(latText);
    const lng = parseCoordNumber(lngText);
    let latError: string | undefined;
    let lngError: string | undefined;

    if (lat === null) latError = 'Vui lòng nhập vĩ độ (Latitude).';
    else if (Number.isNaN(lat)) latError = 'Vĩ độ phải là số hợp lệ (VD: 16.054407).';
    else if (lat < -90 || lat > 90) latError = 'Vĩ độ phải nằm trong khoảng -90 đến 90.';

    if (lng === null) lngError = 'Vui lòng nhập kinh độ (Longitude).';
    else if (Number.isNaN(lng)) lngError = 'Kinh độ phải là số hợp lệ (VD: 108.202167).';
    else if (lng < -180 || lng > 180) lngError = 'Kinh độ phải nằm trong khoảng -180 đến 180.';

    if (!latError && !lngError && lat !== null && lng !== null && !isValidCoordinates(lat, lng)) {
      latError = 'Tọa độ (0, 0) không hợp lệ.';
      lngError = 'Tọa độ (0, 0) không hợp lệ.';
    }

    const coords: Coordinates | null =
      !latError && !lngError && lat !== null && lng !== null ? { latitude: lat, longitude: lng } : null;
    return { coords, latError, lngError };
  }, [latText, lngText]);

  const parsedCoords: Coordinates | null = coordValidation.coords;

  const duplicateCodeError = useMemo(() => {
    const normalized = code.trim().toUpperCase();
    if (!normalized || !branches) return undefined;
    const currentId = selectedId === 'new' ? undefined : selectedBranch?.id;
    const exists = branches.some((b) => b.id !== currentId && (b.code ?? '').trim().toUpperCase() === normalized);
    return exists ? `Mã cơ sở "${normalized}" đã tồn tại ở chi nhánh khác.` : undefined;
  }, [code, branches, selectedId, selectedBranch?.id]);

  const emailError = contactEmail.trim() && !isEmail(contactEmail.trim()) ? 'Email chi nhánh không đúng định dạng.' : undefined;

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
    setTouched(true);
    if (!user || user.role !== 'admin') {
      toast({ tone: 'error', ...ERROR_MESSAGE.FORBIDDEN });
      return;
    }
    if (!name.trim() || !address.trim()) {
      toast({ tone: 'error', title: 'Thiếu thông tin bắt buộc', description: 'Vui lòng nhập tên chi nhánh và địa chỉ phòng khám.' });
      return;
    }
    if (duplicateCodeError) {
      toast({ tone: 'error', title: 'Trùng mã cơ sở', description: duplicateCodeError });
      return;
    }
    if (emailError) {
      toast({ tone: 'error', title: 'Email không hợp lệ', description: emailError });
      return;
    }
    if (!parsedCoords) {
      toast({
        tone: 'error',
        title: 'Tọa độ không hợp lệ',
        description: coordValidation.latError || coordValidation.lngError || 'Vui lòng chọn vị trí trên bản đồ hoặc nhập vĩ độ (-90..90), kinh độ (-180..180) hợp lệ.',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSave = async () => {
    if (!user || !parsedCoords || saveMut.busy) return;
    setConfirmOpen(false);
    const res = await saveMut.run(user.id, {
      id: selectedId === 'new' ? undefined : (selectedBranch?.id ?? undefined),
      code,
      name,
      address,
      country,
      city,
      district,
      description,
      latitude: parsedCoords.latitude,
      longitude: parsedCoords.longitude,
      phone,
      emergency_phone: emergencyPhone,
      operating_hours: operatingHours,
      contact_email: contactEmail,
      status: branchStatus,
      is_active: branchStatus === 'active',
      expected_location_version: selectedId === 'new' ? undefined : selectedBranch?.location_version,
      reason,
    });

    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        toast({
          tone: 'error',
          title: 'Xung đột phiên bản chi nhánh',
          description: 'Quản trị viên khác vừa cập nhật chi nhánh này. Hãy tải lại trước khi lưu để không ghi đè dữ liệu mới.',
        });
        reloadBranches();
        return;
      }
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

      {/* Branch Management Table / Card List with Filters, Search & Pagination */}
      <Card style={styles.gap}>
        <View style={styles.rowBetween}>
          <ThemedText type="heading">Quản lý chi nhánh ({filteredBranches.length} / {branches?.length ?? 0})</ThemedText>
        </View>

        <TextField
          icon="search-outline"
          label="Tìm chi nhánh theo tên, mã, địa chỉ, quận/thành phố"
          value={listSearch}
          onChangeText={(v) => {
            setListSearch(v);
            setPage(1);
          }}
          placeholder="VD: Quận 1, DN-01, Nguyễn Trãi…"
        />

        <View style={styles.wrap}>
          {(
            [
              ['all', 'Tất cả'],
              ['active', 'Đang hoạt động'],
              ['inactive', 'Tạm ngưng'],
              ['draft', 'Bản nháp'],
              ['archived', 'Đã lưu trữ'],
            ] as ['all' | EntityLifecycleStatus, string][]
          ).map(([id, label]) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              onPress={() => {
                setStatusFilter(id);
                setPage(1);
              }}
              style={[
                styles.filterChip,
                {
                  backgroundColor: statusFilter === id ? theme.primary : theme.backgroundElement,
                  borderColor: statusFilter === id ? theme.primary : theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: statusFilter === id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                {label}
              </ThemedText>
            </Pressable>
          ))}
        </View>

        {branchesError ? (
          <ErrorState
            description="Không tải được danh sách chi nhánh từ Supabase. Kiểm tra kết nối mạng, cấu hình biến môi trường hoặc quyền RLS rồi thử lại."
            onRetry={reloadBranches}
          />
        ) : loading && !branches ? (
          <ActivityIndicator color={theme.primary} />
        ) : pagedBranches.length === 0 ? (
          <EmptyState icon="business-outline" title="Không có chi nhánh phù hợp" description="Thử đổi bộ lọc hoặc nhấn Thêm chi nhánh." />
        ) : (
          <View style={styles.branchList}>
            {pagedBranches.map((b) => {
              const active = selectedId !== 'new' && selectedBranch?.id === b.id;
              const st = resolveBranchStatus(b);
              const badge = ENTITY_STATUS_LABEL[st];
              return (
                <View
                  key={b.id}
                  style={[
                    styles.branchItem,
                    {
                      borderColor: active ? theme.primary : theme.border,
                      backgroundColor: active ? theme.primarySoft : theme.surface,
                    },
                  ]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        {b.name} {b.code ? `(${b.code})` : ''}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {b.address}
                      </ThemedText>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <ThemedText type="caption" style={{ color: badge.color, fontWeight: '700' }}>
                        {badge.label} · v{b.location_version}
                      </ThemedText>
                    </View>
                  </View>
                  <ThemedText type="caption" themeColor="textTertiary">
                    GPS:{' '}
                    {b.latitude !== null && b.longitude !== null
                      ? `${b.latitude.toFixed(6)}, ${b.longitude.toFixed(6)}`
                      : 'Chưa thiết lập'}{' '}
                    · Cập nhật: {fmtDateTime(b.updated_at)}
                  </ThemedText>
                  <View style={styles.wrap}>
                    <Button title="Xem / Sửa" size="sm" variant={active ? 'primary' : 'secondary'} onPress={() => loadBranchIntoForm(b)} />
                    <Button
                      title="Bản đồ nội viện"
                      size="sm"
                      variant="secondary"
                      icon="map-outline"
                      onPress={() => router.push({ pathname: '/admin/indoor-maps', params: { branchId: b.id } })}
                    />
                    {st === 'active' ? (
                      <Button title="Tạm ngưng" size="sm" variant="secondary" onPress={() => void openSuspendModal(b)} />
                    ) : (
                      <Button
                        title={st === 'archived' ? 'Khôi phục' : 'Kích hoạt'}
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `status:${b.id}:active`}
                        onPress={() => void handleQuickStatusChange(b, 'active', 'Kích hoạt lại chi nhánh')}
                      />
                    )}
                    {st !== 'archived' ? (
                      <Button
                        title="Lưu trữ"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `status:${b.id}:archived`}
                        onPress={() => void handleQuickStatusChange(b, 'archived', 'Lưu trữ chi nhánh')}
                      />
                    ) : null}
                    <Button title="Xóa" size="sm" variant="danger" onPress={() => void openDeleteModal(b)} />
                  </View>
                </View>
              );
            })}
            {totalPages > 1 ? (
              <View style={styles.rowBetween}>
                <Button title="Trang trước" size="sm" variant="secondary" disabled={safePage <= 1} onPress={() => setPage(safePage - 1)} />
                <ThemedText type="caption" themeColor="textSecondary">
                  Trang {safePage} / {totalPages}
                </ThemedText>
                <Button title="Trang sau" size="sm" variant="secondary" disabled={safePage >= totalPages} onPress={() => setPage(safePage + 1)} />
              </View>
            ) : null}
          </View>
        )}
      </Card>

      {/* Nested Building Management inside Selected Branch Detail (Section III.4) */}
      {selectedBranch && selectedId !== 'new' ? (
        <BranchBuildingsSection
          adminId={user.id}
          branchId={selectedBranch.id}
          branchName={selectedBranch.name}
        />
      ) : null}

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
        <View style={styles.twoCol}>
          <View style={styles.flex}>
            <TextField
              label="Tên phòng khám / chi nhánh *"
              value={name}
              onChangeText={setName}
              placeholder="VD: ClinicCare Đà Nẵng"
              error={touched && !name.trim() ? 'Nhập tên phòng khám / chi nhánh.' : undefined}
            />
          </View>
          <View style={{ width: 130 }}>
            <TextField
              label="Mã cơ sở"
              value={code}
              onChangeText={setCode}
              placeholder="VD: DN-01"
              autoCapitalize="characters"
              error={touched ? duplicateCodeError : undefined}
            />
          </View>
        </View>
        <TextField
          label="Địa chỉ chi tiết *"
          value={address}
          onChangeText={setAddress}
          placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố"
          multiline
          error={touched && !address.trim() ? 'Nhập địa chỉ chi tiết của phòng khám.' : undefined}
        />
        <TextField label="Quốc gia" value={country} onChangeText={setCountry} placeholder="Việt Nam" />
        <TextField label="Mô tả cơ sở" value={description} onChangeText={setDescription} placeholder="Mô tả chuyên khoa trọng điểm, tiện ích…" multiline />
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
              error={touched ? coordValidation.latError : undefined}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label="Kinh độ (Longitude) *"
              value={lngText}
              onChangeText={setLngText}
              placeholder="108.202167"
              keyboardType="numeric"
              error={touched ? coordValidation.lngError : undefined}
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
          error={touched ? emailError : undefined}
        />
        <TextField
          label="Lý do thay đổi vị trí (lưu vào lịch sử kiểm toán)"
          value={reason}
          onChangeText={setReason}
          placeholder="VD: Chuyển trụ sở sang Đà Nẵng"
        />
        <ThemedText type="smallBold">Trạng thái vòng đời chi nhánh</ThemedText>
        <View style={styles.wrap}>
          {(['draft', 'active', 'inactive', 'archived'] as EntityLifecycleStatus[]).map((st) => (
            <Pressable
              key={st}
              accessibilityRole="button"
              onPress={() => setBranchStatus(st)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: branchStatus === st ? theme.primary : theme.backgroundElement,
                  borderColor: branchStatus === st ? theme.primary : theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: branchStatus === st ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                {ENTITY_STATUS_LABEL[st].label}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        <ThemedText type="caption" themeColor="textSecondary">
          Chỉ chi nhánh ở trạng thái “Đang hoạt động” mới hiển thị công khai để đặt lịch, quét QR và điều hướng nội viện.
        </ThemedText>

        <View style={styles.wrap}>
          <Button
            title={selectedId === 'new' ? 'Lưu chi nhánh mới' : 'Lưu & Đồng bộ vị trí toàn hệ thống'}
            icon="save-outline"
            loading={saveMut.busy}
            onPress={validateBeforeConfirm}
          />
          {draft ? (
            <Button
              title="Hủy thay đổi"
              variant="secondary"
              onPress={() => {
                setDraft(null);
                setFocusSeq((s) => s + 1);
                toast({ tone: 'info', title: 'Đã hủy các thay đổi chưa lưu' });
              }}
            />
          ) : null}
        </View>
      </Card>

      {/* Admin GPS Business Settings */}
      <AdminGpsSettingsCard adminId={user.id} />

      {/* Immutable Audit History */}
      <Card style={styles.gap}>
        <ThemedText type="heading">Lịch sử thay đổi vị trí ({history?.length ?? 0})</ThemedText>
        {historyError ? (
          <ErrorState
            description="Không tải được lịch sử thay đổi vị trí từ Supabase. Thử tải lại sau khi kiểm tra kết nối."
            onRetry={reloadHistory}
          />
        ) : (history ?? []).length === 0 ? (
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
                <View style={styles.wrap}>
                  <Button
                    title={`Khôi phục về v${h.new_version}`}
                    icon="refresh-outline"
                    size="sm"
                    variant="secondary"
                    loading={busyKey === `restore:${h.id}`}
                    onPress={async () => {
                      const key = `restore:${h.id}`;
                      if (busyKey === key) return;
                      setBusyKey(key);
                      try {
                        const res = await restoreMut.run(user.id, h.id, `Khôi phục vị trí từ phiên bản v${h.new_version}`);
                        if (!res.ok) {
                          toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
                          return;
                        }
                        loadBranchIntoForm(res.value);
                        toast({
                          tone: 'success',
                          title: `Đã khôi phục vị trí v${h.new_version}`,
                          description: `Phiên bản mới v${res.value.location_version} đã đồng bộ toàn hệ thống.`,
                        });
                      } finally {
                        setBusyKey((cur) => (cur === key ? null : cur));
                      }
                    }}
                  />
                </View>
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

      {/* Safe Suspend Branch Modal (handles future appointments without auto-cancelling) */}
      <Modal visible={suspendTarget !== null} transparent animationType="fade" onRequestClose={() => setSuspendTarget(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSuspendTarget(null)}>
          <Pressable style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={() => undefined}>
            <ThemedText type="heading">Tạm ngưng chi nhánh: {suspendTarget?.name}</ThemedText>
            <TextField
              label="Lý do tạm ngưng"
              value={suspendReason}
              onChangeText={setSuspendReason}
              placeholder="VD: Bảo trì hệ thống điện / cải tạo cơ sở"
            />
            {suspendDeps ? (
              suspendDeps.futureAppointments > 0 ? (
                <>
                  <Notice tone="warning">
                    Chi nhánh đang có {suspendDeps.futureAppointments} lịch hẹn tương lai. Hệ thống KHÔNG tự động hủy lịch bệnh nhân — vui lòng chọn phương án xử lý:
                  </Notice>
                  <View style={styles.wrap}>
                    {(
                      [
                        ['keep', 'Giữ lịch hiện tại'],
                        ['notify', 'Thông báo bệnh nhân'],
                        ['transfer', 'Chuyển sang chi nhánh khác'],
                        ['cancel', 'Hủy lịch có xác nhận'],
                      ] as [BranchSuspendAppointmentAction, string][]
                    ).map(([id, label]) => (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        onPress={() => setSuspendAction(id)}
                        style={[
                          styles.filterChip,
                          {
                            backgroundColor: suspendAction === id ? theme.primary : theme.backgroundElement,
                            borderColor: suspendAction === id ? theme.primary : theme.border,
                          },
                        ]}>
                        <ThemedText type="caption" style={{ color: suspendAction === id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                          {label}
                        </ThemedText>
                      </Pressable>
                    ))}
                  </View>
                  {suspendAction === 'transfer' ? (
                    <View style={styles.gap}>
                      <ThemedText type="caption" themeColor="textSecondary">Chọn chi nhánh đích đang hoạt động:</ThemedText>
                      <View style={styles.wrap}>
                        {(branches ?? [])
                          .filter((x) => x.id !== suspendTarget?.id && resolveBranchStatus(x) === 'active')
                          .map((x) => (
                            <Pressable
                              key={x.id}
                              accessibilityRole="button"
                              onPress={() => setTransferTargetBranchId(x.id)}
                              style={[
                                styles.filterChip,
                                {
                                  backgroundColor: transferTargetBranchId === x.id ? theme.primary : theme.backgroundElement,
                                  borderColor: theme.border,
                                },
                              ]}>
                              <ThemedText type="caption" style={{ color: transferTargetBranchId === x.id ? '#FFFFFF' : theme.text }}>
                                {x.name}
                              </ThemedText>
                            </Pressable>
                          ))}
                      </View>
                    </View>
                  ) : null}
                </>
              ) : (
                <Notice tone="info">Chi nhánh không có lịch hẹn tương lai. Dữ liệu lịch sử vẫn được giữ nguyên khi tạm ngưng.</Notice>
              )
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">Đang kiểm tra lịch hẹn tương lai…</ThemedText>
            )}
            <View style={styles.wrap}>
              <Button
                title="Xác nhận tạm ngưng"
                size="sm"
                variant="danger"
                loading={suspendTarget ? busyKey === `suspend:${suspendTarget.id}` : false}
                disabled={!suspendDeps || (suspendAction === 'transfer' && !transferTargetBranchId)}
                onPress={() => void handleConfirmSuspend()}
              />
              <Button title="Hủy" size="sm" variant="secondary" onPress={() => setSuspendTarget(null)} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Safe Delete Branch Modal (Dependency Check Guard) */}
      <Modal visible={deleteTarget !== null} transparent animationType="fade" onRequestClose={() => setDeleteTarget(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setDeleteTarget(null)}>
          <Pressable style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={() => undefined}>
            <ThemedText type="heading">Kiểm tra phụ thuộc trước khi xóa</ThemedText>
            <ThemedText type="smallBold">{deleteTarget?.name}</ThemedText>
            {deleteDeps ? (
              <>
                <View style={[styles.depBox, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                  <ThemedText type="caption">• Tòa nhà: {deleteDeps.buildings} · Tầng: {deleteDeps.floors} · Phòng: {deleteDeps.rooms}</ThemedText>
                  <ThemedText type="caption">• Bác sĩ phân công: {deleteDeps.doctors}</ThemedText>
                  <ThemedText type="caption">• Lịch hẹn: {deleteDeps.appointments} (tương lai: {deleteDeps.futureAppointments})</ThemedText>
                  <ThemedText type="caption">• Hồ sơ khám / đơn thuốc: {deleteDeps.prescriptions}</ThemedText>
                  <ThemedText type="caption">• Mã QR đang hoạt động: {deleteDeps.qrs} · Bản đồ xuất bản: {deleteDeps.publishedMaps}</ThemedText>
                </View>
                {!deleteDeps.canHardDelete ? (
                  <Notice tone="warning">
                    Chi nhánh đang có dữ liệu phụ thuộc — KHÔNG cho phép xóa cứng. Đề xuất Tạm ngưng hoặc Lưu trữ để bảo toàn lịch sử.
                  </Notice>
                ) : (
                  <Notice tone="info">Chi nhánh chưa có dữ liệu phụ thuộc, đủ điều kiện xóa vĩnh viễn.</Notice>
                )}
                <TextField label="Lý do xóa" value={deleteReason} onChangeText={setDeleteReason} placeholder="Nhập lý do kiểm toán…" />
                <View style={styles.wrap}>
                  {deleteTarget ? (
                    <>
                      <Button
                        title="Tạm ngưng (an toàn)"
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          const target = deleteTarget;
                          setDeleteTarget(null);
                          void openSuspendModal(target);
                        }}
                      />
                      <Button
                        title="Lưu trữ thay vì xóa"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `status:${deleteTarget.id}:archived`}
                        onPress={async () => {
                          await handleQuickStatusChange(deleteTarget, 'archived', deleteReason.trim() || 'Lưu trữ thay vì xóa');
                          setDeleteTarget(null);
                        }}
                      />
                    </>
                  ) : null}
                  {deleteDeps.canSoftDelete ? (
                    <Button
                      title="Xóa mềm (giữ lịch sử)"
                      size="sm"
                      variant="secondary"
                      loading={deleteTarget ? busyKey === `delete:${deleteTarget.id}:soft` : false}
                      onPress={() => void handleConfirmDelete('soft')}
                    />
                  ) : null}
                  {deleteDeps.canHardDelete ? (
                    <Button
                      title="Xóa vĩnh viễn"
                      size="sm"
                      variant="danger"
                      loading={deleteTarget ? busyKey === `delete:${deleteTarget.id}:hard` : false}
                      onPress={() => void handleConfirmDelete('hard')}
                    />
                  ) : null}
                  <Button title="Đóng" size="sm" variant="secondary" onPress={() => setDeleteTarget(null)} />
                </View>
              </>
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">Đang kiểm tra dữ liệu phụ thuộc…</ThemedText>
            )}
          </Pressable>
        </Pressable>
      </Modal>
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
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  modalCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.md,
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
  },
  depBox: {
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 4,
  },
});
