/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface ImportMetaEnv {
  /** package.json version, injected by vite.config.ts */
  readonly APP_VERSION: string;
}

declare module 'electron-squirrel-startup' {
  /** True when the app was launched by the Squirrel installer to create/remove shortcuts */
  const handledSquirrelEvent: boolean;
  export default handledSquirrelEvent;
}
