"""Engine state-machine tests — scripted mock examiner, no LLM required.

Covers the full assessment lifecycle: placement, badge award, checklist
generation, the attempt/challenge/defend grill, redo, level-up gating,
forced verdicts, and the USER.md ambient-profile mirror.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path
from unittest.mock import patch

import pytest

_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_ROOT))

import engine  # noqa: E402


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.setattr(engine, "_ASYNC_ENSURE", False)
    return tmp_path


@pytest.fixture()
def scripted():
    """Queue of parsed examiner responses consumed in order."""
    queue: list[dict] = []

    def fake(instructions, payload, schema, temperature=0.3):
        fake.calls.append((instructions, payload, schema))
        return queue.pop(0)

    fake.calls = []
    with patch.object(engine, "_structured", fake):
        yield queue, fake


def _ten_items(prefix="Do thing"):
    return {"items": [{"text": f"{prefix} {i}", "proof": f"Proof {i}",
                       "advice": "Concrete how-to guidance for this step, "
                                 "long enough to be substantive coaching.",
                       "references": ["'Traction' by Gabriel Weinberg",
                                      "Justin Welsh's LinkedIn OS"]}
                      for i in range(10)]}


def _drive_to_verdict(queue, level, n_questions=3):
    for i in range(n_questions):
        queue[:] = [{"action": "question", "question": f"Challenge {i + 2}?"}]
        r = engine.answer_assessment(f"answer {i + 1}")
        assert r["action"] == "question", r
    queue[:] = [
        {"action": "verdict", "level": level, "rationale": "Because.",
         "strengths": ["s"], "gaps": ["g"]},
    ]
    return engine.answer_assessment("final answer")


def _generate(queue, prefix="Do thing"):
    """Verdicts leave checklist=None; the next state read auto-prescribes
    (inline here via _ASYNC_ENSURE=False)."""
    queue[:] = [_ten_items(prefix)]
    return engine.public_state()


def test_placement_badge_checklist_profile(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "What are you building?"}]
    r = engine.start_assessment("initial")
    assert r["ok"] and r["assessment"]["messages"][0]["role"] == "examiner"

    r = _drive_to_verdict(queue, level=2)
    assert r["action"] == "verdict" and r["verdict"]["level"] == 2
    # verdict returns IMMEDIATELY — the prescription is generated on the
    # next state read, not inside the answer round trip
    assert engine.load_state()["checklist"] is None
    ps = _generate(queue)
    assert ps["checklistGenerating"] is True or ps["checklist"]

    st = engine.load_state()
    assert st["level"] == 2
    assert [b["level"] for b in st["badges"]] == [2]
    cl = st["checklist"]
    assert cl["targetLevel"] == 3 and len(cl["items"]) == 10
    assert all(i["advice"] and len(i["references"]) == 2 for i in cl["items"])

    profile = (home / "memories" / "USER.md").read_text()
    assert "Current level: 2 of 5" in profile
    assert "Progress 0/10" in profile


def test_min_question_gate_in_prompt(home, scripted):
    queue, fake = scripted
    queue[:] = [{"question": "Q"}]
    engine.start_assessment("initial")
    queue[:] = [{"action": "question", "question": "Next?"}]
    engine.answer_assessment("a1")
    assert "Too early for a verdict" in fake.calls[-1][0]


def test_grill_fail_then_pass_and_redo(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "Q"}]
    engine.start_assessment("initial")
    _drive_to_verdict(queue, level=2)
    _generate(queue)

    item_id = engine.load_state()["checklist"]["items"][0]["id"]
    assert engine.attempt_item(item_id, "")["error"]

    queue[:] = [{"challenge": "Name the exact customer."}]
    r = engine.attempt_item(item_id, "I interviewed customers")
    assert r["ok"] and r["item"]["status"] == "challenged"

    queue[:] = [{"passed": False, "rationale": "Too vague."}]
    r = engine.defend_item(item_id, "uh, some people")
    assert not r["passed"] and r["item"]["status"] == "open"
    assert r["item"]["attempts"] == 1

    queue[:] = [{"challenge": "Which company?"}]
    engine.attempt_item(item_id, "Interviewed Jane Doe at Acme")
    queue[:] = [{"passed": True, "rationale": "Specific."}]
    r = engine.defend_item(item_id, "Acme Corp, Jane Doe, CTO, Tuesday")
    assert r["passed"] and r["item"]["status"] == "done"

    profile = (home / "memories" / "USER.md").read_text()
    assert "Progress 1/10" in profile

    # redo: uncheck, evidence cleared, attempts kept, profile resynced
    r = engine.redo_item(item_id)
    assert r["ok"] and r["item"]["status"] == "open"
    assert r["item"]["evidence"] == "" and r["item"]["attempts"] == 2
    assert "Progress 0/10" in (home / "memories" / "USER.md").read_text()
    assert engine.redo_item(item_id)["error"] == "item is not completed"


def test_levelup_gating_and_verdicts(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "Q"}]
    engine.start_assessment("initial")
    _drive_to_verdict(queue, level=2)
    _generate(queue)

    assert "not complete" in engine.start_assessment("levelup")["error"]

    st = engine.load_state()
    for it in st["checklist"]["items"]:
        it["status"] = "done"
    engine.save_state(st)

    # failed exam keeps the level
    queue[:] = [{"question": "Prove level 3."}]
    r = engine.start_assessment("levelup")
    assert r["ok"] and r["assessment"]["targetLevel"] == 3
    for i in range(3):
        queue[:] = [{"action": "question", "question": "More?"}]
        engine.answer_assessment(f"a{i}")
    queue[:] = [{"action": "verdict", "level": 2, "rationale": "Not yet."}]
    r = engine.answer_assessment("a4")
    assert r["verdict"]["level"] == 2 and engine.load_state()["level"] == 2
    # failed level-up keeps the existing (completed) checklist
    assert engine.load_state()["checklist"]["items"]

    # passed exam levels up, awards badge, prescribes the next checklist
    st = engine.load_state()
    for it in st["checklist"]["items"]:
        it["status"] = "done"
    engine.save_state(st)
    queue[:] = [{"question": "Prove level 3."}]
    engine.start_assessment("levelup")
    for i in range(3):
        queue[:] = [{"action": "question", "question": "More?"}]
        engine.answer_assessment(f"b{i}")
    queue[:] = [{"action": "verdict", "level": 3, "rationale": "Shown."}]
    engine.answer_assessment("b4")
    assert engine.load_state()["checklist"] is None  # regenerating for L4
    _generate(queue, "L4 step")
    st = engine.load_state()
    assert st["level"] == 3
    assert [b["level"] for b in st["badges"]] == [2, 3]
    assert st["checklist"]["targetLevel"] == 4


def test_max_questions_force_verdict(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "Q"}]
    engine.start_assessment("initial")
    for i in range(engine.MAX_QUESTIONS - 1):
        queue[:] = [{"action": "question", "question": "More?"}]
        engine.answer_assessment(f"c{i}")
    # examiner tries to keep asking — engine forces the verdict anyway
    queue[:] = [{"action": "question", "question": "One more?"}]
    r = engine.answer_assessment("final")
    assert r["action"] == "verdict"


def test_reset_all_wipes_state_and_profile(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "Q"}]
    engine.start_assessment("initial")
    _drive_to_verdict(queue, level=2)
    _generate(queue)

    st = engine.load_state()
    assert st["level"] == 2 and st["badges"] and st["checklist"]
    profile = (home / "memories" / "USER.md").read_text()
    assert "Current level: 2 of 5" in profile

    r = engine.reset_all()
    assert r == {"ok": True}

    st = engine.load_state()
    assert st == engine._default_state()
    assert st["level"] == 0
    assert st["badges"] == []
    assert st["checklist"] is None
    assert st["assessment"] is None
    assert st["history"] == []

    profile = (home / "memories" / "USER.md").read_text()
    assert "Not yet assessed" in profile
    assert "Current level" not in profile


def test_profile_preserves_other_entries(home, scripted):
    mem = home / "memories"
    mem.mkdir(parents=True)
    (mem / "USER.md").write_text("Allen prefers concise answers.\n")
    state = engine._default_state()
    state["level"] = 2
    state["badges"] = [{"level": 2, "name": "The Listener", "emoji": "👂",
                        "earnedAt": time.time(), "rationale": "r"}]
    engine.save_state(state)
    engine.save_state(state)  # twice: replace, never duplicate
    raw = (mem / "USER.md").read_text()
    assert "Allen prefers concise answers." in raw
    assert raw.count("Value Creator Level (auto-updated") == 1


def test_ensure_checklist_self_heals(home, scripted):
    queue, _ = scripted
    state = engine._default_state()
    state["level"] = 2
    state["badges"] = [{"level": 2, "name": "The Listener", "emoji": "👂",
                        "earnedAt": time.time(), "rationale": "r"}]
    state["history"] = [{"level": 2, "rationale": "r", "mode": "initial",
                         "strengths": [], "gaps": [], "at": time.time()}]
    engine.save_state(state)   # leveled, no checklist (stranded state)
    queue[:] = [_ten_items()]
    r = engine.ensure_checklist()
    assert r["ok"]
    st = engine.load_state()
    assert st["checklist"]["targetLevel"] == 3
    assert len(st["checklist"]["items"]) == 10
    # idempotent
    assert engine.ensure_checklist()["already"]
    # nothing to prescribe at level 0 / 5
    engine.save_state(engine._default_state())
    assert engine.ensure_checklist()["error"]


def test_public_state_auto_prescribes(home, scripted):
    queue, _ = scripted
    state = engine._default_state()
    state["level"] = 2
    state["badges"] = [{"level": 2, "name": "The Listener", "emoji": "👂",
                        "earnedAt": time.time(), "rationale": "r"}]
    state["history"] = [{"level": 2, "rationale": "r", "mode": "initial",
                         "strengths": [], "gaps": [], "at": time.time()}]
    engine.save_state(state)   # badge, no prescription
    queue[:] = [_ten_items()]
    ps = engine.public_state()
    assert ps["checklistGenerating"] is True   # this read kicked generation
    st = engine.load_state()
    assert st["checklist"] and len(st["checklist"]["items"]) == 10
    ps = engine.public_state()                 # next read: healed
    assert ps["checklistGenerating"] is False
    assert ps["checklist"]["targetLevel"] == 3


def test_verdict_persists_interview_transcript(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "What are you building?"}]
    engine.start_assessment("initial")
    _drive_to_verdict(queue, level=2)
    last = engine.load_state()["history"][-1]
    assert last["transcript"][0]["role"] == "examiner"
    assert any(m["role"] == "builder" and "answer 1" in m["text"]
               for m in last["transcript"])


def test_ladder_mechanics_deterministic(home, scripted):
    """Ladders fire on fixed turns, grade answers, and stop at 2 misses."""
    queue, fake = scripted
    queue[:] = [{"question": "What are you building?"}]
    engine.start_assessment("initial")

    # answer 1: business turn — no ladder directive
    queue[:] = [{"action": "question", "question": "biz?"}]
    engine.answer_assessment("a1")
    assert "MANDATORY" not in fake.calls[-1][0]

    # answer 2: AI rung 1 must be dictated verbatim
    queue[:] = [{"action": "question", "question": "What is an AI model doing?"}]
    engine.answer_assessment("a2")
    assert "MANDATORY AI-LADDER TURN" in fake.calls[-1][0]
    assert engine.LADDERS["ai"][0][:30] in fake.calls[-1][0]

    # answer 3: grades the AI answer (good) AND dictates security rung 1
    queue[:] = [{"action": "question", "question": "passwords?",
                 "ladderAnswerGood": True}]
    engine.answer_assessment("it predicts the next token based on training")
    ins = fake.calls[-1][0]
    assert "answered a ai-ladder question" in ins
    assert "MANDATORY SECURITY-LADDER TURN" in ins
    assert "keep track of your passwords" in ins
    st = engine.load_state()["assessment"]
    assert st["ladders"]["ai"]["rung"] == 1 and st["ladders"]["ai"]["misses"] == 0

    # answer 4: this call GRADES the security answer (false -> retry armed,
    # no miss yet) and its own instruction was the scheduled coding turn
    queue[:] = [{"action": "question", "question": "code?",
                 "ladderAnswerGood": False}]
    engine.answer_assessment("my dog's name for everything")
    st = engine.load_state()["assessment"]
    assert st["ladders"]["security"]["misses"] == 0
    assert st["ladders"]["security"]["retried"] is True
    assert "MANDATORY CODING-LADDER TURN" in fake.calls[-1][0]

    # answer 5: the security RETRY directive now appears; the coding answer
    # gets graded good here
    queue[:] = [{"action": "question", "question": "sec, simpler?",
                 "ladderAnswerGood": True}]
    engine.answer_assessment("a friend writes it")
    assert "SECURITY-LADDER RETRY" in fake.calls[-1][0]
    st = engine.load_state()["assessment"]
    assert st["ladders"]["coding"]["rung"] == 1

    # answer 6: the retry answer grades FALSE -> NOW the miss counts
    queue[:] = [{"action": "question", "question": "next?",
                 "ladderAnswerGood": False}]
    engine.answer_assessment("still just my dog's name")
    st = engine.load_state()["assessment"]
    assert st["ladders"]["security"]["misses"] == 1
    assert st["ladders"]["security"]["retried"] is False

    # verdict persists ladder results
    queue[:] = [{"action": "verdict", "level": 1, "rationale": "r",
                 "securityNotes": "s", "aiNotes": "a", "codingNotes": "c",
                 "ladderAnswerGood": False}]
    r = engine.answer_assessment("done")
    v = r["verdict"]
    assert v["ladders"]["security"]["misses"] == 1
    assert v["ladders"]["coding"]["rung"] == 1
    assert v["aiNotes"] == "a" and v["codingNotes"] == "c"


def test_level0_curious_verdict_and_prescription(home, scripted):
    queue, _ = scripted
    queue[:] = [{"question": "What are you building?"}]
    engine.start_assessment("initial")
    for i in range(4):
        queue[:] = [{"action": "question", "question": f"q{i}"}]
        engine.answer_assessment(f"I don't know {i}")
    queue[:] = [{"action": "verdict", "level": 0,
                 "rationale": "No idea yet and no basic AI understanding — "
                              "curious and ready to learn.",
                 "securityNotes": "none", "aiNotes": "floor", "codingNotes": "none"}]
    r = engine.answer_assessment("that's all")
    assert r["verdict"]["level"] == 0
    st = engine.load_state()
    assert st["level"] == 0
    assert st["badges"][0]["name"] == "Curious"
    assert st["badges"][0]["emoji"] == "💡"
    # assessed level 0 auto-prescribes the road to level 1
    queue[:] = [_ten_items("Find your idea")]
    ps = engine.public_state()
    st = engine.load_state()
    assert st["checklist"] and st["checklist"]["targetLevel"] == 1
    assert ps["assessed"] is True
    assert ps["levels"][0]["name"] == "Curious"
