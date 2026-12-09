/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the API lives, e.g. https://api.example.com/api/v1. Default: same origin, `/api/v1`. */
  readonly VITE_API_BASE_URL?: string;
}
