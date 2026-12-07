#!/usr/bin/env python3
"""Contract tests for the app.eimir.de Digital Asset Links file and passkey origins."""

from __future__ import annotations

import copy
import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout

from scripts.android_asset_links import (
    DEFAULT_FILE,
    PACKAGE,
    REQUIRED_RELATIONS,
    apk_key_hash_origin,
    app_fingerprints,
    certificate_digest,
    main,
    webauthn_origins,
)

TEST_SIGNER = "1D:40:3A:18:B4:D3:69:4F:8E:5F:D9:85:39:06:A6:0C:01:26:44:D2:3E:5A:3A:1E:F4:08:19:B1:19:CB:1D:A9"
ZEROS = ":".join(["00"] * 32)
ONES = ":".join(["FF"] * 32)


def statement(*relations: str, fingerprints: list[str] | None = None, package: str = PACKAGE) -> dict:
    return {
        "relation": list(relations),
        "target": {
            "namespace": "android_app",
            "package_name": package,
            "sha256_cert_fingerprints": fingerprints or [TEST_SIGNER, ZEROS],
        },
    }


class FingerprintTests(unittest.TestCase):
    def test_origin_is_unpadded_base64url_of_the_digest(self) -> None:
        # Independent vectors: 32 zero bytes are 43 "A"; 32 0xFF bytes use the URL-safe
        # "_" (not "/") and end in "8" because the last 4 bits are padded with zeros.
        self.assertEqual("android:apk-key-hash:" + "A" * 43, apk_key_hash_origin(ZEROS))
        self.assertEqual("android:apk-key-hash:" + "_" * 42 + "8", apk_key_hash_origin(ONES))

    def test_test_signer_origin_round_trips_to_its_digest(self) -> None:
        origin = apk_key_hash_origin(TEST_SIGNER)
        self.assertNotIn("=", origin)
        self.assertEqual(43, len(origin.removeprefix("android:apk-key-hash:")))
        self.assertEqual(bytes.fromhex(TEST_SIGNER.replace(":", "")), certificate_digest(TEST_SIGNER))

    def test_rejects_malformed_fingerprints(self) -> None:
        for bad in (
            TEST_SIGNER.lower(),
            TEST_SIGNER.replace(":", ""),
            TEST_SIGNER[:-3],
            TEST_SIGNER + ":00",
            TEST_SIGNER.replace("1D", "1G", 1),
            ":".join(["00"] * 20),  # a SHA-1 fingerprint
            " " + TEST_SIGNER,
        ):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "32 colon-separated"):
                certificate_digest(bad)

    def test_rejects_the_placeholder_with_a_clear_message(self) -> None:
        with self.assertRaisesRegex(ValueError, "replace the placeholder"):
            apk_key_hash_origin("PLACEHOLDER-PLAY-APP-SIGNING-SHA256")


class DocumentTests(unittest.TestCase):
    def test_accepts_both_relations_in_one_statement(self) -> None:
        self.assertEqual([TEST_SIGNER, ZEROS], app_fingerprints([statement(*REQUIRED_RELATIONS)]))

    def test_accepts_relations_split_over_statements_with_the_same_certificates(self) -> None:
        document = [statement(REQUIRED_RELATIONS[0]), statement(REQUIRED_RELATIONS[1])]
        self.assertEqual([TEST_SIGNER, ZEROS], app_fingerprints(document))

    def test_rejects_a_missing_relation(self) -> None:
        for relation in REQUIRED_RELATIONS:
            others = [item for item in REQUIRED_RELATIONS if item != relation]
            with self.subTest(missing=relation), self.assertRaisesRegex(ValueError, "misses relation"):
                app_fingerprints([statement(*others)])

    def test_rejects_split_statements_with_different_certificates(self) -> None:
        document = [
            statement(REQUIRED_RELATIONS[0]),
            statement(REQUIRED_RELATIONS[1], fingerprints=[TEST_SIGNER]),
        ]
        with self.assertRaisesRegex(ValueError, "different certificates"):
            app_fingerprints(document)

    def test_rejects_a_malformed_fingerprint_in_the_document(self) -> None:
        document = [statement(*REQUIRED_RELATIONS, fingerprints=[TEST_SIGNER, TEST_SIGNER.lower()])]
        with self.assertRaisesRegex(ValueError, "32 colon-separated"):
            app_fingerprints(document)

    def test_rejects_repeated_or_missing_certificates_and_other_packages_only(self) -> None:
        with self.assertRaisesRegex(ValueError, "repeats"):
            app_fingerprints([statement(*REQUIRED_RELATIONS, fingerprints=[TEST_SIGNER, TEST_SIGNER])])
        empty = statement(*REQUIRED_RELATIONS)
        empty["target"]["sha256_cert_fingerprints"] = []
        with self.assertRaisesRegex(ValueError, "no certificate"):
            app_fingerprints([empty])
        with self.assertRaisesRegex(ValueError, "no statement for"):
            app_fingerprints([statement(*REQUIRED_RELATIONS, package="de.example.other")])

    def test_origins_keep_the_web_origin_first(self) -> None:
        self.assertEqual(
            ["https://app.eimir.de", apk_key_hash_origin(TEST_SIGNER), apk_key_hash_origin(ZEROS)],
            webauthn_origins([statement(*REQUIRED_RELATIONS)]),
        )


class CommittedFileTests(unittest.TestCase):
    """The file the proxy serves must stay valid; a placeholder fails here on purpose."""

    def setUp(self) -> None:
        self.document = json.loads(DEFAULT_FILE.read_text(encoding="utf-8"))

    def test_committed_file_is_valid(self) -> None:
        fingerprints = app_fingerprints(copy.deepcopy(self.document))
        self.assertIn(TEST_SIGNER, fingerprints, "keep the upload/test signer for sideloaded builds")
        self.assertGreaterEqual(len(fingerprints), 2, "the Play App Signing certificate is missing")

    def test_cli_prints_the_origins_value(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            status = main(["origins", str(DEFAULT_FILE)])
        self.assertEqual(0, status, err.getvalue())
        self.assertEqual(webauthn_origins(self.document), json.loads(out.getvalue()))


if __name__ == "__main__":
    unittest.main()
