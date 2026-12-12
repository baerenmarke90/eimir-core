"""Every sample text the demo seeds has an English line in the demo client's table.

The public demo stores its sample content in German. For visitors with an
English interface the Web client shows it from
``web/src/i18n/locales/demoSampleContent.en.json`` (docs/DEMO-SPACE.md,
"Sample content in English"). This test reads the seed modules as source, so a
new or changed sample text fails here until it has a translation.
"""

from __future__ import annotations

import ast
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SEED_MODULES = ROOT / "backend/src/eimir/demo"
TABLE = ROOT / "web/src/i18n/locales/demoSampleContent.en.json"

# Names, a product and a quantity that read the same in both languages, plus
# the one zone name a seed module needs.
SAME_IN_BOTH_LANGUAGES = {
    "Lea Sommer",
    "Alex Winter",
    "Mara",
    "Jule",
    "Noah",
    "Porta Nigra",
    "Parmesan",
    "500 g",
    "Europe/Berlin",
}

# Modules of the package that hold no stored text: the asset manifest reader,
# the identity table and the reset job. Every other module is scanned, so a new
# seed module is covered without a change here.
WITHOUT_SAMPLE_TEXT = {"assets.py", "models.py", "reset.py"}

# Sample texts the plugin seeds through ``seed_demo``; its modules are not part
# of this repository, so the seed scan cannot see them.
PLUGIN_SAMPLE_TEXTS = {"Unser nächster freier Samstag"}

# Keys, asset names, addresses, enum values and exported names: lower-case
# words joined by separators, upper-case constants, camelCase and PascalCase.
_IDENTIFIER = re.compile(
    r"[a-z0-9]+(?:[-_.:/@][a-z0-9]+)*"
    r"|[A-Z0-9]+(?:[-_][A-Z0-9]+)*"
    r"|[a-z]+(?:[A-Z][a-z0-9]+)+"
    r"|(?:[A-Z][a-z0-9]+){2,}"
)


def _is_docstring_or_bare_text(node: ast.AST, parent: ast.AST | None) -> bool:
    return isinstance(parent, ast.Expr)


def _inside(node: ast.AST, parents: dict[ast.AST, ast.AST], kind: type) -> bool:
    current = parents.get(node)
    while current is not None and not isinstance(current, ast.stmt):
        if isinstance(current, kind):
            return True
        current = parents.get(current)
    return isinstance(current, kind)


def _seeded_texts() -> dict[str, str]:
    """Each candidate sample text with the first place that uses it."""
    found: dict[str, str] = {}
    for module in sorted(SEED_MODULES.glob("*.py")):
        if module.name in WITHOUT_SAMPLE_TEXT:
            continue
        tree = ast.parse(module.read_text(encoding="utf-8"))
        parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
        for node in ast.walk(tree):
            if not isinstance(node, ast.Constant) or not isinstance(node.value, str):
                continue
            text = node.value
            if not any(character.isalpha() for character in text):
                continue
            if _is_docstring_or_bare_text(node, parents.get(node)):
                continue
            # Refusals and invariant failures are diagnostics, and an f-string
            # fragment is never a whole stored text.
            if _inside(node, parents, ast.Raise) or _inside(node, parents, ast.JoinedStr):
                continue
            if _IDENTIFIER.fullmatch(text) or text in SAME_IN_BOTH_LANGUAGES:
                continue
            found.setdefault(text, f"{module.name}:{node.lineno}")
    return found


def _table() -> dict[str, str]:
    return json.loads(TABLE.read_text(encoding="utf-8"))


def test_every_seeded_sample_text_has_an_english_line() -> None:
    table = _table()
    missing = {text: place for text, place in _seeded_texts().items() if text not in table}
    assert not missing, (
        "Add these demo sample texts to web/src/i18n/locales/demoSampleContent.en.json, "
        f"or list a text that reads the same in English in SAME_IN_BOTH_LANGUAGES: {missing}"
    )


def test_the_table_holds_no_line_for_a_text_the_demo_no_longer_seeds() -> None:
    stale = set(_table()) - set(_seeded_texts()) - PLUGIN_SAMPLE_TEXTS
    assert not stale, f"Remove these lines; no seed module uses them: {sorted(stale)}"


def test_each_english_line_is_distinct_and_differs_from_its_source() -> None:
    table = _table()
    # The client maps an unchanged English text back to its stored text when a
    # visitor saves, which needs one source per English line.
    repeated = [line for line, count in Counter(table.values()).items() if count > 1]
    assert not repeated, f"Two sample texts share an English line: {repeated}"
    assert all(line.strip() and line != source for source, line in table.items())
    assert not set(table.values()) & set(table), "An English line equals another sample text."
