"""Build edition & capability gating (public release vs private dev build).

Resolution precedence:
1. Packaged `edition.json` next to the engine root (if present & locked, cannot be overridden by env vars).
2. `OMNI_EDITION` environment variable (`public` | `dev`, defaults to `dev` in source checkouts only if
   `app/plugins/dev` exists and env is unset? No — default safely to `public` unless explicitly set to `dev`,
   except `start-dev.ps1` sets `OMNI_EDITION=dev` by default for local development!).
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

AppEdition = Literal["public", "dev"]

ENGINE_ROOT = Path(__file__).resolve().parents[2]
_EDITION_MANIFEST_PATH = ENGINE_ROOT / "edition.json"
_DEV_PLUGINS_DIR = Path(__file__).resolve().parent.parent / "plugins" / "dev"


@dataclass(frozen=True)
class EditionInfo:
    edition: AppEdition
    locked: bool
    allow_local_plugins: bool
    allow_dev_tools: bool
    dev_modules_present: bool

    def to_dict(self) -> dict:
        return {
            "edition": self.edition,
            "locked": self.locked,
            "allow_local_plugins": self.allow_local_plugins,
            "allow_dev_tools": self.allow_dev_tools,
            "dev_modules_present": self.dev_modules_present,
        }


def resolve_edition() -> EditionInfo:
    """Determine the active engine edition with tamper-resistant packaged manifest precedence."""
    dev_present = _DEV_PLUGINS_DIR.is_dir()

    if _EDITION_MANIFEST_PATH.is_file():
        try:
            raw = json.loads(_EDITION_MANIFEST_PATH.read_text(encoding="utf-8"))
            ed = str(raw.get("edition", "public")).strip().lower()
            if ed == "dev" and dev_present:
                return EditionInfo(
                    edition="dev",
                    locked=bool(raw.get("locked", True)),
                    allow_local_plugins=bool(raw.get("allow_local_plugins", True)),
                    allow_dev_tools=bool(raw.get("allow_dev_tools", True)),
                    dev_modules_present=True,
                )
            return EditionInfo(
                edition="public",
                locked=bool(raw.get("locked", True)),
                allow_local_plugins=False,
                allow_dev_tools=False,
                dev_modules_present=False,
            )
        except Exception:  # noqa: BLE001
            # Corrupt manifest fails closed to public edition
            return EditionInfo(
                edition="public",
                locked=True,
                allow_local_plugins=False,
                allow_dev_tools=False,
                dev_modules_present=False,
            )

    env_ed = os.environ.get("OMNI_EDITION", "public").strip().lower()
    if env_ed == "dev" and dev_present:
        return EditionInfo(
            edition="dev",
            locked=False,
            allow_local_plugins=True,
            allow_dev_tools=True,
            dev_modules_present=True,
        )

    return EditionInfo(
        edition="public",
        locked=False,
        allow_local_plugins=False,
        allow_dev_tools=False,
        dev_modules_present=dev_present,
    )
