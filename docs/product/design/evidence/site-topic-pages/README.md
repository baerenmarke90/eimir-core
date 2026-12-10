# eimir.de occasion pages and footer: visual evidence

Built with `python tools/site/build_main_site.py` (development build, product preview omitted) and
captured on 2026-12-10 with headless Edge 158 through the DevTools protocol: device emulation at the
stated CSS width, device scale factor 1, `prefers-reduced-motion: reduce`, full-page captures. No
capture has horizontal overflow (0 px at 390 and 1280 CSS px).

| Page | Compact 390 | Expanded 1280 |
| --- | --- | --- |
| `/valentinstag/` | Light, Dark | Light |
| `/en/valentines-day/` | Light | Dark |
| `/fernbeziehung/` | Light, Dark | Light |
| `/en/long-distance-relationship/` | Dark | Light |
| `/jahrestag/` | Light, Dark | Dark |
| `/en/anniversary/` | Light | Light |
| `/hochzeit/` | Light, Dark | Light |
| `/en/wedding/` | Dark | Dark |
| `/` (new footer) | Light | Dark |
| `/en/` (new footer) | Dark | Light |

File names follow `<compact|expanded>-<width>-<theme>[-en]-<page>.webp`.
