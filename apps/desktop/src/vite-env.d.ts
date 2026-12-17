/// <reference types="vite/client" />

declare module "virtual:omni-edition-plugins" {
  import type { EditionBundle } from "./plugins/types";
  export const EDITION_BUNDLE: EditionBundle;
}
