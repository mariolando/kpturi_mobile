/** API base URL (no static key: every call uses the user's login). */
export const BASE_URL = (import.meta.env.VITE_KPTURI_API ?? 'https://app.kpturi.com.br/api/v1').replace(/\/$/, '')
