"""Check the Digital Asset Links file of app.eimir.de and derive passkey origins.

The operator's proxy serves `deploy/app-links/app.eimir.de.assetlinks.json` at
`https://app.eimir.de/.well-known/assetlinks.json`. Android verifies sign-in
App Links (`handle_all_urls`) and lets Credential Manager use passkeys for the
app (`get_login_creds`) only for the package and signing certificates listed
there. A passkey ceremony started by the app carries the origin
`android:apk-key-hash:<base64url of the certificate SHA-256, no padding>`,
which the backend accepts only when it is listed in `EIMIR_WEBAUTHN_ORIGINS`.

Usage:
    python3 scripts/android_asset_links.py check [FILE]
    python3 scripts/android_asset_links.py origins [FILE] [--web-origin URL]

`origins` prints the JSON value for `EIMIR_WEBAUTHN_ORIGINS`: the web origin
followed by one Android origin per certificate of the app's statement, so the
base64url value is never typed by hand.
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import sys
from pathlib import Path
from typing import Any

PACKAGE = "de.eimir.app"
WEB_ORIGIN = "https://app.eimir.de"
REQUIRED_RELATIONS = (
    "delegate_permission/common.handle_all_urls",
    "delegate_permission/common.get_login_creds",
)
DEFAULT_FILE = Path(__file__).resolve().parents[1] / "deploy/app-links/app.eimir.de.assetlinks.json"
_FINGERPRINT = re.compile(r"[0-9A-F]{2}(?::[0-9A-F]{2}){31}")


def certificate_digest(fingerprint: str) -> bytes:
    """Return the 32-byte digest of a canonical `AA:BB:…` SHA-256 fingerprint."""
    if "PLACEHOLDER" in fingerprint:
        raise ValueError(f"replace the placeholder fingerprint {fingerprint!r} with the real SHA-256")
    if not _FINGERPRINT.fullmatch(fingerprint):
        raise ValueError(
            f"fingerprint {fingerprint!r} is not 32 colon-separated upper-case hex bytes"
        )
    return bytes.fromhex(fingerprint.replace(":", ""))


def apk_key_hash_origin(fingerprint: str) -> str:
    """Return the WebAuthn origin Android reports for this signing certificate."""
    encoded = base64.urlsafe_b64encode(certificate_digest(fingerprint)).rstrip(b"=")
    return "android:apk-key-hash:" + encoded.decode("ascii")


def app_fingerprints(document: Any, package: str = PACKAGE) -> list[str]:
    """Validate the asset links document and return the app's fingerprints.

    Every statement for the package must name the same certificates, and
    together they must grant every required relation.
    """
    if not isinstance(document, list) or not document:
        raise ValueError("asset links must be a non-empty JSON array of statements")
    relations: set[str] = set()
    fingerprints: list[str] | None = None
    for statement in document:
        target = statement.get("target") if isinstance(statement, dict) else None
        if not isinstance(target, dict) or target.get("namespace") != "android_app":
            raise ValueError("every statement needs an android_app target")
        if target.get("package_name") != package:
            continue
        listed = target.get("sha256_cert_fingerprints")
        if not isinstance(listed, list) or not listed:
            raise ValueError(f"statement for {package} lists no certificate fingerprints")
        for fingerprint in listed:
            if not isinstance(fingerprint, str):
                raise ValueError("certificate fingerprints must be strings")
            certificate_digest(fingerprint)
        if len(set(listed)) != len(listed):
            raise ValueError(f"statement for {package} repeats a certificate fingerprint")
        if fingerprints is not None and set(listed) != set(fingerprints):
            raise ValueError(f"statements for {package} name different certificates")
        fingerprints = fingerprints or list(listed)
        statement_relations = statement.get("relation")
        if not isinstance(statement_relations, list):
            raise ValueError("relation must be a list")
        relations.update(statement_relations)
    if fingerprints is None:
        raise ValueError(f"no statement for {package}")
    missing = [relation for relation in REQUIRED_RELATIONS if relation not in relations]
    if missing:
        raise ValueError(f"statement for {package} misses relation(s): {', '.join(missing)}")
    return fingerprints


def webauthn_origins(document: Any, web_origin: str = WEB_ORIGIN) -> list[str]:
    """Return the complete `EIMIR_WEBAUTHN_ORIGINS` list for the document."""
    return [web_origin, *(apk_key_hash_origin(item) for item in app_fingerprints(document))]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("check", "origins"))
    parser.add_argument("file", nargs="?", type=Path, default=DEFAULT_FILE)
    parser.add_argument("--web-origin", default=WEB_ORIGIN)
    args = parser.parse_args(argv)
    try:
        document = json.loads(args.file.read_text(encoding="utf-8"))
        if args.command == "check":
            count = len(app_fingerprints(document))
            print(f"{args.file.name}: {PACKAGE} with {count} certificate(s) and all required relations")
        else:
            print(json.dumps(webauthn_origins(document, args.web_origin), separators=(",", ":")))
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
