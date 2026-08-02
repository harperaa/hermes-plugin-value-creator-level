"""Value Creator Level — gamified AI-builder level assessment plugin."""
from __future__ import annotations


def register(ctx) -> None:
    from . import engine, schemas

    def value_level_status(args: dict, **kwargs) -> str:
        import json
        return json.dumps(engine.public_state(), indent=2)

    ctx.register_tool(
        name="value_level_status",
        toolset="value_creator_level",
        schema=schemas.VALUE_LEVEL_STATUS,
        handler=value_level_status,
        description="The user's Value Creator Level profile: current level "
                    "(1-5 'Levels of AI Building'), badges earned, and the "
                    "10-step prescription checklist toward the next level — "
                    "each remaining step with its how-to advice, references, "
                    "and verification status. Call this whenever the user "
                    "asks about their level, their remaining/next steps, how "
                    "to level up, or their builder progress/goals.",
    )
