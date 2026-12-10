// Dev server or production. A production build replaces import.meta.env.DEV with false, so no secret,
// variable or URL can switch the dev-only shortcuts (mock payments, login links on screen) on in production.
export const isDev = (): boolean => import.meta.env?.DEV === true;
