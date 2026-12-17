import type { AppEdition } from "../api/client";

/** Compile-time build edition (resolved via Vite VITE_APP_EDITION; defaults strictly to "public"). */
export const BUILD_EDITION: AppEdition =
  import.meta.env.VITE_APP_EDITION === "dev" ? "dev" : "public";

export const IS_DEV_EDITION = BUILD_EDITION === "dev";
