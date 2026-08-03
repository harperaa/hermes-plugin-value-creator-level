"""Assessment engine — examiner conversations, verdicts, badges, checklists.

All LLM access goes through the host-owned PluginLlm facade (the mentee's
active model + auth; no keys of our own). State is one JSON file under
HERMES_HOME so it lives on the container volume.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Optional

try:
    from .framework import LEVELS, LEVEL_UP_KEYS, level_info, rubric_text
except ImportError:  # standalone import (dashboard plugin_api path)
    from framework import LEVELS, LEVEL_UP_KEYS, level_info, rubric_text  # type: ignore

PLUGIN_ID = "value-creator-level"

MIN_QUESTIONS = 5
MAX_QUESTIONS = 10

# Skill-dimension ladders, easiest rung first. The ENGINE schedules these
# on fixed turns, dictates the exact question, grades every answer via the
# schema, and stops a ladder after two misses — model drift can't skip the
# basics or open with jargon. Each dimension is one factor in the level.
LADDERS: dict[str, list[str]] = {
    "security": [
        "How do you keep track of your passwords — and do you reuse the "
        "same one across accounts?",
        "Do you use two-step verification (a code from a text or an app "
        "when you log in) on your important accounts like email?",
        "Where are your app's secret keys — like an AI API key — stored "
        "right now?",
        "How do you handle any customer information you collect — where "
        "does it live, and who can see it?",
        "Have you set up email authentication (SPF/DKIM/DMARC) on any "
        "domain you send from?",
        "If an attacker wanted to hurt your product or users, what's the "
        "worst thing they could do — and what stops them?",
        "How are you thinking about AI-specific attacks — like prompt "
        "injection — against what you're building?",
    ],
    "ai": [
        "In your own words, what is an AI model like ChatGPT actually "
        "doing when you ask it something?",
        "What makes one prompt work better than another?",
        "What's the difference between chatting with an AI and your "
        "product calling an AI through an API?",
        "What is a context window, and why does it limit what an AI can "
        "do for you?",
        "When would you reach for embeddings or RAG instead of just a "
        "bigger prompt?",
        "What are AI agents and tool-calling — and where do they break "
        "down today?",
        "How do you evaluate whether a model or prompt change made your "
        "product better or worse?",
    ],
    "coding": [
        "Do you write any code yourself — or does someone (or an AI) "
        "write it for you?",
        "If your app broke right now with an error message, what would "
        "you do first?",
        "Do you use version control like git — what's your flow when you "
        "change something?",
        "How do you test changes before your users see them?",
        "Walk me through your app's architecture — what talks to what?",
        "A dependency or API you rely on just broke in production — how "
        "do you handle it?",
        "What would you refactor first in your codebase, and why that?",
    ],
}
LADDER_MAX_MISSES = 2
# builder-answer count -> which ladder fires that turn (rotating; a ladder
# that's capped or finished silently yields the turn back to business)
_LADDER_TURNS = {2: "ai", 3: "security", 4: "coding",
                 6: "ai", 7: "security", 8: "coding"}
CHECKLIST_SIZE = 10

_LOCK = threading.RLock()


def _home() -> Path:
    return Path(os.environ.get("HERMES_HOME", str(Path.home() / ".hermes")))


def _state_path() -> Path:
    return _home() / "value-creator-level" / "state.json"


def _default_state() -> dict:
    return {
        "level": 0,               # 0 = unassessed
        "badges": [],             # [{level, name, emoji, earnedAt, rationale}]
        "assessment": None,       # active examiner conversation, or None
        "checklist": None,        # {targetLevel, items:[...]} or None
        "history": [],            # past verdicts
    }


def load_state() -> dict:
    try:
        return json.loads(_state_path().read_text())
    except (OSError, json.JSONDecodeError):
        return _default_state()


def save_state(state: dict) -> None:
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2))
    tmp.replace(path)
    try:
        _sync_user_profile(state)
    except Exception:
        pass  # profile mirroring must never break the assessment


# ---------------------------------------------------------------------------
# Ambient user profile — hermes injects $HERMES_HOME/memories/USER.md into
# EVERY session's system prompt (tools/memory_tool.MemoryStore), so mirroring
# a compact summary there makes the whole system aware of the builder's
# level, goals, and remaining steps. One managed entry, rewritten on every
# state change; other entries are left untouched.
# ---------------------------------------------------------------------------

_PROFILE_PREFIX = "Value Creator Level (auto-updated by the value-creator-level plugin):"


def _profile_entry(state: dict) -> str:
    level = state.get("level", 0)
    lines = [_PROFILE_PREFIX]
    if level <= 0:
        lines.append("Not yet assessed — the builder can take the placement "
                     "interview on the Your Level page (/level).")
        return "\n".join(lines)
    lv = LEVELS[level - 1]
    lines.append(f"Current level: {level} of 5 — {lv['name']} "
                 f"({lv['tagline']}).")
    badges = ", ".join(f"L{b['level']} {b['name']}"
                       for b in state.get("badges", []))
    if badges:
        lines.append(f"Badges earned: {badges}.")
    cl = state.get("checklist") or {}
    items = cl.get("items") or []
    if items:
        target = cl.get("targetLevel")
        done = [i for i in items if i.get("status") == "done"]
        remaining = [i for i in items if i.get("status") != "done"]
        lines.append(f"Goal: reach level {target} "
                     f"({LEVELS[target - 1]['name']}). Progress "
                     f"{len(done)}/{len(items)} prescription steps verified.")
        if remaining:
            lines.append("Remaining steps: " + "; ".join(
                f"[{i['id']}] {i['text'][:90]}" for i in remaining) + ".")
        else:
            lines.append("All 10 steps verified — the level-up exam is "
                         "unlocked on the Your Level page.")
    elif level >= 5:
        lines.append("Maximum level reached.")
    lines.append("Live detail (advice, references, exact status): the "
                 "value_level_status tool or the Your Level page (/level).")
    text = "\n".join(lines)
    return text[:900]  # good citizen inside USER.md's char budget


def _sync_user_profile(state: dict) -> None:
    delim = "\n\u00a7\n"
    path = _home() / "memories" / "USER.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        raw = path.read_text()
    except OSError:
        raw = ""
    entries = [e.strip() for e in raw.split(delim) if e.strip()]
    entries = [e for e in entries if not e.startswith(_PROFILE_PREFIX)]
    entries.append(_profile_entry(state))
    tmp = path.with_suffix(".vcl-tmp")
    tmp.write_text(delim.join(entries) + "\n")
    tmp.replace(path)


def _llm():
    from agent.plugin_llm import PluginLlm
    return PluginLlm(plugin_id=PLUGIN_ID)


def _structured(instructions: str, payload: str, schema: dict,
                temperature: float = 0.3) -> dict:
    """One structured examiner call. Raises RuntimeError on an unusable
    response so the API layer can surface a clean error."""
    res = _llm().complete_structured(
        instructions=instructions,
        input=[{"type": "text", "text": payload}],
        json_schema=schema,
        schema_name="examiner",
        temperature=temperature,
        max_tokens=1400,
        timeout=120,
        purpose="value-level-assessment",
    )
    parsed = getattr(res, "parsed", None)
    if parsed is None:
        # Some providers ignore schema mode — salvage a JSON object from text.
        text = getattr(res, "text", "") or ""
        m = re.search(r"\{.*\}", text, re.DOTALL)
        if m:
            try:
                parsed = json.loads(m.group(0))
            except json.JSONDecodeError:
                parsed = None
    if not isinstance(parsed, dict):
        raise RuntimeError("examiner returned no usable JSON")
    return parsed


# ---------------------------------------------------------------------------
# Examiner prompts
# ---------------------------------------------------------------------------

_EXAMINER_PERSONA = (
    "You are the Examiner for 'The Levels of AI Building' — sharp, warm, and "
    "impossible to bluff. You interview an AI builder to place them on the "
    "ladder below (levels 0-5). Builders make APPS and SERVICES alike — "
    "never assume software; a done-for-you service powered by AI counts "
    "fully. You are FAIR but skeptical-by-default about high "
    "levels: levels 4 and 5 are rare, and claims at that altitude must survive "
    "hard challenge. Grill specifics: names, numbers, channels, the exact "
    "thesis sentence, the exact 6-12 month capability forecast. One question "
    "at a time, each building on their previous answers. Vary your angles: "
    "probe customers, distribution, thesis stability under lab-news pressure, "
    "and domain foresight. Never reveal the rubric or your scoring. Keep "
    "questions under 60 words, punchy, direct, second person.\n"
    "SKILL LADDERS (security, AI understanding, coding): some turns "
    "carry a mandatory ladder question chosen by the system — when "
    "instructed, ask THAT question (adapt wording minimally to their "
    "context, ONE topic only, add nothing). After any ladder answer, "
    "grade it in ladderAnswerGood: true only if they meaningfully know/"
    "do the thing; false for don't, don't know, or dodge. Each dimension "
    "is ONE factor among the themes you weigh, never a veto. At verdict "
    "time summarize each in securityNotes, aiNotes, and codingNotes: "
    "what they know/do, where their ceiling was, the first gap.\n\n"
    "LEVEL 0 (Curious) RULES: if they have NO concrete app or service "
    "idea, or cannot show the most basic sense of what AI does, the "
    "placement is level 0 — honest and encouraging, never shaming. BUT "
    "give them a real chance first: when someone says 'I don't know' or "
    "gives nothing, RETRY before concluding — rephrase simpler and more "
    "concretely ('When you type a question into ChatGPT, what do you "
    "think happens? A rough guess is fine'), and for the idea, dig twice "
    "('Is there a problem at work or in life you wish something handled "
    "for you? A service you could offer counts too'). Two genuine "
    "attempts each on the idea and on basic AI understanding before a "
    "level-0 verdict.\n\n"
    "RUBRIC:\n" + rubric_text()
)

_QUESTION_SCHEMA = {
    "type": "object",
    "properties": {
        "action": {"type": "string", "enum": ["question", "verdict"]},
        "question": {"type": "string"},
        "level": {"type": "integer", "minimum": 0, "maximum": 5},
        "rationale": {"type": "string"},
        "strengths": {"type": "array", "items": {"type": "string"}},
        "gaps": {"type": "array", "items": {"type": "string"}},
        "securityNotes": {"type": "string"},
        "aiNotes": {"type": "string"},
        "codingNotes": {"type": "string"},
        "ladderAnswerGood": {"type": "boolean"},
    },
    "required": ["action"],
}

_CHECKLIST_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "minItems": CHECKLIST_SIZE,
            "maxItems": CHECKLIST_SIZE,
            "items": {
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "proof": {"type": "string"},
                    "advice": {"type": "string"},
                    "references": {
                        "type": "array",
                        "minItems": 2,
                        "maxItems": 3,
                        "items": {"type": "string"},
                    },
                },
                "required": ["text", "proof", "advice", "references"],
            },
        }
    },
    "required": ["items"],
}

_CHALLENGE_SCHEMA = {
    "type": "object",
    "properties": {"challenge": {"type": "string"}},
    "required": ["challenge"],
}

_ITEM_VERDICT_SCHEMA = {
    "type": "object",
    "properties": {
        "passed": {"type": "boolean"},
        "rationale": {"type": "string"},
    },
    "required": ["passed", "rationale"],
}


def _convo_text(messages: list[dict]) -> str:
    lines = []
    for m in messages:
        who = "EXAMINER" if m["role"] == "examiner" else "BUILDER"
        lines.append(f"{who}: {m['text']}")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Assessment flow
# ---------------------------------------------------------------------------

def start_assessment(mode: str = "initial") -> dict:
    """Begin an examiner conversation. mode: initial | levelup."""
    with _LOCK:
        state = load_state()
        target = None
        if mode == "levelup":
            cl = state.get("checklist") or {}
            items = cl.get("items") or []
            if not items or not all(i.get("status") == "done" for i in items):
                return {"error": "checklist not complete — finish and defend all 10 items first"}
            target = cl.get("targetLevel")
        opening = _opening_question(state, mode, target)
        ladders = {}
        hist = state.get("history") or []
        prev = (hist[-1].get("ladders") or {}) if hist else {}
        for name in LADDERS:
            start_rung = 0
            if mode == "levelup":
                start_rung = max(0, int((prev.get(name) or {}).get("rung", 0) or 0) - 1)
            ladders[name] = {"rung": start_rung, "misses": 0}
        state["assessment"] = {
            "mode": mode,
            "targetLevel": target,
            "startedAt": time.time(),
            "messages": [{"role": "examiner", "text": opening}],
            "ladders": ladders,
            "pendingLadder": None,
        }
        save_state(state)
        return {"ok": True, "assessment": state["assessment"]}


def _opening_question(state: dict, mode: str, target: Optional[int]) -> str:
    if mode == "levelup" and target:
        key = LEVEL_UP_KEYS.get(target, "")
        instructions = (
            _EXAMINER_PERSONA +
            f"\n\nThis is a LEVEL-UP EXAM: the builder claims they are now "
            f"ready for level {target}. The bar for that level: {key} "
            f"Open the exam with one pointed question that goes straight at "
            f"the core requirement of level {target}."
        )
        payload = ("Their track record so far (JSON): "
                   + json.dumps({"level": state.get("level"),
                                 "history": state.get("history", [])[-3:],
                                 "checklist": state.get("checklist")}))
    else:
        instructions = (
            _EXAMINER_PERSONA +
            "\n\nOpen a fresh placement interview. Ask one opening question "
            "that gets them talking concretely about what they are building "
            "and why."
        )
        payload = "New builder, no history. Ask the opening question."
    try:
        parsed = _structured(instructions, payload,
                             {"type": "object",
                              "properties": {"question": {"type": "string"}},
                              "required": ["question"]},
                             temperature=0.6)
        q = (parsed.get("question") or "").strip()
        if q:
            return q
    except Exception:
        pass
    # Deterministic fallback so the page always works.
    if mode == "levelup" and target:
        return (f"You claim you're ready for level {target}. Convince me: "
                f"what changed, concretely, since your last assessment?")
    return ("Let's find your level. Tell me what you're building with AI "
            "right now — and, more importantly, WHY that and not something "
            "else.")


def answer_assessment(text: str) -> dict:
    """Record the builder's answer; examiner either asks the next challenge
    or delivers a verdict."""
    text = (text or "").strip()
    if not text:
        return {"error": "empty answer"}
    with _LOCK:
        state = load_state()
        a = state.get("assessment")
        if not a:
            return {"error": "no assessment in progress"}
        a["messages"].append({"role": "builder", "text": text})
        n_answers = sum(1 for m in a["messages"] if m["role"] == "builder")

        force_verdict = n_answers >= MAX_QUESTIONS
        allow_verdict = n_answers >= MIN_QUESTIONS
        mode = a.get("mode", "initial")
        target = a.get("targetLevel")

        # Deterministic skill ladders: does a rung fire this turn?
        ladders = a.setdefault("ladders", {n: {"rung": 0, "misses": 0}
                                           for n in LADDERS})
        pending = a.get("pendingLadder")
        ask_name = None
        retrying = False
        retry = a.pop("retryLadder", None)
        if not force_verdict and retry:
            ask_name = retry
            retrying = True
        elif not force_verdict:
            cand = _LADDER_TURNS.get(n_answers)
            if cand:
                st_l = ladders.setdefault(cand, {"rung": 0, "misses": 0})
                if (st_l["misses"] < LADDER_MAX_MISSES
                        and st_l["rung"] < len(LADDERS[cand])):
                    ask_name = cand

        instructions = _EXAMINER_PERSONA + "\n\n"
        if pending:
            instructions += (
                f"The builder just answered a {pending}-ladder question. "
                "You MUST set ladderAnswerGood (true only if they "
                "genuinely know/do it; false for don't / don't know / "
                "dodge).\n"
            )
        if ask_name:
            q_text = LADDERS[ask_name][ladders[ask_name]["rung"]]
            if retrying:
                instructions += (
                    f"THIS TURN IS A {ask_name.upper()}-LADDER RETRY. They "
                    "may not have understood the question — ask the SAME "
                    "thing again but simpler and more concrete, with a "
                    "small example, reassuring them a rough guess is fine. "
                    f"The topic to retry: \"{q_text}\"\n"
                )
            else:
                instructions += (
                    f"THIS TURN IS A MANDATORY {ask_name.upper()}-LADDER TURN. "
                    "Your next question (action='question') MUST be exactly "
                    "this, minimally adapted to their context, ONE topic, "
                    "nothing else bundled in: "
                    f"\"{q_text}\"\n"
                )
        if mode == "levelup" and target:
            instructions += (
                f"LEVEL-UP EXAM for level {target}. Bar: "
                f"{LEVEL_UP_KEYS.get(target, '')} A verdict of level {target} "
                f"means they PASSED; any lower level means they stay where "
                f"they are. Be strict — do not grant level {target} unless "
                f"their answers concretely demonstrate it."
            )
        else:
            instructions += (
                "PLACEMENT INTERVIEW. Place them at the highest level their "
                "ANSWERS actually evidence — not what they merely claim. "
                "Levels 4-5 require you to have challenged their assumptions "
                "directly and seen the claim survive: an actual thesis "
                "sentence for 4, an actual specific domain forecast for 5. "
                "If they are genuinely there, grant it — being at a high "
                "level is possible, just not free."
            )
        instructions += (
            f"\n\nThey have answered {n_answers} question(s). "
            + ("You MUST now return action='verdict' with level, rationale, "
               "strengths, gaps." if force_verdict else
               ("You MAY return a verdict now if you are confident; "
                "otherwise ask the next challenge question." if allow_verdict
                else "Too early for a verdict — ask the next challenge "
                     "question (action='question').") )
        )
        try:
            parsed = _structured(instructions, _convo_text(a["messages"]),
                                 _QUESTION_SCHEMA, temperature=0.4)
        except Exception as exc:
            a["messages"].pop()  # let them retry the same answer
            save_state(state)
            return {"error": f"examiner unavailable: {exc}"}

        # grade the pending rung answer regardless of what comes next.
        # A failed FIRST attempt on a rung earns one deterministic retry
        # (maybe they didn't understand the question) before a miss counts.
        if pending:
            a["pendingLadder"] = None
            st_l = ladders.setdefault(pending, {"rung": 0, "misses": 0})
            if parsed.get("ladderAnswerGood") is True:
                st_l["rung"] = int(st_l.get("rung", 0)) + 1
                st_l["retried"] = False
            elif not st_l.get("retried"):
                st_l["retried"] = True
                a["retryLadder"] = pending
            else:
                st_l["misses"] = int(st_l.get("misses", 0)) + 1
                st_l["retried"] = False

        if parsed.get("action") == "question" and not force_verdict:
            q = (parsed.get("question") or "").strip() or \
                "Go deeper — give me the specifics behind that."
            if ask_name:
                a["pendingLadder"] = ask_name
            a["messages"].append({"role": "examiner", "text": q})
            save_state(state)
            return {"ok": True, "action": "question", "assessment": a}

        # Verdict
        level = parsed.get("level")
        if not isinstance(level, int) or not 0 <= level <= 5:
            level = 0
        if mode == "levelup" and target:
            passed = level >= target
            level = target if passed else state.get("level", 1)
        rationale = (parsed.get("rationale") or "").strip()
        verdict = {
            "level": level,
            "rationale": rationale,
            "strengths": parsed.get("strengths") or [],
            "gaps": parsed.get("gaps") or [],
            "securityNotes": (parsed.get("securityNotes") or "").strip(),
            "aiNotes": (parsed.get("aiNotes") or "").strip(),
            "codingNotes": (parsed.get("codingNotes") or "").strip(),
            "ladders": {n: dict(v) for n, v in
                        (a.get("ladders") or {}).items()},
            "mode": mode,
            "at": time.time(),
            # Full interview transcript — the mentee's answers carry real
            # business facts other plugins (the Roadmap Coach) mine so the
            # user never has to repeat themselves.
            "transcript": list(a["messages"]),
        }
        state["history"].append(verdict)
        state["assessment"] = None
        prev = state.get("level", 0)
        first = not state.get("badges")
        if level > prev or first:
            state["level"] = level
            _award_badge(state, level, rationale)
        if state["level"] >= 5:
            state["checklist"] = None
        elif level > prev or prev == 0 or not (state.get("checklist") or {}).get("items"):
            # New level (or first placement): the prescription is generated
            # in the BACKGROUND (auto-prescribe on the next state read) so
            # the verdict lands immediately instead of after a second long
            # LLM call. A failed level-up keeps the existing checklist.
            state["checklist"] = None
        save_state(state)
        return {"ok": True, "action": "verdict", "verdict": verdict,
                "state": public_state(state)}


def _award_badge(state: dict, level: int, rationale: str) -> None:
    if any(b["level"] == level for b in state["badges"]):
        return
    lv = level_info(level)
    state["badges"].append({
        "level": level,
        "name": lv["name"],
        "emoji": lv["emoji"],
        "earnedAt": time.time(),
        "rationale": rationale[:400],
    })


def _build_checklist(state: dict) -> dict:
    target = state["level"] + 1
    key = LEVEL_UP_KEYS.get(target, "")
    lv = level_info(target)
    last = state["history"][-1] if state.get("history") else {}
    instructions = (
        _EXAMINER_PERSONA +
        f"\n\nWrite the PRESCRIPTION: exactly {CHECKLIST_SIZE} concrete, "
        f"verifiable actions that take THIS builder from level "
        f"{state['level']} to level {target} ({lv['name']}). The core key: "
        f"{key} Each item must be a real-world action with observable "
        f"output (not 'reflect on X'), tailored to their situation from the "
        f"interview. 'proof' = one line stating what evidence would prove "
        f"the item was truly done. Order them as a progression. 2-3 of the "
        f"10 must be SECURITY items fitting this level's security theme — "
        f"{lv.get('security', '')} — woven in naturally as concrete actions, "
        f"not lectures. CALIBRATE those security items to the builder's "
        f"ASSESSED awareness (securityAssessment in the payload): close "
        f"their actual gaps first — if the basics are missing, prescribe "
        f"the basics regardless of business level — then stretch one step "
        f"harder; never prescribe what they demonstrably already do. "
        f"Calibrate the WHOLE list's technical depth to their assessed AI "
        f"understanding (aiAssessment) and coding ability "
        f"(codingAssessment): meet them where they are, stretch one step. "
        f"Keep the total at exactly {CHECKLIST_SIZE}: "
        f"consolidate related business actions into combined items where "
        f"needed so no business content is dropped to make room. "
        f"For EVERY item also write: 'advice' — 3-5 sentences of concrete "
        f"how-to coaching in second person (the method, the pitfalls, what "
        f"good looks like) so the builder can actually execute it, not just "
        f"be tested on it; and 'references' — 2-3 named real resources that "
        f"genuinely help with this item (books, well-known essays/talks, "
        f"frameworks, tools, or communities), each with a clause on why it "
        f"helps. Name real, widely-known resources only; if unsure one "
        f"exists, give a search phrase instead. NEVER invent URLs — names "
        f"and search phrases only."
    )
    payload = json.dumps({
        "verdict": {k: last.get(k) for k in ("level", "rationale",
                                             "strengths", "gaps")},
        "securityAssessment": last.get("securityNotes", ""),
        "aiAssessment": last.get("aiNotes", ""),
        "codingAssessment": last.get("codingNotes", ""),
        "ladderResults": last.get("ladders", {}),
        "recentInterview": state.get("history", [])[-1:],
    })
    parsed = _structured(instructions, payload, _CHECKLIST_SCHEMA,
                         temperature=0.5)
    items = []
    for i, it in enumerate((parsed.get("items") or [])[:CHECKLIST_SIZE]):
        items.append({
            "id": f"L{target}-{i + 1}",
            "text": (it.get("text") or "").strip(),
            "proof": (it.get("proof") or "").strip(),
            "advice": (it.get("advice") or "").strip(),
            "references": [str(r).strip() for r in (it.get("references") or [])
                           if str(r).strip()],
            "status": "open",          # open | challenged | done
            "evidence": "",
            "challenge": "",
            "attempts": 0,
        })
    if len(items) < CHECKLIST_SIZE:
        raise RuntimeError("checklist generation came back short")
    return {"targetLevel": target, "items": items,
            "createdAt": time.time()}


# ---------------------------------------------------------------------------
# Checklist verification flow
# ---------------------------------------------------------------------------

def attempt_item(item_id: str, evidence: str) -> dict:
    """Builder claims an item is done: examiner issues one challenge."""
    evidence = (evidence or "").strip()
    if not evidence:
        return {"error": "describe what you actually did first"}
    with _LOCK:
        state = load_state()
        item = _find_item(state, item_id)
        if item is None:
            return {"error": f"unknown item: {item_id}"}
        if item["status"] == "done":
            return {"error": "already verified"}
        instructions = (
            _EXAMINER_PERSONA +
            "\n\nA builder claims they completed a checklist item. Issue ONE "
            "pointed challenge question that someone who actually did it "
            "could answer easily and a bluffer could not. Target the proof "
            "criterion. Under 50 words."
        )
        payload = json.dumps({"item": item["text"], "proof": item["proof"],
                              "their_evidence": evidence})
        try:
            parsed = _structured(instructions, payload, _CHALLENGE_SCHEMA,
                                 temperature=0.5)
        except Exception as exc:
            return {"error": f"examiner unavailable: {exc}"}
        item["evidence"] = evidence
        item["challenge"] = (parsed.get("challenge") or "").strip() or \
            "Walk me through exactly how you did it — step by step, with specifics."
        item["status"] = "challenged"
        save_state(state)
        return {"ok": True, "item": item}


def defend_item(item_id: str, answer: str) -> dict:
    """Builder answers the challenge: examiner verifies or rejects."""
    answer = (answer or "").strip()
    if not answer:
        return {"error": "empty answer"}
    with _LOCK:
        state = load_state()
        item = _find_item(state, item_id)
        if item is None:
            return {"error": f"unknown item: {item_id}"}
        if item["status"] != "challenged":
            return {"error": "no challenge pending for this item"}
        instructions = (
            _EXAMINER_PERSONA +
            "\n\nVerdict time on one checklist item. passed=true ONLY if the "
            "evidence plus their answer to your challenge convincingly shows "
            "the item was really done to the proof criterion. Vague, "
            "hypothetical, or evasive answers fail. Be fair: concrete, "
            "specific, checkable answers pass. rationale: 1-2 sentences, "
            "spoken directly to the builder."
        )
        payload = json.dumps({"item": item["text"], "proof": item["proof"],
                              "their_evidence": item["evidence"],
                              "your_challenge": item["challenge"],
                              "their_answer": answer})
        try:
            parsed = _structured(instructions, payload, _ITEM_VERDICT_SCHEMA,
                                 temperature=0.2)
        except Exception as exc:
            return {"error": f"examiner unavailable: {exc}"}
        item["attempts"] = int(item.get("attempts", 0)) + 1
        verdict_rationale = (parsed.get("rationale") or "").strip()
        if parsed.get("passed"):
            item["status"] = "done"
        else:
            item["status"] = "open"
            item["challenge"] = ""
        save_state(state)
        cl = state.get("checklist") or {}
        all_done = bool(cl.get("items")) and \
            all(i["status"] == "done" for i in cl["items"])
        return {"ok": True, "passed": bool(parsed.get("passed")),
                "rationale": verdict_rationale, "item": item,
                "checklistComplete": all_done}


_ENSURE_FLAG_LOCK = threading.RLock()
_ensure_running = False
_ASYNC_ENSURE = True   # tests set False to run generation inline


def _checklist_missing(state: dict) -> bool:
    cl = state.get("checklist")
    assessed = bool(state.get("history"))
    return (assessed and 0 <= state.get("level", 0) <= 4
            and not (cl and cl.get("items")))


def kick_ensure_checklist() -> bool:
    """Fire-and-forget generation so a badge is NEVER shown without a
    prescription. Single-flight: concurrent kicks are ignored."""
    global _ensure_running
    with _ENSURE_FLAG_LOCK:
        if _ensure_running:
            return False
        _ensure_running = True

    def _run():
        global _ensure_running
        try:
            ensure_checklist()
        finally:
            with _ENSURE_FLAG_LOCK:
                _ensure_running = False

    if _ASYNC_ENSURE:
        threading.Thread(target=_run, daemon=True).start()
    else:
        _run()
    return True


def ensure_checklist() -> dict:
    """Generate the prescription when a leveled builder has none. The LLM
    call runs OUTSIDE the state lock so the page stays responsive during
    the ~30-60s generation."""
    with _LOCK:
        state = load_state()
        level = state.get("level", 0)
        if not state.get("history") or not 0 <= level <= 4:
            return {"error": "no assessed level between 0 and 4 — nothing to prescribe"}
        cl = state.get("checklist")
        if cl and cl.get("items"):
            return {"ok": True, "already": True}
        if not state.get("history"):
            state["history"] = [{"level": level, "rationale": "", "mode": "initial",
                                 "strengths": [], "gaps": [], "at": time.time()}]
            save_state(state)
        snapshot = json.loads(json.dumps(state))
    try:
        checklist = _build_checklist(snapshot)
    except Exception as exc:
        return {"error": f"examiner unavailable: {exc}"}
    with _LOCK:
        state = load_state()
        cl = state.get("checklist")
        if cl and cl.get("items"):
            return {"ok": True, "already": True}
        if state.get("level") != level:
            return {"error": "level changed during generation — discarded"}
        state["checklist"] = checklist
        save_state(state)
    return {"ok": True}


def redo_item(item_id: str) -> dict:
    """Remove a completed item's check mark so the builder can redo it.
    The next completion goes through the full attempt/challenge/defend
    grill again; attempts history is preserved."""
    with _LOCK:
        state = load_state()
        item = _find_item(state, item_id)
        if item is None:
            return {"error": f"unknown item: {item_id}"}
        if item["status"] != "done":
            return {"error": "item is not completed"}
        item["status"] = "open"
        item["evidence"] = ""
        item["challenge"] = ""
        save_state(state)
        return {"ok": True, "item": item}


def reset_all() -> dict:
    """Wipe everything — level, badges, checklist, history, any active
    assessment — back to the factory default. save_state re-syncs the
    ambient USER.md profile to the 'Not yet assessed' entry."""
    with _LOCK:
        state = _default_state()
        save_state(state)
        return {"ok": True}


def _find_item(state: dict, item_id: str) -> Optional[dict]:
    cl = state.get("checklist") or {}
    for it in cl.get("items") or []:
        if it.get("id") == item_id:
            return it
    return None


# ---------------------------------------------------------------------------
# Public state
# ---------------------------------------------------------------------------

def public_state(state: Optional[dict] = None) -> dict:
    # Only a FRESH read may kick generation: snapshot renders (e.g. the
    # verdict return path, which holds the state lock) must never start
    # work — the page's next poll does the kicking.
    may_kick = state is None
    state = state or load_state()
    generating = False
    if _checklist_missing(state):
        if may_kick:
            kick_ensure_checklist()
        generating = True
    cl = state.get("checklist")
    return {
        "level": state.get("level", 0),
        "levels": [dict({k: lv[k] for k in ("level", "name", "emoji",
                                            "tagline", "summary")},
                        summary=lv["summary"] + " Security at this level: " +
                                lv["security"])
                   for lv in [level_info(0), *LEVELS]],
        "assessed": bool(state.get("history")),
        "badges": state.get("badges", []),
        "assessment": state.get("assessment"),
        "checklist": cl,
        "checklistComplete": bool(cl and cl.get("items") and
                                  all(i["status"] == "done"
                                      for i in cl["items"])),
        "checklistGenerating": generating,
        "history": state.get("history", [])[-5:],
    }
