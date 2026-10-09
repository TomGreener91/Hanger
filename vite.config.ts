import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import checker from 'vite-plugin-checker';
import path from 'path';
import vueDevTools from 'vite-plugin-vue-devtools';
import csp from '@greener-games/vite-csp';
import deterministicPort from '@greener-games/vite-deterministic-port';
import screenSize from '@greener-games/vite-screen-size';
import electron from 'vite-plugin-electron/simple';
import pkg from './package.json' with { type: 'json' };

export default defineConfig(({ command, mode }) => {
  const isElectron = mode === 'electron';

  return {
    // Relative asset URLs so the built index.html also loads from file:// inside Electron
    base: isElectron && command === 'build' ? './' : '/',
    define: {
      'import.meta.env.APP_VERSION': JSON.stringify(pkg.version),
    },
    plugins: [
      vue(),
      tailwindcss(),
      // Inside Electron every page gets window.api and project READMEs render as HTML, so no inline
      // script there. Browser preview has no window.api, so the dev overlays' inline scripts may run.
      csp({
        policy: {
          'default-src': ["'self'"],
          'script-src': isElectron ? ["'self'"] : ["'self'", "'unsafe-inline'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'https:'],
          'font-src': ["'self'", 'data:'],
          'connect-src': ["'self'", 'ws://localhost:*'],
          'object-src': ["'none'"],
          'base-uri': ["'none'"],
          'form-action': ["'none'"],
        },
      }),
      // In electron:dev the checker's injected overlay script is blocked by the CSP (one expected console
      // line); type/lint errors still print in the terminal. Browser preview shows the overlay as normal.
      checker({
        enableBuild: false,
        typescript: true,
        vueTsc: true,
        eslint: {
          useFlatConfig: true,
          lintCommand: 'eslint src electron',
        },
        stylelint: { lintCommand: 'stylelint "./**/*.{css,vue}"' },
      }),
      vueDevTools(),
      deterministicPort(),
      // Breakpoint badge is for responsive web work and injects an inline script; skip it in the desktop app
      !isElectron && screenSize(),
      isElectron &&
        electron({
          main: {
            entry: 'electron/main.ts',
            // Keep the renderer sandbox on in dev too (the plugin's default adds --no-sandbox)
            onstart: async ({ startup }) => {
              await startup(['.']);
            },
          },
          preload: {
            input: 'electron/preload.ts',
            // Sandboxed preloads must be CommonJS; `.cjs` keeps Node from treating it as ESM
            vite: { build: { rolldownOptions: { output: { entryFileNames: '[name].cjs' } } } },
          },
        }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
      extensions: ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json'],
    },
  };
});
