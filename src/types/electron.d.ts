export interface DesktopFileFilter {
  name: string;
  extensions: string[];
}

export interface DesktopRuntimeInfo {
  version: string;
  platform: string;
  arch: string;
  electronVersion: string;
}

export interface DesktopWebFetchResult {
  ok: boolean;
  finalUrl?: string;
  status?: number;
  contentType?: string;
  bodyText?: string;
  canceled?: boolean;
  error?: string;
}

export interface DesktopSaveFilePayload {
  filename: string;
  data: string | Uint8Array;
  encoding?: 'utf8' | 'base64';
  filters?: DesktopFileFilter[];
}

export interface DesktopSaveFileResult {
  canceled: boolean;
  filePath?: string;
  fileName?: string;
}

export interface DesktopOpenedFile {
  name: string;
  size: number;
  base64: string;
}

export interface DesktopOpenFilesResult {
  canceled: boolean;
  files: DesktopOpenedFile[];
}

export interface SerendipiaDesktopBridge {
  isElectron: boolean;
  getRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
  fetchWeb: (url: string) => Promise<DesktopWebFetchResult>;
  verifyWebInteractive: (url: string) => Promise<DesktopWebFetchResult>;
  saveFile: (payload: DesktopSaveFilePayload) => Promise<DesktopSaveFileResult>;
  openFiles: (options?: {
    title?: string;
    multiple?: boolean;
    filters?: DesktopFileFilter[];
  }) => Promise<DesktopOpenFilesResult>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
}

interface CapacitorHttpResponse {
  status: number;
  url?: string;
  headers?: Record<string, string>;
  data?: unknown;
}

interface CapacitorPluginRegistry {
  CapacitorHttp?: {
    get: (options: {
      url: string;
      headers?: Record<string, string>;
      connectTimeout?: number;
      readTimeout?: number;
      responseType?: 'text' | 'json' | 'arraybuffer' | 'blob';
    }) => Promise<CapacitorHttpResponse>;
  };
}

export interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPluginRegistry;
}

declare global {
  interface Window {
    serendipiaDesktop?: SerendipiaDesktopBridge;
    Capacitor?: CapacitorGlobal;
  }
}

export {};
