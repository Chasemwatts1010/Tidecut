"""Every score-reason template the server can send must be in the app's English text, so it gets translated."""

import ast
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _strings(node, env):
    """All the strings an expression can be, with names taken from env (each name: its possible values)."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name):
        return set(env[node.id])
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return {a + b for a in _strings(node.left, env) for b in _strings(node.right, env)}
    if isinstance(node, ast.JoinedStr):
        raise AssertionError("reason templates must not be f-strings")
    raise AssertionError(f"can't read a reason template: {ast.dump(node)}")


def server_templates() -> set[str]:
    src = (ROOT / "tidecut" / "scoring.py").read_text()
    tree = ast.parse(src)
    env = {"mult": [", {{multiple_x}}x this beach's typical {{median_ft}}", ""]}
    out = {"Nothing stands out: an ordinary low tide.", "(Raw score {{raw}} capped to {{score}}.)"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "Reason" and node.args:
            out |= _strings(node.args[0], env)
    return out


def test_every_reason_template_is_in_the_app():
    english = json.loads((ROOT / "app" / "src" / "lib" / "i18n" / "locales" / "en.json").read_text())
    templates = server_templates()
    assert len(templates) >= 18
    missing = sorted(t for t in templates if t not in english)
    assert not missing, "add these to app/src/lib/reasons.ts and run scripts/i18n.mjs:\n" + "\n".join(missing)


def test_every_alert_template_is_in_the_app():
    from tidecut.alert_text import TEMPLATES

    english = json.loads((ROOT / "app" / "src" / "lib" / "i18n" / "locales" / "en.json").read_text())
    missing = sorted(t for t in TEMPLATES if t not in english)
    assert not missing, "add these to app/src/lib/alertText.ts and run scripts/i18n.mjs:\n" + "\n".join(missing)


def test_alert_text_in_another_language_and_units():
    from datetime import datetime, timezone

    from tidecut.alert_text import WINDOW_BODY, Phrasebook

    book = Phrasebook("fr", "m", {
        WINDOW_BODY: "Score {{score}}/10. Meilleur créneau {{window}} (marée basse {{low}}, {{height}}).",
        "Saturday": "samedi",
    })
    at = datetime(2026, 12, 26, 15, 40, tzinfo=timezone.utc)
    assert book.day(at) == "samedi"
    assert book.clock(at) == "15:40"
    assert book.height(-1.0, 1) == "-0.3 m"
    assert book.t(WINDOW_BODY, score=9, window="samedi 14:40–16:40", low="15:40", height="-0.3 m") == \
        "Score 9/10. Meilleur créneau samedi 14:40–16:40 (marée basse 15:40, -0.3 m)."
    english = Phrasebook()
    assert (english.day(at), english.clock(at), english.height(-1.04)) == ("Sat", "3:40 PM", "-1.0 ft")
    # Untranslated text falls back to English.
    assert Phrasebook("de", None, {}).t("Storm surf at {{beach}}", beach="Vero") == "Storm surf at Vero"
