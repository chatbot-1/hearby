/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The API's address in production builds, e.g. https://hearby-api.onrender.com. Unset in development. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
