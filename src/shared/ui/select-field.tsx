import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { searchText } from '@/core/utils/format';
import { useEscapeKey } from '@/shared/platform/escape-key';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * Cross-platform dropdown / combobox replacement for web `<select>` (docs/MIGRATION_RULES.md §4).
 *
 * By default (`presentation="dropdown"`), expands cleanly inline beneath the trigger field so it
 * NEVER darkens the entire page, NEVER obscures other form inputs, and NEVER stacks a second modal
 * when used inside a dialog. Supports search, dedicated loading/error/retry states, and ESC to close.
 */
export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = 'Chọn…',
  error,
  required,
  disabled,
  searchable,
  loading,
  loadError,
  onRetry,
  emptyMessage = 'Không có lựa chọn phù hợp.',
  presentation = 'dropdown',
}: {
  label?: string;
  value: T | '';
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** Adds a search box at the top of the list (auto-enabled when options > 6). */
  searchable?: boolean;
  /** Dedicated loading state for the dropdown options. */
  loading?: boolean;
  /** Clear error message when options failed to load. */
  loadError?: string | null;
  /** Optional retry handler shown alongside `loadError`. */
  onRetry?: () => void;
  /** Custom empty-state text inside the dropdown. */
  emptyMessage?: string;
  /** `dropdown` (default inline combobox) or `sheet` (explicit bottom sheet modal). */
  presentation?: 'dropdown' | 'sheet';
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);
  const showSearch = searchable ?? options.length > 6;
  const isOpen = open && !disabled;

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  useEscapeKey(isOpen, close);

  const q = searchText(query);
  const visible = useMemo(
    () => (q ? options.filter((o) => searchText(`${o.label} ${o.description ?? ''}`).includes(q)) : options),
    [options, q],
  );

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (prev) setQuery('');
      return !prev;
    });
  };

  const handlePick = (v: T) => {
    close();
    onChange(v);
  };

  return (
    <View style={styles.field}>
      {label ? (
        <ThemedText type="label" themeColor="textSecondary">
          {label}
          {required ? (
            <ThemedText type="label" themeColor="danger">
              {' '}
              *
            </ThemedText>
          ) : null}
        </ThemedText>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${selected?.label ?? placeholder}` : selected?.label ?? placeholder}
        accessibilityState={{ disabled: !!disabled, expanded: isOpen }}
        disabled={disabled}
        onPress={handleToggle}
        style={({ pressed, hovered }) => [
          styles.box,
          Platform.OS === 'web' && !disabled && styles.pointer,
          {
            borderColor: error
              ? theme.danger
              : isOpen || (Platform.OS === 'web' && hovered && !disabled)
                ? theme.primary
                : theme.border,
            backgroundColor: disabled ? theme.backgroundElement : theme.surface,
          },
          pressed && styles.pressed,
        ]}>
        <View style={styles.valueWrap}>
          <ThemedText numberOfLines={1} themeColor={selected ? 'text' : 'textTertiary'} style={styles.valueText}>
            {loading && !selected ? 'Đang tải danh sách…' : selected?.label ?? placeholder}
          </ThemedText>
          {selected?.description ? (
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              {selected.description}
            </ThemedText>
          ) : null}
        </View>
        {loading ? (
          <ActivityIndicator size="small" color={theme.primary} />
        ) : (
          <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={isOpen ? 'primary' : 'textTertiary'} />
        )}
      </Pressable>

      {error ? (
        <ThemedText type="small" themeColor="danger">
          {error}
        </ThemedText>
      ) : null}

      {/* Inline Dropdown Panel (no full-screen dark backdrop blocking the form!) */}
      {isOpen && presentation === 'dropdown' ? (
        <View
          style={[
            styles.dropdownPanel,
            {
              backgroundColor: theme.surface,
              borderColor: theme.primary,
              shadowColor: '#000000',
            },
          ]}>
          <View style={[styles.dropdownHeader, { borderBottomColor: theme.borderSubtle }]}>
            <ThemedText type="caption" themeColor="textSecondary" style={styles.value}>
              {loading
                ? 'Đang tải…'
                : `${visible.length} lựa chọn${Platform.OS === 'web' ? ' · ESC để đóng' : ''}`}
            </ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng danh sách"
              onPress={close}
              hitSlop={10}
              style={[styles.closeBtn, { backgroundColor: theme.backgroundElement }]}>
              <Icon name="close" size={16} color="textSecondary" />
            </Pressable>
          </View>

          {showSearch ? (
            <View style={styles.searchWrap}>
              <TextField
                icon="search-outline"
                placeholder="Tìm nhanh…"
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
              />
            </View>
          ) : null}

          {loading ? (
            <View style={styles.statusBox}>
              <ActivityIndicator size="small" color={theme.primary} />
              <ThemedText type="small" themeColor="textSecondary">
                Đang tải dữ liệu…
              </ThemedText>
            </View>
          ) : loadError ? (
            <View style={styles.statusBox}>
              <ThemedText type="small" themeColor="danger" style={styles.centerText}>
                {loadError}
              </ThemedText>
              {onRetry ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onRetry}
                  style={[styles.retryBtn, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
                  <ThemedText type="smallBold" themeColor="primary">
                    Thử tải lại
                  </ThemedText>
                </Pressable>
              ) : null}
            </View>
          ) : visible.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
              {emptyMessage}
            </ThemedText>
          ) : (
            <ScrollView
              style={styles.dropdownList}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator>
              {visible.map((item) => {
                const active = item.value === value;
                return (
                  <Pressable
                    key={item.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: !!item.disabled }}
                    disabled={item.disabled}
                    onPress={() => handlePick(item.value)}
                    style={({ pressed, hovered }) => [
                      styles.option,
                      Platform.OS === 'web' && !item.disabled && styles.pointer,
                      {
                        backgroundColor: active
                          ? theme.primarySoft
                          : pressed || (Platform.OS === 'web' && hovered && !item.disabled)
                            ? theme.backgroundElement
                            : 'transparent',
                      },
                      item.disabled && styles.disabled,
                    ]}>
                    <View style={styles.value}>
                      <ThemedText type={active ? 'smallBold' : 'default'} themeColor={active ? 'primary' : 'text'}>
                        {item.label}
                      </ThemedText>
                      {item.description ? (
                        <ThemedText type="caption" themeColor="textSecondary">
                          {item.description}
                        </ThemedText>
                      ) : null}
                    </View>
                    {active ? <Icon name="checkmark" size={18} color="primary" /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Explicit Modal Bottom Sheet mode when specifically requested */}
      {isOpen && presentation === 'sheet' ? (
        <OptionSheet
          title={label ?? placeholder}
          options={options}
          value={value}
          searchable={showSearch}
          loading={loading}
          loadError={loadError}
          onRetry={onRetry}
          emptyMessage={emptyMessage}
          onClose={close}
          onSelect={handlePick}
        />
      ) : null}
    </View>
  );
}

/** Standalone modal list sheet (e.g. a "choose role" or photo action sheet). */
export function OptionSheet<T extends string>({
  title,
  options,
  value,
  searchable,
  loading,
  loadError,
  onRetry,
  emptyMessage = 'Không có lựa chọn phù hợp.',
  onSelect,
  onClose,
}: {
  title: string;
  options: SelectOption<T>[];
  value?: T | '';
  searchable?: boolean;
  loading?: boolean;
  loadError?: string | null;
  onRetry?: () => void;
  emptyMessage?: string;
  onSelect: (value: T) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const q = searchText(query);
  const visible = q ? options.filter((o) => searchText(`${o.label} ${o.description ?? ''}`).includes(q)) : options;

  useEscapeKey(true, onClose);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Đóng danh sách" />
        <View
          accessibilityViewIsModal
          style={[styles.sheet, { backgroundColor: theme.surface, paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.sheetHeader}>
            <ThemedText type="heading" style={styles.value}>
              {title}
            </ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng"
              onPress={onClose}
              hitSlop={12}
              style={[styles.closeBtn, { backgroundColor: theme.backgroundElement }]}>
              <Icon name="close" size={20} color="text" />
            </Pressable>
          </View>
          {searchable ? (
            <TextField
              icon="search-outline"
              placeholder="Tìm kiếm…"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
          ) : null}
          {loading ? (
            <View style={styles.statusBox}>
              <ActivityIndicator size="small" color={theme.primary} />
              <ThemedText type="small" themeColor="textSecondary">
                Đang tải dữ liệu…
              </ThemedText>
            </View>
          ) : loadError ? (
            <View style={styles.statusBox}>
              <ThemedText type="small" themeColor="danger" style={styles.centerText}>
                {loadError}
              </ThemedText>
              {onRetry ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onRetry}
                  style={[styles.retryBtn, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
                  <ThemedText type="smallBold" themeColor="primary">
                    Thử tải lại
                  </ThemedText>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <FlatList
              data={visible}
              keyExtractor={(o) => o.value}
              keyboardShouldPersistTaps="handled"
              style={styles.list}
              ListEmptyComponent={
                <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
                  {emptyMessage}
                </ThemedText>
              }
              renderItem={({ item }) => {
                const active = item.value === value;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: !!item.disabled }}
                    disabled={item.disabled}
                    onPress={() => onSelect(item.value)}
                    style={({ pressed }) => [
                      styles.option,
                      {
                        backgroundColor: active
                          ? theme.primarySoft
                          : pressed
                            ? theme.backgroundElement
                            : 'transparent',
                      },
                      item.disabled && styles.disabled,
                    ]}>
                    <View style={styles.value}>
                      <ThemedText type={active ? 'smallBold' : 'default'} themeColor={active ? 'primary' : 'text'}>
                        {item.label}
                      </ThemedText>
                      {item.description ? (
                        <ThemedText type="small" themeColor="textSecondary">
                          {item.description}
                        </ThemedText>
                      ) : null}
                    </View>
                    {active ? <Icon name="checkmark" size={18} color="primary" /> : null}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: { gap: Spacing.one + 2 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    minHeight: 46,
  },
  pressed: { opacity: 0.85 },
  valueWrap: { flex: 1, gap: 2 },
  valueText: { flexShrink: 1 },
  value: { flex: 1 },
  dropdownPanel: {
    borderWidth: 1.5,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    marginTop: 2,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 4,
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
    gap: Spacing.sm,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    paddingHorizontal: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  dropdownList: {
    maxHeight: 280,
    padding: Spacing.xs + 2,
  },
  statusBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.md,
  },
  centerText: { textAlign: 'center' },
  retryBtn: {
    borderWidth: 1,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
  },
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '80%',
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  list: { flexGrow: 0 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.three - 4,
    paddingVertical: Spacing.sm + 2,
    minHeight: 44,
  },
  disabled: { opacity: 0.45 },
  empty: { textAlign: 'center', paddingVertical: Spacing.four, paddingHorizontal: Spacing.md },
  pointer: { cursor: 'pointer' },
});
