import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

// Separate from vite.config.ts so tests don't load the Electron, CSP and devtools plugins
export default defineConfig({
  resolve: {
    // Main-process code imports `electron`; tests get a stand-in with a throwaway AppData folder
    alias: { electron: path.join(root, 'electron/__mocks__/electron.ts') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'electron/**/*.test.ts'],
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['electron/lib/**/*.ts', 'electron/ipc.ts', 'src/utils/**/*.ts'],
      exclude: ['**/*.test.ts'],
      reporter: ['text', 'html', 'json-summary'],
    },
  },
});
