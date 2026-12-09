"""Check the apple-app-site-association file of app.eimir.de against the iOS and Android apps.

The operator's proxy serves `deploy/app-links/app.eimir.de.apple-app-site-association.json`
at `https://app.eimir.de/.well-known/apple-app-site-association` (status 200, no
redirect, `Content-Type: application/json`). iOS opens a link in the app
(`applinks`) and lets an `ASWebAuthenticationSession` claim an HTTPS callback
(`webcredentials`) only for the app IDs listed there, and only when the app's
`com.apple.developer.associated-domains` entitlement names the same host.

An app ID is `<Apple Team ID>.de.eimir.app`. The versioned file keeps the
marked placeholder `PLACEHOLDER-APPLE-TEAM-ID` until the developer account
exists; a served placeholder matches no app, so iOS simply ignores the file.

Usage:
    python3 scripts/apple_app_site_association.py check [FILE]

`check` fails while the placeholder is still in the file, so it is the gate
before the operator serves the file. The unit tests accept the placeholder and
compare the linked paths with the Android App Links in `AndroidManifest.xml`.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ElementTree
from pathlib import Path
from typing import Any

BUNDLE_ID = "de.eimir.app"
HOST = "app.eimir.de"
PLACEHOLDER_TEAM_ID = "PLACEHOLDER-APPLE-TEAM-ID"
ROOT = Path(__file__).resolve().parents[1]
DEFAULT_FILE = ROOT / "deploy/app-links/app.eimir.de.apple-app-site-association.json"
ANDROID_MANIFEST = ROOT / "android/app/src/main/AndroidManifest.xml"
_TEAM_ID = re.compile(r"[A-Z0-9]{10}")
_ANDROID = "{http://schemas.android.com/apk/res/android}"


def app_ids(document: Any, allow_placeholder: bool = False) -> list[str]:
    """Validate the document and return the app IDs; every section names the same apps."""
    if not isinstance(document, dict):
        raise ValueError("apple-app-site-association must be a JSON object")
    details = document.get("applinks", {}).get("details")
    if not isinstance(details, list) or len(details) != 1 or not isinstance(details[0], dict):
        raise ValueError("applinks needs exactly one details entry")
    linked = details[0].get("appIDs")
    credentials = document.get("webcredentials", {}).get("apps")
    if not isinstance(linked, list) or not linked:
        raise ValueError("applinks lists no appIDs")
    if linked != credentials:
        raise ValueError("applinks and webcredentials must name the same apps")
    for app_id in linked:
        team, _, bundle = str(app_id).partition(".")
        if bundle != BUNDLE_ID:
            raise ValueError(f"app ID {app_id!r} is not for {BUNDLE_ID}")
        if team == PLACEHOLDER_TEAM_ID:
            if not allow_placeholder:
                raise ValueError(f"replace {PLACEHOLDER_TEAM_ID} with the Apple Team ID")
        elif not _TEAM_ID.fullmatch(team):
            raise ValueError(f"Team ID {team!r} is not 10 upper-case letters or digits")
    return linked


def linked_paths(document: Any) -> list[str]:
    """Return the path patterns that open in the app."""
    components = document["applinks"]["details"][0].get("components")
    if not isinstance(components, list) or not components:
        raise ValueError("applinks lists no components")
    paths: list[str] = []
    for component in components:
        if not isinstance(component, dict) or set(component) != {"/"}:
            raise ValueError("every component matches exactly one path ('/')")
        paths.append(component["/"])
    return paths


def android_app_link_paths(manifest: Path = ANDROID_MANIFEST) -> list[str]:
    """Return the verified HTTPS App Link paths of the Android app, in iOS pattern form."""
    paths: list[str] = []
    for intent in ElementTree.parse(manifest).iter("intent-filter"):
        if intent.get(f"{_ANDROID}autoVerify") != "true":
            continue
        for data in intent.iter("data"):
            if data.get(f"{_ANDROID}path"):
                paths.append(data.get(f"{_ANDROID}path"))
            elif data.get(f"{_ANDROID}pathPrefix"):
                paths.append(data.get(f"{_ANDROID}pathPrefix") + "*")
    return paths


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("check",))
    parser.add_argument("file", nargs="?", type=Path, default=DEFAULT_FILE)
    args = parser.parse_args(argv)
    try:
        document = json.loads(args.file.read_text(encoding="utf-8"))
        ids = app_ids(document)
        paths = linked_paths(document)
        print(f"{args.file.name}: {', '.join(ids)} with {len(paths)} linked path(s)")
    except (OSError, ValueError, KeyError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
