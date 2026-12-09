#!/usr/bin/env python3
"""Contract tests for the app.eimir.de apple-app-site-association file and the iOS entitlements."""

from __future__ import annotations

import copy
import io
import json
import plistlib
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from scripts.apple_app_site_association import (
    DEFAULT_FILE,
    HOST,
    PLACEHOLDER_TEAM_ID,
    ROOT,
    TEAM_ID,
    android_app_link_paths,
    app_ids,
    linked_paths,
    main,
)

ENTITLEMENTS = ROOT / "ios/App/App/App.entitlements"
INFO_PLIST = ROOT / "ios/App/App/Info.plist"


def committed() -> dict:
    return json.loads(DEFAULT_FILE.read_text(encoding="utf-8"))


def with_team(document: dict, team: str) -> dict:
    changed = copy.deepcopy(document)
    app = f"{team}.de.eimir.app"
    changed["applinks"]["details"][0]["appIDs"] = [app]
    changed["webcredentials"]["apps"] = [app]
    return changed


class DocumentTests(unittest.TestCase):
    def test_committed_file_names_eimirs_app(self) -> None:
        self.assertEqual(app_ids(committed()), [f"{TEAM_ID}.de.eimir.app"])

    def test_placeholder_is_rejected_for_serving(self) -> None:
        placeholder = with_team(committed(), PLACEHOLDER_TEAM_ID)
        self.assertEqual(app_ids(placeholder, allow_placeholder=True), [f"{PLACEHOLDER_TEAM_ID}.de.eimir.app"])
        with self.assertRaisesRegex(ValueError, "Apple Team ID"):
            app_ids(placeholder)

    def test_real_team_id_is_accepted(self) -> None:
        self.assertEqual(app_ids(with_team(committed(), "ABCDE12345")), ["ABCDE12345.de.eimir.app"])

    def test_malformed_team_id_and_foreign_bundle_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "10 upper-case"):
            app_ids(with_team(committed(), "abcde12345"))
        document = with_team(committed(), "ABCDE12345")
        document["applinks"]["details"][0]["appIDs"] = ["ABCDE12345.org.example.other"]
        document["webcredentials"]["apps"] = ["ABCDE12345.org.example.other"]
        with self.assertRaisesRegex(ValueError, "not for de.eimir.app"):
            app_ids(document)

    def test_sections_must_name_the_same_apps(self) -> None:
        document = with_team(committed(), "ABCDE12345")
        document["webcredentials"]["apps"] = ["ZZZZZ99999.de.eimir.app"]
        with self.assertRaisesRegex(ValueError, "same apps"):
            app_ids(document)

    def test_linked_paths_equal_the_android_app_links(self) -> None:
        # One set of entry links for both apps: a path that opens the Android app
        # but not the iOS app (or the reverse) would split identity flows.
        self.assertEqual(sorted(linked_paths(committed())), sorted(android_app_link_paths()))
        self.assertIn("/auth/oidc/*", linked_paths(committed()))

    def test_check_command_passes_on_the_committed_file_and_fails_on_placeholder(self) -> None:
        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(main(["check"]), 0)
        self.assertIn(f"{TEAM_ID}.de.eimir.app", output.getvalue())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "aasa.json"
            path.write_text(json.dumps(with_team(committed(), PLACEHOLDER_TEAM_ID)), encoding="utf-8")
            with redirect_stderr(io.StringIO()) as error:
                self.assertEqual(main(["check", str(path)]), 1)
        self.assertIn(PLACEHOLDER_TEAM_ID, error.getvalue())


class IosProjectTests(unittest.TestCase):
    def test_entitlement_declares_links_and_web_credentials_for_the_host(self) -> None:
        entitlements = plistlib.loads(ENTITLEMENTS.read_bytes())
        self.assertEqual(
            entitlements["com.apple.developer.associated-domains"],
            [f"applinks:{HOST}", f"webcredentials:{HOST}"],
        )

    def test_export_compliance_is_declared_exempt(self) -> None:
        info = plistlib.loads(INFO_PLIST.read_bytes())
        self.assertIs(info["ITSAppUsesNonExemptEncryption"], False)


if __name__ == "__main__":
    unittest.main()
