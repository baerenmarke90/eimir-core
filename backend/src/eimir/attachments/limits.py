"""Media rules from M2-D04 and delivery support from M2-D23.

Kept separate from lifecycle logic so every limit has one authoritative home.
Changing a number means changing it here rather than wherever it happens to be
inconvenient.
"""

from __future__ import annotations

from dataclasses import dataclass

from eimir.attachments.models import MediaType

MEBIBYTE = 1024 * 1024


@dataclass(frozen=True)
class MediaRule:
    mime_type: str
    media_type: MediaType
    max_size: int
    max_pixels: int | None = None
    max_edge: int | None = None
    max_duration_seconds: int | None = None
    supported: bool = True
    """Whether this type can actually be processed by the current release.

    M2-D04 permits video while M2-D23 defers implementation to a later slice.
    The rule therefore remains in the catalog rather than changing the
    contract. Unsupported types fail closed.
    """


IMAGE_MAX_SIZE = 25 * MEBIBYTE
IMAGE_MAX_PIXELS = 210_000_000
"""Decompression-bomb cap, not a product limit (#56, Product Owner 2026-12-10).

Every JPEG, PNG or WebP photo a current phone camera produces fits, up to
200 MP sensors (16,320 x 12,240, about 199.8 MP). Processing re-encodes the
photo; measured at about 9.5 bytes per pixel for JPEG (470 MiB peak for 48 MP),
so the cap bounds one job at about 2 GB. The 25 MiB byte limit stays the
practical bound for real photos.
"""
HEIF_MAX_PIXELS = 64_000_000
"""HEIC/HEIF cap: the HEVC re-encode needs about 28 bytes per pixel (1.45 GiB
peak measured for a 48 MP iPhone "HEIF Max" photo), so the general cap would
allow about 6 GB. 64 MP covers 48 MP and 50 MP phone HEIF photos (#56).
"""
IMAGE_MAX_EDGE = 65_535
"""JPEG's format maximum, so panoramas fit; memory is bounded by the pixel cap."""

PDF_MIME_TYPE = "application/pdf"
DOCUMENT_MAX_SIZE = 25 * MEBIBYTE

AUDIO_MAX_SIZE = 20 * MEBIBYTE
AUDIO_MAX_DURATION_SECONDS = 180

VIDEO_MAX_SIZE = 250 * MEBIBYTE
VIDEO_MAX_DURATION_SECONDS = 180
VIDEO_MAX_EDGE = 3840


def _image(mime_type: str, max_pixels: int = IMAGE_MAX_PIXELS) -> MediaRule:
    return MediaRule(
        mime_type=mime_type,
        media_type=MediaType.IMAGE,
        max_size=IMAGE_MAX_SIZE,
        max_pixels=max_pixels,
        max_edge=IMAGE_MAX_EDGE,
    )


def _video(mime_type: str) -> MediaRule:
    return MediaRule(
        mime_type=mime_type,
        media_type=MediaType.VIDEO,
        max_size=VIDEO_MAX_SIZE,
        max_edge=VIDEO_MAX_EDGE,
        max_duration_seconds=VIDEO_MAX_DURATION_SECONDS,
        supported=False,
    )


RULES: dict[str, MediaRule] = {
    rule.mime_type: rule
    for rule in (
        _image("image/jpeg"),
        _image("image/png"),
        _image("image/webp"),
        _image("image/heic", HEIF_MAX_PIXELS),
        _image("image/heif", HEIF_MAX_PIXELS),
        MediaRule(PDF_MIME_TYPE, MediaType.DOCUMENT, DOCUMENT_MAX_SIZE),
        *(
            MediaRule(
                mime,
                MediaType.AUDIO,
                AUDIO_MAX_SIZE,
                max_duration_seconds=AUDIO_MAX_DURATION_SECONDS,
                supported=False,
            )
            for mime in (
                "audio/ogg",
                "audio/webm",
                "audio/mp4",
                "audio/mpeg",
                "audio/wav",
                "audio/aac",
            )
        ),
        _video("video/mp4"),
        _video("video/quicktime"),
    )
}


def rule_for(mime_type: str) -> MediaRule | None:
    """Return the rule for a MIME type, or none.

    None means reject fail-closed. There is deliberately no default rule for
    unknown types; such a default would be the path through which an unplanned
    format entered the system.
    """
    return RULES.get(mime_type.strip().lower())


def supported_mime_types() -> frozenset[str]:
    """MIME types the current server release actually accepts."""
    return frozenset(mime for mime, rule in RULES.items() if is_supported(rule))


def is_supported(rule: MediaRule) -> bool:
    if rule.supported:
        return True
    from eimir.config import get_settings

    settings = get_settings()
    return (rule.media_type is MediaType.VIDEO and video_processing_available()) or (
        rule.media_type is MediaType.AUDIO and settings.audio_upload_enabled
    )


def video_processing_available() -> bool:
    """The operator enabled video and a loaded plugin provides the video processor.

    The processor is Pro plugin code (Decision 0017): without the plugin a server
    behaves like one without a video processor, whatever the setting says.
    """
    from eimir.config import get_settings
    from eimir.entitlements.models import Capability
    from eimir.plugins.loader import loaded_plugins

    return (
        get_settings().video_upload_enabled
        and Capability.MEDIA_VIDEO_UPLOAD.value in loaded_plugins().capabilities()
    )


def contracted_mime_types() -> frozenset[str]:
    """MIME types permitted by the contract, including deferred video."""
    return frozenset(RULES)
