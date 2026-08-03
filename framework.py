"""The Levels of AI Building framework — the assessment rubric.

Distilled from the source video "You're Competing Wrong in AI (Do This
Instead)" (youtube lewY_0sJaWg). The examiner prompts quote this rubric
verbatim; badges and level-up keys mirror the video's own progression keys.
"""
from __future__ import annotations

FRAMEWORK_TITLE = "The Levels of AI Building"

LEVELS: list[dict] = [
    {
        "level": 1,
        "name": "The Spark",
        "emoji": "🔥",
        "tagline": "Passionate about the idea — and only the idea",
        "summary": (
            "In love with what AI can do and with one particular idea. No "
            "go-to-market thinking, no wider problem-space view, no thesis. "
            "Rolling the dice: a few hit, most are easily discouraged after "
            "launch."
        ),
        "signals": [
            "Talks only about the idea and the AI that powers it",
            "No go-to-market plan or distribution thinking",
            "No view of the wider problem space or a guiding thesis",
            "Surprised/destabilized when labs ship overlapping features",
        ],
        "security": (
            "Security basics, non-negotiable even now: a password manager "
            "with unique passwords, MFA on email/GitHub/cloud, and never "
            "pasting secrets into prompts, code, or public repos."
        ),
    },
    {
        "level": 2,
        "name": "The Listener",
        "emoji": "👂",
        "tagline": "Lets real customers reshape the idea",
        "summary": (
            "Same passion, plus openness: the idea shifts as they wrestle "
            "with a real problem space and real customers. Talks to actual "
            "customers and adjusts. This is where profitable five- and "
            "six-figure side gigs start."
        ),
        "signals": [
            "Has interviewed or sold to identifiable, real customers",
            "Idea has visibly changed based on customer feedback",
            "Still no broader market thesis or long-term AI view",
            "Knows AI helps them build, and their customers want AI",
        ],
        "security": (
            "You now hold real customer data: collect only what you need, "
            "keep it out of shared docs and prompts, use least-privilege "
            "accounts — one breach kills early-customer trust for good."
        ),
    },
    {
        "level": 3,
        "name": "The Amplifier",
        "emoji": "📡",
        "tagline": "Understands distribution — and supercharges it with AI",
        "summary": (
            "Classic entrepreneurship: go-to-market, distribution, telling "
            "the story. Plus the new AI move: using AI itself to supercharge "
            "distribution — AI outbound with custom messaging, voice-model "
            "calls, AI-driven content channels. AI runs across every business "
            "function, not just the product."
        ),
        "signals": [
            "Named distribution channels and a working GTM motion",
            "Uses AI concretely in outbound/content/story-telling",
            "Can explain how customers actually find and buy the product",
            "AI leveraged across functions, not only in the product",
        ],
        "security": (
            "Automation multiplies exposure: scoped and rotated API keys "
            "for every integration, SPF/DKIM/DMARC on outbound domains, and "
            "phishing awareness — attackers target the tools you scale with."
        ),
    },
    {
        "level": 4,
        "name": "The Thesis",
        "emoji": "💎",
        "tagline": "A deeply-held, unfair thesis about the problem space",
        "summary": (
            "Deep, marinated understanding of the problem space and a thesis "
            "unique to them for attacking it — one that does NOT change with "
            "each news drop. The AI-specific part: an AI-based thesis that is "
            "genuinely disruptive (like 'voice is the next paradigm for "
            "computing'), from which every product detail follows. This is "
            "where venture-scale valuations start."
        ),
        "signals": [
            "Can state a deeply uncomfortable but strongly held conviction",
            "Thesis is stable — lab news does not change the strategy",
            "Product details visibly derive from the thesis",
            "Years (or equivalent depth) marinating in the problem space",
        ],
        "security": (
            "Security becomes product: threat-model what you ship, treat "
            "AI vendors as supply chain risk, and hold the compliance "
            "posture (SOC2-style hygiene) your ICP will ask about."
        ),
    },
    {
        "level": 5,
        "name": "The Oracle",
        "emoji": "🔮",
        "tagline": "Forecasts AI's trajectory in their specific domain",
        "summary": (
            "Rare and AI-unique. Understands not just today's AI but the "
            "trend and trajectory in their space specifically — where agentic "
            "tool use, long-running sessions, and context are going — and "
            "builds NOW for capabilities that land in 6–12 months, so they're "
            "first through the door. Not straight-line extrapolation from "
            "general news: unique, domain-specific foresight. This is how "
            "generational businesses get built."
        ),
        "signals": [
            "Specific, falsifiable 6–12 month capability forecast for their domain",
            "Building today for capabilities that don't quite work yet",
            "Deep fluency in what businesses can/can't do with AI right now",
            "Domain knowledge deeper than any lab will ever have",
        ],
        "security": (
            "Forecast the threats too: prompt injection and agent abuse, "
            "data/model poisoning, the AI attack surface emerging in your "
            "domain — security foresight is part of the unfair advantage."
        ),
    },
]

# The video's explicit keys for moving up a level.
LEVEL_UP_KEYS: dict[int, str] = {
    1: "Start building with AI — get your hands dirty on the idea.",
    2: "Deeply know your customer and LISTEN: real conversations, and let "
       "the idea change because of them.",
    3: "Think go-to-market and distribution — how you reach the market at "
       "scale, and how AI supercharges that storytelling.",
    4: "Develop an unfair thesis on your space (this jump is a chasm): your "
       "core insight, a deeply uncomfortable but strongly held conviction.",
    5: "Deeply, passionately understand how AI is affecting your domain so "
       "you can accurately and SPECIFICALLY forecast AI's impact there — "
       "then build for what lands in 6–12 months.",
}


def rubric_text() -> str:
    """The rubric serialized for examiner prompts."""
    parts = [FRAMEWORK_TITLE, ""]
    for lv in LEVELS:
        parts.append(f"LEVEL {lv['level']} — {lv['name']} ({lv['tagline']})")
        parts.append(lv["summary"])
        parts.append("Signals: " + "; ".join(lv["signals"]))
        parts.append("Security awareness at this level: " + lv["security"])
        parts.append("")
    parts.append("Level-up keys:")
    for n, key in LEVEL_UP_KEYS.items():
        parts.append(f"  to reach level {n}: {key}")
    return "\n".join(parts)
