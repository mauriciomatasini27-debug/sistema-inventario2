import { leerVarEntorno } from "../../lib/env.js";

export interface GoogleTagConfig {
  readonly measurementId: string;
  readonly scriptSrc: string;
  readonly allowEnhancedConversions: true;
}

export function resolverGoogleTagConfig(
  env: NodeJS.ProcessEnv = process.env,
): GoogleTagConfig | null {
  const measurementId = leerVarEntorno("PUBLIC_GOOGLE_TAG_ID", env).trim();
  if (!measurementId) return null;
  return {
    measurementId,
    scriptSrc: `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`,
    allowEnhancedConversions: true,
  };
}
