const { fixupConfigRules } = require('@eslint/compat');
// Resolve Expo's nested plugin from its owner. From a workspace the short
// name can resolve to the TypeScript compiler instead of the import resolver.
const expo = require('eslint-config-expo/flat').map(config => {
  const resolvers = config.settings?.['import/resolver'];
  if (!resolvers?.typescript) return config;
  const { typescript, ...other } = resolvers;
  const resolver = require.resolve('eslint-import-resolver-typescript', { paths: [require.resolve('eslint-config-expo/flat')] });
  return { ...config, settings: { ...config.settings, 'import/resolver': { ...other, [resolver]: typescript } } };
});
module.exports = [
  // Expo's React/import plugins still call rule APIs removed in ESLint 10.
  ...fixupConfigRules(expo),
  { ignores: ['.context/**', '**/dist/**', '**/.expo/**', '**/node_modules/**', 'apps/frame/app/bundle.js'] },
  { files: ['apps/frame/app/**/*.js'], languageOptions: { globals: { tizen: 'readonly', bundledYamahaHost: 'readonly' } } },
  { files: ['apps/frame/scripts/**/*.js'], languageOptions: { globals: { Buffer: 'readonly' } } },
  { files: ['**/*.cjs'], languageOptions: { globals: { require: 'readonly', module: 'readonly', __dirname: 'readonly', process: 'readonly' } } },
];
