/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WebSocket URL of the backend, e.g. wss://api.example.com/ws. */
  readonly VITE_WS_URL?: string;
  /** HTTP base URL of the backend API; derived from VITE_WS_URL if unset. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
