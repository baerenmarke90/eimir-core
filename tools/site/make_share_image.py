#!/usr/bin/env python3
"""Render the 1200 x 630 share images (Open Graph / Twitter card) of the eimir.de main site.

The images are composed only from existing brand assets: the app icon, the self-hosted Literata and
Instrument Sans fonts, the site's colour tokens and the real Wir capture from ``docs/assets/site``.
The output is committed under ``site/assets/share/`` because the site container has no imaging
library. Re-run this script after a change to the brand mark, the fonts or the Wir capture:

    python tools/site/make_share_image.py

Requires Pillow and fontTools with Brotli (to read the WOFF2 fonts); neither is a site dependency.
"""

from __future__ import annotations

import io
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "site/assets/share"
WIDTH, HEIGHT = 1200, 630

# site/assets/site.css (light theme), which mirrors the Web design-system adapter.
BACKGROUND = "#e6ebfa"
TEXT = "#19233e"
TEXT_SECONDARY = "#58627b"
SHARED_ACCENT = (0x56, 0x85, 0xD1)
PRIVATE = (0xAA, 0x4C, 0x86)
BEZEL = "#19233e"

COPY = {
    "de": ("Euer Ort", "zu zweit.", "Erinnerungen, Tagebuch, Wünsche und Pläne. Privat, für Paare."),
    "en": ("A place", "for two.", "Memories, diary, wishes and plans. Private, for couples."),
}


def _font(name: str, size: int, weight: int) -> ImageFont.FreeTypeFont:
    """Load a WOFF2 variable font at the given weight; other axes (optical size, width) stay at their maximum."""
    font = TTFont(ROOT / "web/public/fonts" / name)
    axes = [weight if axis.axisTag == "wght" else axis.maxValue for axis in font["fvar"].axes]
    font.flavor = None
    buffer = io.BytesIO()
    font.save(buffer)
    buffer.seek(0)
    result = ImageFont.truetype(buffer, size)
    result.set_variation_by_axes(axes)
    return result


def _ring(canvas: Image.Image, centre: tuple[int, int], radius: int, colour: tuple[int, int, int], alpha: int) -> None:
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    x, y = centre
    ImageDraw.Draw(layer).ellipse((x - radius, y - radius, x + radius, y + radius), fill=(*colour, alpha))
    canvas.alpha_composite(layer)


def _rounded(image: Image.Image, radius: int) -> Image.Image:
    mask = Image.new("L", image.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *image.size), radius=radius, fill=255)
    result = image.convert("RGBA")
    result.putalpha(mask)
    return result


def render(language: str) -> Image.Image:
    line_one, line_two, subline = COPY[language]
    canvas = Image.new("RGBA", (WIDTH, HEIGHT), BACKGROUND)
    # The two overlapping circles of the site: own colour blue, partner colour rose.
    _ring(canvas, (880, 250), 250, SHARED_ACCENT, 77)
    _ring(canvas, (1040, 470), 210, PRIVATE, 71)

    # A phone with the real Wir capture, cut at the bottom edge like the site's intro stage.
    screen_width = 330
    screen = Image.open(ROOT / "docs/assets/site/wir.webp").convert("RGB")
    screen = screen.resize((screen_width, round(screen.height * screen_width / screen.width)), Image.LANCZOS)
    bezel = 14
    phone = Image.new("RGBA", (screen_width + 2 * bezel, screen.height + 2 * bezel), (0, 0, 0, 0))
    ImageDraw.Draw(phone).rounded_rectangle((0, 0, *phone.size), radius=58, fill=BEZEL)
    phone.alpha_composite(_rounded(screen, 46), (bezel, bezel))
    left, top = 760, 70
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (left, top + 10, left + phone.width, top + 10 + phone.height), radius=58, fill=(0x21, 0x1A, 0x2B, 60)
    )
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    canvas.alpha_composite(phone, (left, top))

    draw = ImageDraw.Draw(canvas)
    icon = _rounded(Image.open(ROOT / "web/public/identity/app-icon-light.png").resize((84, 84), Image.LANCZOS), 20)
    canvas.alpha_composite(icon, (80, 84))
    draw.text((184, 126), "eimir.", font=_font("literata-latin-variable.woff2", 52, 600), fill=TEXT, anchor="lm")

    display = _font("literata-latin-variable.woff2", 92, 600)
    draw.text((76, 300), line_one, font=display, fill=TEXT, anchor="ls")
    draw.text((76, 400), line_two, font=display, fill=TEXT, anchor="ls")
    body = _font("instrument-sans-latin-variable.woff2", 30, 500)
    draw.multiline_text((80, 470), _wrap(subline, body, 600), font=body, fill=TEXT_SECONDARY, spacing=10)
    return canvas.convert("RGB")


def _wrap(text: str, font: ImageFont.FreeTypeFont, width: int) -> str:
    lines: list[str] = []
    for word in text.split():
        candidate = f"{lines[-1]} {word}" if lines else word
        if lines and font.getlength(candidate) <= width:
            lines[-1] = candidate
        else:
            lines.append(word)
    return "\n".join(lines)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for language in COPY:
        target = OUT / f"eimir-{language}.png"
        render(language).save(target, optimize=True)
        print(f"Wrote {target.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
