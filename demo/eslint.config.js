// Lint config for demo/ (same rules as backend/eslint.config.js). Run: cd backend; npx eslint -c ../demo/eslint.config.js ../demo
const path = require('path');
const tseslint = require('module').createRequire(path.join(__dirname, '..', 'backend', 'package.json'))('typescript-eslint');

module.exports = tseslint.config(
  { ignores: ['node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
);

