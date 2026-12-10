# eimir.de after the iOS App Store release: visual evidence

Built with `python tools/site/build_main_site.py` (development build, product preview omitted) and
captured with headless Chromium 151 through the DevTools protocol on 2026-12-10: device emulation at
the stated CSS width, device scale factor 2, `prefers-reduced-motion: reduce`, element captures of the
changed sections. No capture width (360, 390, 430, 1280 CSS px) has horizontal overflow.

| Capture | Viewport | Theme | Page |
| --- | --- | --- | --- |
| `compact-360-light-intro.webp` | 360 | Light | German |
| `compact-390-dark-intro.webp` | 390 | Dark | German |
| `compact-430-light-en-intro.webp` | 430 | Light | English |
| `compact-360-light-pro.webp` | 360 | Light | German |
| `compact-390-dark-pro.webp` | 390 | Dark | German |
| `compact-430-dark-en-pro.webp` | 430 | Dark | English |
| `compact-390-light-access.webp` | 390 | Light | German |
| `compact-360-dark-en-access.webp` | 360 | Dark | English |
| `expanded-1280-light-intro.webp` | 1280 | Light | German |
| `expanded-1280-dark-en-intro.webp` | 1280 | Dark | English |
| `expanded-1280-light-pro.webp` | 1280 | Light | German |
| `expanded-1280-light-access.webp` | 1280 | Light | German |
| `expanded-1280-dark-en-access.webp` | 1280 | Dark | English |
