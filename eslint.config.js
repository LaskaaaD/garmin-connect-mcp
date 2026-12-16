// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Layering rules (see docs/architecture.md):
 *   tools -> domain / analytics / time -> garmin/gateway -> garmin/http, garmin/auth
 * Tools never talk to the HTTP client or token manager directly, and analytics is pure.
 * Pure layers may import only the error vocabulary (garmin/errors) from the Garmin layer.
 */
const restrict = (patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
});

/** No command execution or code evaluation anywhere in the server. */
const NO_PROCESS = {
  group: ['node:child_process', 'child_process', 'node:vm', 'vm', 'node:worker_threads', 'worker_threads'],
  message: 'Not allowed in the server.',
};
const NETWORK_MODULES = [
  'node:net',
  'net',
  'node:http',
  'http',
  'node:https',
  'https',
  'node:http2',
  'http2',
  'node:tls',
  'tls',
  'node:dgram',
  'dgram',
  'undici',
];
const FS_MODULES = ['node:fs', 'node:fs/*', 'fs', 'fs/*'];

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', '.cache/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='child_process']",
          message: 'Spawning processes is not allowed in the server.',
        },
      ],
    },
  },
  // Flat config replaces (does not merge) rule options, so every block repeats NO_PROCESS.
  {
    files: ['src/**/*.ts'],
    rules: restrict([NO_PROCESS]),
  },
  {
    files: ['src/tools/**/*.ts'],
    rules: {
      ...restrict([
        NO_PROCESS,
        {
          group: ['**/garmin/http*', '**/garmin/auth*', '**/security/url-policy*'],
          message: 'Tools must go through the gateway.',
        },
        { group: NETWORK_MODULES, message: 'Tools must go through the gateway.' },
      ]),
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Tools must go through the gateway.' }],
    },
  },
  {
    files: ['src/analytics/**/*.ts', 'src/time/**/*.ts', 'src/domain/**/*.ts'],
    rules: {
      ...restrict([
        NO_PROCESS,
        // Type-only imports of upstream shapes are allowed; runtime imports of the Garmin layer are not.
        {
          group: ['**/garmin/**', '!**/garmin/errors*'],
          allowTypeImports: true,
          message: 'Pure layer: no runtime imports of the Garmin layer.',
        },
        {
          group: [
            '**/tools/**',
            '**/mcp/**',
            '**/security/export-fs*',
            '**/logging/**',
            ...FS_MODULES,
            ...NETWORK_MODULES,
          ],
          message: 'Pure layer: no I/O and no upward imports.',
        },
      ]),
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Pure layer: no I/O.' }],
    },
  },
  {
    files: ['tests/**/*.ts', 'scripts/**/*.ts', 'scripts/**/*.mjs', 'vitest.config.ts', 'eslint.config.js'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      'no-restricted-syntax': 'off',
      // Test code: loosely typed assertions on JSON results and synchronous fakes behind async APIs.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/prefer-promise-reject-errors': 'off',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
