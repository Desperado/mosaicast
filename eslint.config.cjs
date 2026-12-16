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
// Expo's parser still needs the TypeScript 6 API. Resolve it beside Expo's
// lint config so import rules use the same nested parser as ESLint.
const parser = require.resolve('@typescript-eslint/parser', { paths: [require.resolve('eslint-config-expo/flat')] });
module.exports = [
  // Expo's React/import plugins still call rule APIs removed in ESLint 10.
  ...fixupConfigRules(expo).map(config => {
    const extensions = config.settings?.['import/parsers']?.['@typescript-eslint/parser'];
    if (!extensions) return config;
    return { ...config, settings: { ...config.settings, 'import/parsers': { [parser]: extensions } } };
  }),
  { ignores: ['.context/**', '**/dist/**', '**/.expo/**', '**/node_modules/**', 'apps/frame/app/bundle.js'] },
  { files: ['apps/frame/app/**/*.js'], languageOptions: { globals: { tizen: 'readonly', bundledYamahaHost: 'readonly' } } },
  { files: ['apps/frame/scripts/**/*.js'], languageOptions: { globals: { Buffer: 'readonly' } } },
  { files: ['**/*.cjs'], languageOptions: { globals: { require: 'readonly', module: 'readonly', __dirname: 'readonly', process: 'readonly' } } },
];
