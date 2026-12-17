import type { EditionBundle } from "../types";

/**
 * Public Release Frontend Edition Bundle.
 * Contains ONLY audited official modules — physically imports ZERO dev/private code.
 */
export const EDITION_BUNDLE: EditionBundle = {
  edition: "public",
  frontendPlugins: [],
};
