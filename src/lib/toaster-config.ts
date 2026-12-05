export type ToastPosition = "bottom-center" | "top-right";

export const MEDIA_DESKTOP_TOASTER = "(min-width: 900px)";

export const CSS_TOASTER = `[data-sonner-toaster]{z-index:60 !important}
@media (max-width:899px){[data-sonner-toaster]{left:16px !important;right:16px !important;bottom:calc(72px + env(safe-area-inset-bottom,0px)) !important;width:auto !important}}
@media (prefers-reduced-motion:reduce){[data-sonner-toaster] *{animation:none !important;transition:none !important}}`;

export function posicionToaster(esDesktop: boolean): ToastPosition {
  return esDesktop ? "top-right" : "bottom-center";
}
