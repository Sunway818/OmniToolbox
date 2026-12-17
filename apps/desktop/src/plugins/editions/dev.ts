import { devDiagnosticsFrontendPlugin } from "../dev/devDiagnosticsPlugin";
import type { EditionBundle } from "../types";

/**
 * Private Dev Frontend Edition Bundle.
 * Includes developer diagnostics and experimental UI hooks.
 * NEVER bundled in `VITE_APP_EDITION=public`.
 */
export const EDITION_BUNDLE: EditionBundle = {
  edition: "dev",
  frontendPlugins: [devDiagnosticsFrontendPlugin],
};
