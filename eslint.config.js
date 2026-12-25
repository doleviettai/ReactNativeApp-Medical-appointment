// ESLint flat config. Machine-enforced part of docs/MIGRATION_RULES.md.
// Run: npm run lint
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/** Web-only packages that must never appear in app code (react-dom stays only as a transitive dep of react-native-web). */
const WEB_ONLY_IMPORTS = [
  { name: 'react-dom', message: 'React Native app: do not import react-dom. Use react-native primitives.' },
  { name: 'react-dom/client', message: 'React Native app: do not import react-dom.' },
  { name: 'react-router', message: 'Use expo-router (Link, router, useLocalSearchParams).' },
  { name: 'react-router-dom', message: 'Use expo-router (Link, router, useLocalSearchParams).' },
];
const WEB_ONLY_PATTERNS = [
  { group: ['*.css', '*.scss', '*.sass', '*.less'], message: 'No CSS files. Use StyleSheet.create + tokens from @/shared/theme/theme.' },
  { group: ['next', 'next/*'], message: 'Next.js APIs are not available. Use expo-router.' },
];

/** HTML tags that have no meaning in React Native. */
const HTML_TAGS = [
  'div', 'span', 'p', 'a', 'button', 'input', 'textarea', 'select', 'option', 'form', 'label',
  'img', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'section', 'article',
  'header', 'footer', 'nav', 'main', 'aside', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr',
  'strong', 'em', 'i', 'b', 'small', 'iframe', 'video', 'audio', 'svg', 'canvas',
];

const BROWSER_GLOBALS = [
  { name: 'window', message: 'No browser globals. Use Dimensions/useWindowDimensions, Linking, Platform.' },
  { name: 'document', message: 'No DOM. Use refs on React Native components.' },
  { name: 'localStorage', message: 'Use a storage adapter (expo-secure-store / AsyncStorage) behind src/core.' },
  { name: 'sessionStorage', message: 'Use in-memory state or a storage adapter.' },
  { name: 'location', message: 'Use expo-router (usePathname, useLocalSearchParams) or expo-linking.' },
  { name: 'history', message: 'Use router from expo-router.' },
  { name: 'alert', message: 'Use Alert.alert from react-native.' },
  { name: 'confirm', message: 'Use Alert.alert with buttons.' },
  { name: 'prompt', message: 'Use a modal/screen with TextInput.' },
];

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', '.expo/*', 'node_modules/*', 'ios/*', 'android/*', '.test-dist/*'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: WEB_ONLY_IMPORTS, patterns: WEB_ONLY_PATTERNS }],
      'no-restricted-globals': ['error', ...BROWSER_GLOBALS],
      'no-restricted-syntax': [
        'error',
        {
          selector: `JSXOpeningElement[name.name=/^(${HTML_TAGS.join('|')})$/]`,
          message: 'HTML tags are not allowed. Use View / Text / Pressable / TextInput / Image (see docs/MIGRATION_RULES.md).',
        },
        {
          selector: 'JSXAttribute[name.name=/^(className|onClick|htmlFor)$/]',
          message: 'Web-only prop. Use style / onPress / accessibilityLabelledBy.',
        },
      ],
    },
  },
  {
    // Platform-agnostic layers: pure TypeScript only.
    files: ['src/core/**/*.{ts,tsx}', 'src/features/*/model/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: WEB_ONLY_IMPORTS,
          patterns: [
            ...WEB_ONLY_PATTERNS,
            {
              group: ['react', 'react-native', 'react-native-*', 'expo', 'expo-*', '@expo/*'],
              message: 'src/core and features/*/model must stay platform-agnostic: no React / React Native / Expo imports.',
            },
            {
              group: ['@/app/*', '@/shared/*', '@/features/*/ui/*', '@/features/*/hooks/*', '../ui/*', '../hooks/*'],
              message: 'Pure layers must not depend on UI layers.',
            },
          ],
        },
      ],
    },
  },
]);
