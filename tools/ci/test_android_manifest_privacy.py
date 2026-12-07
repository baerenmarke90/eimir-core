"""Pin the Android manifest's privacy contract: the app never declares the advertising ID.

The Google Play Console declaration states that eimir. uses no advertising ID. Library
manifests (for example Google Play services) can merge
``com.google.android.gms.permission.AD_ID`` into the app, so the app manifest removes it
explicitly with ``tools:node="remove"``. Dropping that line must fail CI.
"""

from __future__ import annotations

import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "android/app/src/main/AndroidManifest.xml"
ANDROID = "{http://schemas.android.com/apk/res/android}"
TOOLS = "{http://schemas.android.com/tools}"
AD_ID = "com.google.android.gms.permission.AD_ID"


def advertising_id_entries(manifest: ET.Element) -> list[ET.Element]:
    return [entry for entry in manifest.findall("uses-permission") if entry.get(f"{ANDROID}name") == AD_ID]


def check_advertising_id_removed(manifest: ET.Element) -> None:
    entries = advertising_id_entries(manifest)
    if len(entries) != 1:
        raise ValueError(f"expected exactly one {AD_ID} entry, found {len(entries)}")
    if entries[0].get(f"{TOOLS}node") != "remove":
        raise ValueError(f'{AD_ID} must carry tools:node="remove"')


class AdvertisingIdRemovalTests(unittest.TestCase):
    def setUp(self) -> None:
        self.manifest = ET.fromstring(MANIFEST.read_text(encoding="utf-8"))

    def test_manifest_removes_the_advertising_id_permission(self) -> None:
        check_advertising_id_removed(self.manifest)

    def test_rejects_a_missing_removal(self) -> None:
        for entry in advertising_id_entries(self.manifest):
            self.manifest.remove(entry)
        with self.assertRaisesRegex(ValueError, "exactly one"):
            check_advertising_id_removed(self.manifest)

    def test_rejects_a_declared_advertising_id(self) -> None:
        entry = advertising_id_entries(self.manifest)[0]
        del entry.attrib[f"{TOOLS}node"]
        with self.assertRaisesRegex(ValueError, "tools:node"):
            check_advertising_id_removed(self.manifest)


if __name__ == "__main__":
    unittest.main()
