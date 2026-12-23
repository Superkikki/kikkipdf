/** Product branding: also update productName and window title in tauri.conf.json. */
export const APP_NAME = "Kikki PDF";
export const APP_VERSION = "0.35.3";
export const ASSETS = (import.meta.env?.BASE_URL ?? "/") + "assets/";
export const PWA = import.meta.env?.MODE === "pwa";
