/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  // ⚠ NEVER add OPENAI_API_KEY or any other server-side secret here.
  // VITE_-prefixed env vars are bundled into client JS and visible to anyone.
  // Server-side work belongs in the backend (backend/app).
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
