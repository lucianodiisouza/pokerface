/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WebSocket URL of the backend, e.g. wss://api.example.com/ws. */
  readonly VITE_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
