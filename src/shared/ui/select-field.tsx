import { useState } from 'react';
import { FlatList, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { searchText } from '@/core/utils/format';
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
 * Replacement for the web `<select>` (docs/MIGRATION_RULES.md §4): a pressable field that opens a
 * bottom-sheet list in a `Modal`. Works the same on iOS, Android and web; no picker library needed.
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
}: {
  label?: string;
  value: T | '';
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** Adds a search box at the top of the list (long lists such as doctors / patients). */
  searchable?: boolean;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);

  return (
    <View style={styles.field}>
      {label ? (
        <ThemedText type="label" themeColor="textSecondary">
          {label}
          {required ? <ThemedText type="label" themeColor="danger"> *</ThemedText> : null}
        </ThemedText>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${selected?.label ?? placeholder}` : selected?.label ?? placeholder}
        accessibilityState={{ disabled: !!disabled, expanded: open }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed, hovered }) => [
          styles.box,
          Platform.OS === 'web' && !disabled && styles.pointer,
          {
            borderColor: error
              ? theme.danger
              : Platform.OS === 'web' && hovered && !disabled
                ? theme.primary
                : theme.border,
            backgroundColor: disabled ? theme.backgroundElement : theme.surface,
          },
          pressed && styles.pressed,
        ]}>
        <ThemedText numberOfLines={1} themeColor={selected ? 'text' : 'textTertiary'} style={styles.value}>
          {selected?.label ?? placeholder}
        </ThemedText>
        <Icon name="chevron-down" size={18} color="textTertiary" />
      </Pressable>
      {error ? (
        <ThemedText type="small" themeColor="danger">
          {error}
        </ThemedText>
      ) : null}
      {open ? (
        <OptionSheet
          title={label ?? placeholder}
          options={options}
          value={value}
          searchable={searchable}
          onClose={() => setOpen(false)}
          onSelect={(v) => {
            setOpen(false);
            onChange(v);
          }}
        />
      ) : null}
    </View>
  );
}

/** The modal list behind `SelectField`; also usable on its own (e.g. a "choose role" sheet). */
export function OptionSheet<T extends string>({
  title,
  options,
  value,
  searchable,
  onSelect,
  onClose,
}: {
  title: string;
  options: SelectOption<T>[];
  value?: T | '';
  searchable?: boolean;
  onSelect: (value: T) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const q = searchText(query);
  const visible = q ? options.filter((o) => searchText(`${o.label} ${o.description ?? ''}`).includes(q)) : options;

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
            <Pressable accessibilityRole="button" accessibilityLabel="Đóng" onPress={onClose} hitSlop={12}>
              <Icon name="close" size={22} />
            </Pressable>
          </View>
          {searchable ? (
            <TextField icon="search-outline" placeholder="Tìm kiếm…" value={query} onChangeText={setQuery} autoCorrect={false} />
          ) : null}
          <FlatList
            data={visible}
            keyExtractor={(o) => o.value}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            ListEmptyComponent={
              <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
                Không có lựa chọn phù hợp.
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
                    { backgroundColor: active ? theme.primarySoft : pressed ? theme.backgroundElement : 'transparent' },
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
    minHeight: 46,
  },
  pressed: { opacity: 0.85 },
  value: { flex: 1 },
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
    paddingVertical: Spacing.three - 4,
    minHeight: 44,
  },
  disabled: { opacity: 0.45 },
  empty: { textAlign: 'center', paddingVertical: Spacing.four },
  pointer: { cursor: 'pointer' },
});
