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
        description="Current Value Creator Level state: level, badges, "
                    "checklist progress, recent verdicts.",
    )
