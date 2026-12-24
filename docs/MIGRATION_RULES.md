# React Web → React Native Migration Rules

These rules apply to every change in this repo, whether a person or an AI agent writes it.
Target: **one codebase for iOS, Android and Web** with **Expo (SDK 58) + TypeScript + expo-router**.

Rules have IDs (`R1`, `R2`, …). Cite them in reviews and in change reports.
`npm run lint` checks the ones marked 🔒 automatically (see [eslint.config.js](../eslint.config.js)).

---

## 1. Hard constraints

| ID | Rule |
|----|------|
| R1 🔒 | Never import `react-dom`, `react-router`, `react-router-dom` or `next/*`. (`react-dom` is in `package.json` only because `react-native-web` needs it. App code must not import it.) |
| R2 🔒 | Never render HTML tags (`div`, `span`, `p`, `a`, `button`, `input`, `img`, `ul`, `li`, `h1`–`h6`, `form`, …). Use React Native primitives (see §4). |
| R3 🔒 | Never use browser globals: `window`, `document`, `localStorage`, `sessionStorage`, `location`, `history`, `alert`, `confirm`, `prompt`. |
| R4 🔒 | Never use web-only props: `className`, `onClick`, `htmlFor`. Never import `.css`, `.scss`, `.sass` or `.less` files. Do not use the web event shape `onChange={e => e.target.value}` on inputs; use `onChangeText`. (Lint cannot check that one: `onChange` is still a valid prop name on our own components.) |
| R5 🔒 | `src/core/**` and `src/features/*/model/**` are **pure TypeScript**. They must not import `react`, `react-native`, `expo*`, or any UI layer. |
| R6 | Navigation uses **expo-router** only. Every file in `src/app/` is a route. Put non-route code outside `src/app/`. |
| R7 | Client env vars use the `EXPO_PUBLIC_` prefix. Read them only in `src/core/config/env.ts`, with static access (`process.env.EXPO_PUBLIC_X`). Never put secrets in them. |
| R8 | Render lists of unknown or large length with `FlatList` or `SectionList`, never with `ScrollView` + `.map()`. |
| R9 | Every route screen renders inside `<Screen>` from `@/shared/ui/screen`, which handles safe area, keyboard avoidance and max width. |
| R10 | Do not add a native package when a built-in React Native or Expo API does the job. See §7 for the order to follow. |
| R11 | Never create or edit `ios/` or `android/` by hand. They are generated (CNG). Configure native behavior in `app.json` and config plugins. |
| R12 | Style with `StyleSheet.create` and the tokens in `@/shared/theme/theme`. Do not hard-code colors that should follow light/dark mode. |
| R13 | Each change must keep iOS, Android **and** Web working. Put platform differences behind `Platform.select` or `*.ios.tsx` / `*.android.tsx` / `*.web.tsx` files, and keep them small. |
| R14 | Before declaring work done, `npm run typecheck` and `npm run lint` must pass (see §9). |
| R15 | After editing files, write the change report described in §10. |

---

## 2. Architecture and dependency direction

```
src/
  app/                    # expo-router routes ONLY (screens + _layout). Thin: compose features.
  features/<name>/
    model/                # pure TS: types, business rules, repositories (R5)
    hooks/                # React hooks that connect model → UI
    ui/                   # feature components (React Native)
  core/                   # pure TS shared across features: config/env, utils, API client, storage interfaces (R5)
  shared/
    theme/                # tokens, color-scheme hooks
    ui/                   # generic UI primitives (Screen, ThemedText, ThemedView, Button, …)
    session/              # app-wide auth session (useSession), shared by every feature
```

Imports may only point downward:

```
app  →  features/*/ui  →  features/*/hooks  →  features/*/model  →  core
  ↘───────────→ shared/ui → shared/theme
```

- A `model` or `core` file never imports from `hooks`, `ui`, `shared` or `app`.
- One feature does not import another feature's `ui` or `hooks`. When something must be shared, move it to `core` (logic) or `shared/ui` (component).
- Path alias: `@/` → `src/`. Use `@/…` across layers and relative imports (`../model/…`) inside a feature.

---

## 3. Workflow for porting one web screen or component

1. **Find the logic.** Move state machines, validation, formatting, API calls and DTO mapping into `features/<name>/model` or `core`, with no React import.
2. **Write the hook.** It connects the model to React state (`features/<name>/hooks`).
3. **Rebuild the UI** with the primitives in §4 and the styling rules in §5. Do not convert the JSX one tag at a time.
4. **Add the route** in `src/app/` (see §6) and wrap the screen in `<Screen>`.
5. **Replace browser APIs** (see §5.3).
6. **Verify** (see §9) and **report** (see §10).

---

## 4. Element mapping

| Web | React Native / Expo | Notes |
|-----|---------------------|-------|
| `div`, `section`, `header`, `nav`, `main`, … | `View` | Flexbox defaults to `flexDirection: 'column'`. |
| `span`, `p`, `h1`–`h6`, `strong`, `em`, `label` | `Text` / `ThemedText` | **All text must be inside `<Text>`.** Only nested `Text` inherits styles. |
| `button` | `Pressable` | Set `accessibilityRole="button"`. Show pressed state through `style={({ pressed }) => …}`. |
| `a href="/x"` (internal) | `<Link href="/x">` from `expo-router` | Add `asChild` to wrap a `Pressable`. |
| `a href="https://…"` (external) | `expo-web-browser` `openBrowserAsync` or `Linking.openURL` | Both are already installed. |
| `input` | `TextInput` | `onChangeText`, `value`, `keyboardType`, `secureTextEntry`, `autoComplete`, `returnKeyType`. |
| `textarea` | `TextInput multiline` | Set `textAlignVertical="top"` for Android. |
| `img` | `Image` from `expo-image` (installed) | Width and height are required. Use `accessibilityLabel` in place of `alt`. |
| `ul`/`ol` + `li` | `FlatList` / `SectionList` (R8) | Set `keyExtractor`. Use `ListEmptyComponent` for the empty state. |
| `form` | `View` + controlled state | There is no submit event. Use the button's `onPress` and `TextInput` `onSubmitEditing`. |
| `select` | `Pressable` + `Modal` list | There is no built-in picker. Ask before adding a picker library. |
| `input type="date"` | `@react-native-community/datetimepicker` | Needs installation (§7). Ask first. Web needs a fallback. |
| `table` | `FlatList` of rows, or a card layout | Mobile screens are narrow, so prefer cards. |
| Scrollable `div` | `ScrollView` | Set `keyboardShouldPersistTaps="handled"` on forms. |
| `dialog` / modal | `Modal`, or a route with `presentation: 'modal'` | Prefer a modal route for full flows. |
| `svg` | `react-native-svg` | Needs installation (§7). For icons, use `expo-symbols` (installed) or `@expo/vector-icons`. |

### Props and events

| Web | React Native |
|-----|--------------|
| `className` | `style` (array allowed: `[styles.a, cond && styles.b]`) |
| `onClick` | `onPress` |
| `onChange={e => e.target.value}` | `onChangeText={text => …}` |
| `type="password"` | `secureTextEntry` |
| `type="email"` | `keyboardType="email-address" autoCapitalize="none" autoComplete="email"` |
| `type="tel"` / `number` | `keyboardType="phone-pad"` / `"number-pad"` |
| `alt`, `aria-label` | `accessibilityLabel` |
| `htmlFor` / `id` | `accessibilityLabelledBy` / `nativeID` |
| `:hover` | `Pressable` `hovered` state (web only), and design something that also works for touch |
| `disabled` | `disabled` (`Pressable`, `TextInput editable={false}`) |

---

## 5. Styling, layout and platform APIs

### 5.1 Styling
- Use `StyleSheet.create`. CSS files, `className`, `styled-components` and Tailwind are not allowed (unless the team adopts NativeWind; that decision belongs to the team, not the agent).
- Numbers are density-independent pixels with no unit. `rem`, `em`, `vh` and `vw` do not exist. Use `useWindowDimensions()` for responsive layout.
- Nothing cascades. Only nested `Text` inherits styles. Put text styles on `Text`, never on `View`.
- Wide screens (tablet, web) use `MaxContentWidth` from the theme. `<Screen>` already applies it.
- Theme colors come from `useTheme()` or `ThemedText`/`ThemedView` with `themeColor`/`type`.

### 5.2 Safe area and keyboard
- Every screen uses `<Screen>`. It wraps `SafeAreaView` (`react-native-safe-area-context`) and `KeyboardAvoidingView`.
- Use `SafeAreaView` from `react-native-safe-area-context`, **never** from `react-native`.
- On form screens, wrap fields in a `ScrollView` with `keyboardShouldPersistTaps="handled"`. Chain fields with `returnKeyType="next"` and `onSubmitEditing`.

### 5.3 Browser API mapping

| Browser | Replacement |
|---------|-------------|
| `window.innerWidth/innerHeight`, `resize` | `useWindowDimensions()` |
| `localStorage` / `sessionStorage` | A storage interface in `src/core/storage`, implemented with `expo-secure-store` (tokens, secrets) or `@react-native-async-storage/async-storage` (non-sensitive). Both need installation (§7). |
| `window.location`, `history.push` | `router.push/replace/back`, `usePathname`, `useLocalSearchParams` (expo-router) |
| `window.open(url)` | `WebBrowser.openBrowserAsync(url)` / `Linking.openURL(url)` |
| `alert` / `confirm` | `Alert.alert(title, msg, buttons)`. **It does nothing on web**, so confirmations that must work on web need a `Modal`-based dialog in `shared/ui`. |
| `navigator.clipboard` | `expo-clipboard` (needs installation) |
| `<input type="file">` | `expo-image-picker` / `expo-document-picker` (needs installation) |
| `Notification` API | `expo-notifications` (needs installation) |
| `document.title` | `<Stack.Screen options={{ title }} />` |
| `fetch`, `FormData`, `setTimeout`, `Promise`, `URL` | Available as-is |

### 5.4 Environment variables
- `REACT_APP_X`, `VITE_X` and `NEXT_PUBLIC_X` become `EXPO_PUBLIC_X`.
- Declare them in `.env.example`, set local values in `.env.local` (git-ignored), and expose them only through `src/core/config/env.ts`.
- `process.env[key]` and destructuring are **not** inlined. Always write `process.env.EXPO_PUBLIC_X`.

---

## 6. Routing (react-router → expo-router)

| react-router | expo-router |
|--------------|-------------|
| `<Route path="/">` | `src/app/index.tsx` |
| `<Route path="/appointments/:id">` | `src/app/appointments/[id].tsx` |
| Layout with `<Outlet/>` | `_layout.tsx` with `<Stack/>`, `<Tabs/>` or `<Slot/>` |
| `useParams()` | `useLocalSearchParams<{ id: string }>()` |
| `useNavigate()(path)` | `router.push(path)` / `router.replace(path)` / `router.back()` |
| `<Navigate to>` | `<Redirect href>` |
| `<Link to>` | `<Link href>` (typed routes are on, so `href` is type-checked) |
| 404 route | `src/app/+not-found.tsx` |
| Auth-protected routes | Route groups `(auth)` / `(app)` plus a guard in `_layout.tsx`. Check the current expo-router docs for `Stack.Protected`. |

---

## 7. Adding dependencies (R10)

Go down this list and stop at the first option that works:

1. A built-in React Native API (`Pressable`, `Modal`, `Linking`, `Share`, `Alert`, `Dimensions`, `AppState`, …).
2. An Expo module that is **already installed** (see `package.json`).
3. A new Expo SDK module. Install it with `npx expo install <pkg>` (or `npx @expo/agent-cli install <pkg>`) so the version matches the SDK. Never use plain `npm install` for native packages.
4. A community library. **Ask the user first**, and confirm it supports Expo, iOS, Android and Web.

After adding a native module, check whether Expo Go can still run the app (`npx @expo/agent-cli status`), and say in the report if a development build is now required.

---

## 8. Accessibility and UX
- Every `Pressable` that acts as a button needs `accessibilityRole` and an `accessibilityLabel` when it has no visible text.
- Touch targets must be at least 44×44 pt (`hitSlop` is allowed).
- Use `ActivityIndicator` for loading. Always handle the empty state and the error state.
- User-facing text is Vietnamese. Keep it in the UI or hooks layer, never in `model`/`core`.

---

## 9. Verification (Definition of Done)

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint, including the 🔒 rules above
# Optional full check: bundle for all 3 platforms
npx expo export --platform ios --platform android --platform web --output-dir dist
```

Manual check: `npm start`, then open the app on at least one native platform (Expo Go / emulator) **and** on web (`w`).

---

## 10. Change report (required after editing files)

```markdown
### Migrated / changed files
- `src/...` — short description

### Behavioral differences / assumptions
- e.g. "Alert.alert does nothing on web; the cancel confirmation uses ConfirmModal instead"
- e.g. "Assumed the API returns ISO 8601 dates"

### Remaining TODOs
- [ ] e.g. "Replace mock repository with real API"
- [ ] e.g. "Needs a dev build after adding expo-notifications"
```
