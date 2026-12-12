"""Guard the static eimir.de main site: design-token drift, privacy posture and the build gate."""

from __future__ import annotations

import re
import struct
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ElementTree
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
# Occasion landing pages: German path, English path.
TOPICS = (
    ("valentinstag", "valentines-day"),
    ("fernbeziehung", "long-distance-relationship"),
    ("jahrestag", "anniversary"),
    ("hochzeit", "wedding"),
)
TOPIC_PAGES = tuple(
    page for german, english in TOPICS for page in (SITE / german / "index.html", SITE / "en" / english / "index.html")
)
PAGES = (
    SITE / "index.html",
    SITE / "en/index.html",
    SITE / "impressum/index.html",
    SITE / "konto-loeschen/index.html",
    *TOPIC_PAGES,
)
BASE_URL = "https://eimir.de"
SITEMAP_NAMESPACE = "{http://www.sitemaps.org/schemas/sitemap/0.9}"

sys.path.insert(0, str(ROOT / "tools/site"))
import build_main_site

# The only third-party pages the site may link to: the app's own store listings.
APP_STORE_LISTING = "https://apps.apple.com/app/eimir/id6844996649"
STORE_LISTINGS = (APP_STORE_LISTING, "https://play.google.com/store/apps/details?id=de.eimir.app")
# The one social profile the pages link to: a plain link, no embed, widget or tracking parameter.
INSTAGRAM_PROFILE = "https://www.instagram.com/eimirapp/"

DECLARATION = re.compile(r"(--color-[a-z0-9-]+)\s*:\s*([^;]+);")


def _blocks(css: str) -> tuple[str, str, str]:
    """Return (light :root, explicit dark, media dark) bodies of a stylesheet."""
    light = re.search(r"(?m)^:root\s*\{(.*?)^\}", css, re.S)
    dark = re.search(r'(?m):root\[data-theme="dark"\]\s*\{(.*?)^\}', css, re.S)
    media = re.search(r"@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{(.*?)\}\s*\}", css, re.S)
    return (
        light.group(1) if light else "",
        dark.group(1) if dark else "",
        media.group(1) if media else "",
    )


def _values(body: str) -> dict[str, str]:
    return {name: value.strip().lower() for name, value in DECLARATION.findall(body)}


class _HeadParser(HTMLParser):
    """Collect the meta properties/names, the canonical URL and the hreflang alternates of a page."""

    def __init__(self) -> None:
        super().__init__()
        self.meta: dict[str, str] = {}
        self.alternates: dict[str, str] = {}
        self.canonical = ""
        self.robots = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {name: value or "" for name, value in attrs}
        if tag == "meta":
            key = values.get("property") or values.get("name")
            if key == "robots":
                self.robots = values.get("content", "")
            elif key:
                self.meta[key] = values.get("content", "")
        elif tag == "link" and values.get("rel") == "canonical":
            self.canonical = values.get("href", "")
        elif tag == "link" and values.get("rel") == "alternate" and "hreflang" in values:
            self.alternates[values["hreflang"]] = values.get("href", "")


def _head(page: Path) -> _HeadParser:
    parser = _HeadParser()
    parser.feed(page.read_text(encoding="utf-8"))
    return parser


def _url(page: Path) -> str:
    directory = page.parent.relative_to(SITE).as_posix()
    return f"{BASE_URL}/" if directory == "." else f"{BASE_URL}/{directory}/"


def _png_size(path: Path) -> tuple[int, int]:
    header = path.read_bytes()[:24]
    assert header[:8] == b"\x89PNG\r\n\x1a\n", path
    return struct.unpack(">II", header[16:24])


class MainSiteTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.dist = temp / "dist"
        self.preview = temp / "dist-preview"
        self.enterContext(patch.multiple(build_main_site, DIST=self.dist, PREVIEW=self.preview))

    def test_site_colors_match_the_web_design_system_adapter(self) -> None:
        site_light, site_dark, site_media = (_values(b) for b in _blocks((SITE / "assets/site.css").read_text()))
        web_light: dict[str, str] = {}
        web_dark: dict[str, str] = {}
        for name in ("styles.css", "theme.css"):
            light, dark, _ = _blocks((ROOT / "web/src" / name).read_text())
            web_light.update(_values(light))
            web_dark.update(_values(dark))
        # Variables that exist only on the public site (hero action) are checked for presence, not drift.
        site_only = {"--color-action-hero", "--color-action-hero-hover", "--color-on-action-hero"}
        for name, value in site_light.items():
            if name in site_only:
                continue
            self.assertIn(name, web_light, f"{name} is not a Web design-system variable")
            self.assertEqual(web_light[name], value, f"light {name} drifted from the Web adapter")
        for name, value in site_dark.items():
            self.assertEqual(web_dark.get(name), value, f"dark {name} drifted from the Web adapter")
        self.assertEqual(site_dark, site_media, "explicit dark theme and the media query must agree")

    def test_pages_are_static_and_privacy_preserving(self) -> None:
        for page in PAGES:
            text = page.read_text(encoding="utf-8")
            name = page.relative_to(SITE).as_posix()
            self.assertNotIn("<script", text, name)
            self.assertIn("default-src 'none'", text, name)
            self.assertRegex(text, r'<html lang="(de|en)"', name)
            # Pages load nothing from elsewhere; links may only lead to eimir. hosts and the store listings.
            for target in re.findall(r'src="(https?://[^"]+)"', text):
                self.fail(f"{name}: external resource {target}")
            for target in re.findall(r'href="(https?://[^"]+)"', text):
                self.assertTrue(
                    target.startswith(("https://app.eimir.de", "https://eimir.de", "https://demo.eimir.de"))
                    or target in STORE_LISTINGS
                    or target == INSTAGRAM_PROFILE,
                    f"{name}: unexpected external link {target}",
                )
            self.assertIn(f'<a href="{INSTAGRAM_PROFILE}" rel="me">Instagram</a>', text, name)
        css = (SITE / "assets/site.css").read_text()
        self.assertNotIn("http", re.sub(r"/\*.*?\*/", "", css, flags=re.S), "no remote CSS resources")

    def test_preview_is_framed_from_the_same_origin_only(self) -> None:
        for page in PAGES[:2]:
            text = page.read_text(encoding="utf-8")
            name = page.relative_to(SITE).as_posix()
            self.assertIn("frame-src 'self'", text, name)
            frames = re.findall(r"<iframe[^>]*>", text)
            self.assertEqual(len(frames), 1, name)
            self.assertRegex(frames[0], r'src="/preview/(\?lang=en)?"', name)
            self.assertIn("sandbox=", frames[0], name)
            self.assertIn('loading="lazy"', frames[0], name)
        self.assertIn("frame-src 'self'", (SITE / "security-headers.conf").read_text())

    def test_both_languages_link_the_app_store_listing(self) -> None:
        for page in (SITE / "index.html", SITE / "en/index.html"):
            text = page.read_text(encoding="utf-8")
            # Once in the intro and once in the access section.
            self.assertGreaterEqual(text.count(f'href="{APP_STORE_LISTING}"'), 2, page.name)

    def test_privacy_and_terms_links_use_the_application_origin(self) -> None:
        for page in PAGES[:2]:
            text = page.read_text(encoding="utf-8")
            self.assertIn('href="https://app.eimir.de/legal/privacy"', text)
            self.assertIn('href="https://app.eimir.de/legal/terms"', text)
            self.assertIn('href="https://app.eimir.de"', text)

    def test_account_deletion_is_reachable_without_the_app(self) -> None:
        page = SITE / "konto-loeschen/index.html"
        for landing in PAGES[:2]:
            self.assertIn('href="/konto-loeschen/"', landing.read_text(encoding="utf-8"))
        html = page.read_text(encoding="utf-8")
        self.assertIn('href="mailto:kontakt@reiswienudel.de?', html)
        self.assertIn('href="https://app.eimir.de/more/settings/account"', html)

    def test_imprint_is_not_indexed_and_blocks_production_while_unfinished(self) -> None:
        imprint = PAGES[2].read_text(encoding="utf-8")
        self.assertIn('<meta name="robots" content="noindex">', imprint)
        self.preview.mkdir()
        (self.preview / "index.html").write_text("<!doctype html>", encoding="utf-8")
        self.assertEqual(build_main_site.build(production=False), [])
        production = build_main_site.build(production=True)
        if "[[" in imprint:
            self.assertEqual(production, ["impressum/index.html: unresolved [[PLACEHOLDER]] marker"])
        else:
            self.assertEqual(production, [])
        self.assertTrue((self.dist / "preview/index.html").is_file())
        for page in PAGES[:2]:
            html = (self.dist / page.relative_to(SITE)).read_text(encoding="utf-8")
            self.assertIn('src="/preview/', html)
            self.assertIn('href="#ausprobieren"', html)

    def test_development_omits_unbuilt_preview_and_production_requires_it(self) -> None:
        self.assertEqual(build_main_site.build(production=False), [])
        for page in PAGES[:2]:
            html = (self.dist / page.relative_to(SITE)).read_text(encoding="utf-8")
            self.assertNotIn('/preview/', html)
            self.assertNotIn('ausprobieren"', html)
        production = build_main_site.build(production=True)
        self.assertIn("missing web/dist-preview: run npm run build:preview in web/", production)

    def test_built_preview_links_are_validated(self) -> None:
        self.preview.mkdir()
        (self.preview / "index.html").write_text('<script src="/preview/missing.js"></script>', encoding="utf-8")
        self.assertEqual(
            build_main_site.build(production=False),
            ["preview/index.html: broken local reference /preview/missing.js"],
        )

    def test_every_page_has_social_and_canonical_metadata(self) -> None:
        for page in PAGES:
            name = page.relative_to(SITE).as_posix()
            head = _head(page)
            language = "en" if name.startswith("en/") else "de"
            self.assertEqual(head.canonical, _url(page), name)
            meta = head.meta
            self.assertEqual(meta.get("og:url"), head.canonical, name)
            self.assertEqual(meta.get("og:type"), "website", name)
            self.assertEqual(meta.get("og:site_name"), "eimir.", name)
            self.assertEqual(meta.get("og:locale"), {"de": "de_DE", "en": "en_US"}[language], name)
            for key in ("og:title", "og:description", "og:image:alt", "twitter:title", "twitter:description", "twitter:image:alt"):
                self.assertTrue(meta.get(key, "").strip(), f"{name}: {key} is empty")
            self.assertEqual(meta.get("twitter:card"), "summary_large_image", name)
            image = meta.get("og:image", "")
            self.assertEqual(image, f"{BASE_URL}/assets/share/eimir-{language}.png", name)
            self.assertEqual(meta.get("twitter:image"), image, name)
            self.assertEqual((meta.get("og:image:width"), meta.get("og:image:height")), ("1200", "630"), name)
            if head.alternates:
                self.assertEqual(set(head.alternates), {"de", "en", "x-default"}, name)
                self.assertIn(head.canonical, head.alternates.values(), name)
                self.assertEqual(head.alternates["x-default"], head.alternates["de"], name)
                self.assertEqual(meta.get("og:locale:alternate"), {"de": "en_US", "en": "de_DE"}[language], name)
                for target in head.alternates.values():
                    linked = SITE / target.removeprefix(BASE_URL + "/") / "index.html"
                    self.assertTrue(linked.is_file(), f"{name}: hreflang target {target} does not exist")
                    self.assertIn(head.canonical, _head(linked).alternates.values(), f"{name}: {target} does not link back")

    def test_share_images_are_1200_by_630(self) -> None:
        for language in ("de", "en"):
            self.assertEqual(_png_size(SITE / f"assets/share/eimir-{language}.png"), (1200, 630))

    def test_robots_and_sitemap_list_every_indexable_page(self) -> None:
        robots = (SITE / "robots.txt").read_text(encoding="utf-8")
        self.assertIn("User-agent: *", robots)
        self.assertIn("Allow: /", robots)
        self.assertNotIn("Disallow", robots)
        self.assertIn(f"Sitemap: {BASE_URL}/sitemap.xml", robots)
        root = ElementTree.parse(SITE / "sitemap.xml").getroot()
        self.assertEqual(root.tag, f"{SITEMAP_NAMESPACE}urlset")
        listed = [element.text for element in root.iter(f"{SITEMAP_NAMESPACE}loc")]
        self.assertEqual(len(listed), len(set(listed)), "the sitemap lists a page twice")
        indexable = {_url(page) for page in PAGES if "noindex" not in _head(page).robots}
        self.assertEqual(set(listed), indexable)
        self.assertNotIn(f"{BASE_URL}/impressum/", listed, "noindex pages stay out of the sitemap")

    def test_topic_pages_link_the_store_and_follow_the_copy_rules(self) -> None:
        for page in TOPIC_PAGES:
            name = page.relative_to(SITE).as_posix()
            text = page.read_text(encoding="utf-8")
            self.assertGreaterEqual(text.count(f'href="{APP_STORE_LISTING}"'), 2, name)
            # The Play listing is public since 2026-12-10, so both store links are live, not commented out.
            self.assertGreaterEqual(text.count(f'href="{STORE_LISTINGS[1]}"'), 2, name)
            self.assertNotIn("google-play:", text, name)
            self.assertIn('class="button" href="https://app.eimir.de"', text, name)
            visible = re.sub(r"<!--.*?-->|<[^>]+>", " ", text, flags=re.S)
            for forbidden in (
                "Space", "Google Photos", "Google Fotos", "Google Calendar", "Google Kalender",
                "Ende-zu-Ende", "end-to-end", "Freunde", "Geschwister", "friends", "siblings",
                # Held features (wish bucket list, words on the greeting) are not advertised.
                "Bucket", "bucket",
            ):
                self.assertNotIn(forbidden, visible, f"{name}: {forbidden}")
        for landing, prefix, column in ((SITE / "index.html", "/", 0), (SITE / "en/index.html", "/en/", 1)):
            text = landing.read_text(encoding="utf-8")
            for pair in TOPICS:
                self.assertIn(f'href="{prefix}{pair[column]}/"', text, landing)

    def test_built_site_does_not_ship_server_configuration(self) -> None:
        self.assertEqual(build_main_site.build(production=False), [])
        for name in ("Dockerfile", "nginx.conf", "security-headers.conf", "security-headers-preview.conf"):
            self.assertFalse((self.dist / name).exists(), f"{name} must not be served")
        self.assertTrue((self.dist / "index.html").is_file())
        for name in ("robots.txt", "sitemap.xml", "assets/share/eimir-de.png", "assets/share/eimir-en.png"):
            self.assertTrue((self.dist / name).is_file(), f"{name} must be served")

    def test_container_reuses_the_pinned_web_image_and_sends_security_headers(self) -> None:
        dockerfile = (SITE / "Dockerfile").read_text()
        web_dockerfile = (ROOT / "web/Dockerfile").read_text()
        nginx_pin = re.search(r"FROM (ghcr\.io/nginx/nginx-unprivileged:\S+@sha256:[0-9a-f]{64})", web_dockerfile)
        self.assertIsNotNone(nginx_pin)
        self.assertIn(nginx_pin.group(1), dockerfile, "site and web must share one pinned nginx image")
        self.assertRegex(dockerfile, r"FROM python:\S+@sha256:[0-9a-f]{64} AS build")
        self.assertIn("build_main_site.py --production", dockerfile)
        nginx = (SITE / "nginx.conf").read_text()
        headers = (SITE / "security-headers.conf").read_text()
        for directive in ("Content-Security-Policy", "frame-ancestors 'none'", "Referrer-Policy", "X-Content-Type-Options"):
            self.assertIn(directive, headers)
        includes = nginx.count("include /etc/nginx/security-headers.conf;") + nginx.count(
            "include /etc/nginx/security-headers-preview.conf;"
        )
        self.assertEqual(includes, nginx.count("location "))
        preview_headers = (SITE / "security-headers-preview.conf").read_text()
        for directive in ("frame-ancestors 'self'", "script-src 'self'", "connect-src 'self'", "X-Frame-Options"):
            self.assertIn(directive, preview_headers)
        self.assertNotIn("unsafe-inline", preview_headers)
        self.assertNotIn("http", preview_headers.replace("Referrer-Policy", ""), "the preview may not reach other origins")
        self.assertIn("security-headers-preview.conf", dockerfile)
        self.assertIn("build:preview", dockerfile)
        self.assertRegex(dockerfile, r"COPY --from=preview /app/dist-preview web/dist-preview\s+RUN .* --production")
        self.assertIn("/etc/nginx/security-headers.conf", dockerfile)


if __name__ == "__main__":
    unittest.main()
