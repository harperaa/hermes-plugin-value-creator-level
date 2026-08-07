"""Value Creator Level dashboard plugin — backend API routes.

Mounted at /api/plugins/value-creator-level/ by the hermes dashboard plugin
system. The examiner runs on the host-owned PluginLlm facade (the mentee's
active model + auth), so this works with whichever provider they connected.

Imported standalone by the dashboard (no package context), so the plugin
package is loaded explicitly from the parent directory.
"""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

try:
    from fastapi import APIRouter, HTTPException
    from pydantic import BaseModel
except Exception:  # allows unit tests without dashboard dependencies
    class APIRouter:  # type: ignore
        def get(self, *a, **k):
            return lambda fn: fn

        def post(self, *a, **k):
            return lambda fn: fn

    class HTTPException(Exception):  # type: ignore
        def __init__(self, status_code: int, detail: str = ""):
            super().__init__(detail)
            self.status_code = status_code

    class BaseModel:  # type: ignore
        pass

_PLUGIN_ROOT = Path(__file__).resolve().parent.parent
_PKG = "hermes_plugin_pkg_value_creator_level"

if _PKG not in sys.modules:
    _spec = importlib.util.spec_from_file_location(
        _PKG, str(_PLUGIN_ROOT / "__init__.py"),
        submodule_search_locations=[str(_PLUGIN_ROOT)])
    _mod = importlib.util.module_from_spec(_spec)
    sys.modules[_PKG] = _mod
    _spec.loader.exec_module(_mod)

engine = importlib.import_module(f"{_PKG}.engine")

router = APIRouter()


class AnswerBody(BaseModel):
    text: str = ""


class StartBody(BaseModel):
    mode: str = "initial"


class AttemptBody(BaseModel):
    itemId: str = ""
    evidence: str = ""


class DefendBody(BaseModel):
    itemId: str = ""
    answer: str = ""


def _raise_on_error(result: dict) -> dict:
    if result.get("error"):
        detail = str(result["error"])
        code = 503 if "examiner unavailable" in detail else 409
        raise HTTPException(status_code=code, detail=detail)
    return result


@router.get("/state")
def get_state() -> dict:
    return engine.public_state()


@router.post("/assess/start")
def assess_start(body: StartBody) -> dict:
    mode = body.mode if body.mode in ("initial", "levelup") else "initial"
    return _raise_on_error(engine.start_assessment(mode))


@router.post("/assess/answer")
def assess_answer(body: AnswerBody) -> dict:
    return _raise_on_error(engine.answer_assessment(body.text))


@router.post("/checklist/attempt")
def checklist_attempt(body: AttemptBody) -> dict:
    return _raise_on_error(engine.attempt_item(body.itemId, body.evidence))


@router.post("/checklist/defend")
def checklist_defend(body: DefendBody) -> dict:
    return _raise_on_error(engine.defend_item(body.itemId, body.answer))


class RedoBody(BaseModel):
    itemId: str = ""


@router.post("/checklist/redo")
def checklist_redo(body: RedoBody) -> dict:
    return _raise_on_error(engine.redo_item(body.itemId))


@router.post("/checklist/generate")
def checklist_generate() -> dict:
    return _raise_on_error(engine.ensure_checklist())


@router.post("/reset-all")
def reset_all() -> dict:
    return _raise_on_error(engine.reset_all())


# ---------------------------------------------------------------------------
# Accomplishments — read by the acvc /accomplishments aggregator and shown
# on the hermes Achievements page. Credit requires a DETERMINED level:
# the interview must have produced level >= 1.
# ---------------------------------------------------------------------------

ACHIEVEMENT = {
    "id": "level-determined",
    "name": "Know Your Level",
    "icon": "🎖️",
    "description": "Sit the Value Creator interview until the engine can "
                   "place you on the five-level ladder.",
}


def achievements_progress() -> dict:
    try:
        level = int((engine.load_state() or {}).get("level") or 0)
    except Exception:  # noqa: BLE001
        level = 0
    items = [
        {"id": "level", "label": "Complete the interview — level determined",
         "done": level >= 1},
    ]
    return {"items": items, "complete": level >= 1}
