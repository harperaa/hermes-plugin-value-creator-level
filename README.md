# Value Creator Level

> Aligned with the mentoring of **Dr. Allen Harper, AI Cyber Value Creator** — join the community at [AI Cyber Value Creators on Skool](https://www.skool.com/ai-cyber-value-creators).


A gamified assessment plugin for [hermes-agent](https://github.com/NousResearch/hermes-agent):
find out which of the five **Levels of AI Building** you're actually at — and
level up through verified prescriptions.

The framework (from "You're Competing Wrong in AI"):

| Level | Badge | Who you are |
|---|---|---|
| 1 | 🔥 The Spark | Passionate about the idea — and only the idea |
| 2 | 👂 The Listener | Lets real customers reshape the idea |
| 3 | 📡 The Amplifier | Understands distribution — and supercharges it with AI |
| 4 | 💎 The Thesis | A deeply-held, unfair thesis about the problem space |
| 5 | 🔮 The Oracle | Forecasts AI's trajectory in their specific domain |

## How it works

- **The Examiner** (your connected LLM, via hermes' host-owned plugin LLM
  facade — no extra API key) interviews you on the page: one challenge at a
  time, 4–8 rounds, building on your answers.
- **Skeptical at altitude**: claims of level 4–5 get challenged hard — the
  Examiner demands the actual thesis sentence, the actual 6–12 month domain
  forecast. If you're really there, you get it.
- **Badges**: each level earned unlocks its 3D badge.
- **The Prescription**: after every verdict you get a 10-item checklist for
  the next level, tailored to your interview. Claiming an item summons the
  Examiner again — one pointed challenge, then a pass/fail verdict. Only
  defended items count.
- **Level-up exam**: complete all 10 and the next level's exam unlocks.

## Install

```
hermes plugins install harperaa/hermes-plugin-value-creator-level
```

The page appears as **Your Level** (`/level`) in Hermes Desktop and the gateway
Webapp (`hermes webapp`) — enable it under Capabilities → Plugins — and, for the
legacy web dashboard (`hermes dashboard`), in the dashboard sidebar. Both front-ends
share the same backend (`dashboard/plugin_api.py`).
State lives in `$HERMES_HOME/value-creator-level/state.json`.

## License

MIT
