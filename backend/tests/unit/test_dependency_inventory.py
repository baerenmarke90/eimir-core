"""The dependency inventory reads the Pro section only where the Pro project is (Decision 0019)."""

from __future__ import annotations

from pathlib import Path

from scripts.check_dependency_inventory import check_inventory

DOCUMENTATION = """\
# Dependencies

## Backend — Runtime

| Package | Version | Source | License |
|---|---|---|---|
| pydantic | 0.0.0 | PyPI | MIT |

## Backend — Pro plugin runtime (`backend/pro`)

| Package | Version | Source | License |
|---|---|---|---|
| pro-only-package | 1.0.0 | PyPI | MIT |

## Backend — Development

| Package | Version | Source | License |
|---|---|---|---|
| undeclared-development-package | 1.0.0 | PyPI | MIT |
"""


def _project(tmp_path: Path, dependencies: list[str]) -> Path:
    path = tmp_path / "pyproject.toml"
    listed = ", ".join(f'"{name}"' for name in dependencies)
    path.write_text(f'[project]\nname = "eimir"\ndependencies = [{listed}]\n', encoding="utf-8")
    return path


def _documentation(tmp_path: Path, text: str = DOCUMENTATION) -> Path:
    path = tmp_path / "DEPENDENCIES.md"
    path.write_text(text, encoding="utf-8")
    return path


def test_core_tree_does_not_expect_the_pro_rows(tmp_path: Path) -> None:
    errors = check_inventory(
        [_project(tmp_path, ["pydantic"])], _documentation(tmp_path), include_pro=False
    )

    assert not any(error.startswith("pro-only-package:") for error in errors)
    # Only the Pro section is left out; the sections after it are still read.
    assert (
        "undeclared-development-package: documented as a PyPI dependency but not declared directly"
        in errors
    )


def test_with_the_pro_project_the_pro_rows_are_checked(tmp_path: Path) -> None:
    errors = check_inventory([_project(tmp_path, ["pydantic"])], _documentation(tmp_path))

    assert "pro-only-package: documented as a PyPI dependency but not declared directly" in errors


def test_a_core_dependency_documented_only_as_pro_is_missing_in_core(tmp_path: Path) -> None:
    documentation = DOCUMENTATION.replace("| pydantic | 0.0.0 | PyPI | MIT |\n", "").replace(
        "| pro-only-package |", "| pydantic |"
    )

    errors = check_inventory(
        [_project(tmp_path, ["pydantic"])],
        _documentation(tmp_path, documentation),
        include_pro=False,
    )

    assert any(error.startswith("pydantic: missing from") for error in errors)
