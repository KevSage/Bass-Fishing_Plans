"""Load the sourced knowledge base (apps/api/knowledge/*.yaml)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any, Dict

import yaml

KB_DIR = Path(__file__).resolve().parents[2] / "knowledge"


def _load_dir(sub: str, key: str) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for path in sorted((KB_DIR / sub).glob("*.yaml")):
        data = yaml.safe_load(path.read_text()) or {}
        out[data[key]] = data
    return out


@lru_cache(maxsize=1)
def lures() -> Dict[str, Dict[str, Any]]:
    return _load_dir("lures", "lure")


@lru_cache(maxsize=1)
def targets() -> Dict[str, Dict[str, Any]]:
    return _load_dir("targets", "target")


@lru_cache(maxsize=1)
def colors() -> Dict[str, Dict[str, Any]]:
    out = {}
    for path in sorted((KB_DIR / "colors").glob("*.yaml")):
        out[path.stem] = yaml.safe_load(path.read_text()) or {}
    return out
