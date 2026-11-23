// eslint.config.js (ESM)
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';
import vueParser from 'vue-eslint-parser'; //explicit Vue SFC parser
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  // Ignore build outputs and config file
  {
    ignores: [
      '**/dist/**',
      'dist-electron/**',
      'out/**',
      'node_modules/**',
      '.vite/**',
      'coverage/**',
      'eslint.config.js',
    ],
  },

  // Base JS rules
  js.configs.recommended,

  // Vue 3 flat preset (must be spread)
  ...pluginVue.configs['flat/recommended'],

  // @typescript-eslint recommended rules that require type info
  ...tseslint.configs.recommendedTypeChecked,

  // Global rule overrides for all files
  {
    rules: {
      'vue/no-v-html': 'off',
      'vue/block-order': [
        'error',
        {
          order: ['template', 'script', 'style'],
        },
      ],
      'vue/component-api-style': ['error', ['script-setup', 'composition']],
      'vue/define-macros-order': [
        'error',
        {
          order: ['defineProps', 'defineEmits'],
        },
      ],
      'vue/component-name-in-template-casing': [
        'error',
        'PascalCase',
        {
          registeredComponentsOnly: false,
          ignores: [],
        },
      ],
      'vue/no-restricted-class': [
        'warn',
        '/^(m|p)[lr](-[a-z0-9]+)?$/',
        '/^text-(left|right)$/',
        '/^(border|rounded)-[lr](-[a-z0-9]+)?$/',
        '/^(left|right)-/',
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },

  // --- Vue SFCs: use vue-eslint-parser and hand <script lang="ts"> to TS ---
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser, // ensure SFCs use vue parser
      parserOptions: {
        parser: tseslint.parser, // TS for <script lang="ts">
        projectService: {
          defaultProject: 'tsconfig.json',
        },
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue'],
        ecmaVersion: 2020,
        sourceType: 'module',
      },
      globals: { ...globals.browser, ...globals.node },
    },
  },

  // --- Pure TS files: use the TS parser directly ---
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: {
          defaultProject: 'tsconfig.json',
        },
        tsconfigRootDir: import.meta.dirname,
        ecmaVersion: 2020,
        sourceType: 'module',
      },
      globals: { ...globals.browser, ...globals.node },
    },
  },

  // --- Plain JS files: disable type-checked rules ---
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: { ...globals.node },
    },
  },

  // --- CommonJS files (e.g. forge.config.cjs) use require() by definition ---
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },

  // --- node:test returns a promise from test(); the runner awaits it, so callers don't ---
  {
    files: ['**/*.test.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },

  // Prettier last
  prettier,
];
