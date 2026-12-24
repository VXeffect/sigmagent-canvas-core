/// <reference types="vite/client" />

declare module 'js-yaml';

// 声明 Vite 环境变量类型，消除 (import.meta as any).env 类型逃逸。
interface ImportMetaEnv {
  readonly DEV?: boolean;
  readonly PROD?: boolean;
  readonly BASE_URL?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_DEV_BACKEND_TARGET?: string;

  readonly VITE_DEFAULT_SERVER_URL?: string;

}

interface ImportMeta {
  readonly env: ImportMetaEnv;
  readonly hot?: { accept(cb?: () => void): void; accept(dep: string, cb: () => void): void };
}
