# eimir.

<!-- status-surface: secondary-overview -->

A private app for two: memories, plans, wishes and everyday life in one shared place.
No advertising, no sale of personal data, no unnecessary tracking.

**[eimir.de](https://eimir.de)** ·
[Try the demo](https://demo.eimir.de) ·
[App Store](https://apps.apple.com/app/eimir/id6844996649) ·
[Google Play](https://play.google.com/store/apps/details?id=de.eimir.app) ·
[Web app](https://app.eimir.de)

<p align="center">
  <img src="docs/assets/site/wir.webp" alt="Home screen with the couple, their time together, what is new and a saying of the day" width="190">
  <img src="docs/assets/site/momente.webp" alt="Moments screen with a memory from one year ago" width="190">
  <img src="docs/assets/site/planen.webp" alt="Planning screen with the couple's shared wishes" width="190">
  <img src="docs/assets/site/rueckblicke.webp" alt="Years and look-backs with a film for the month and for the year" width="190">
</p>

The screenshots show the German app with a fictional couple.

## This repository

The source of the eimir. apps and of the server behind them.

| Path | Contents |
| --- | --- |
| `web/` | the app itself: React, TypeScript, Vite |
| `android/`, `ios/` | Capacitor wrappers that ship the Web app to Google Play and the App Store |
| `backend/` | the server: FastAPI, SQLAlchemy, PostgreSQL |
| `site/` | the public site eimir.de |
| `docs/`, `specification/` | architecture, security, privacy and product documentation |

## Development

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) describes the local setup and the tests.
[CONTRIBUTING.md](CONTRIBUTING.md) describes the contribution process and the
[Contributor License Agreement](CLA.md).

## Security

Report a suspected vulnerability privately, never in a public issue or pull request. The
[Security Policy](.github/SECURITY.md) names the reporting path.

## License

eimir. is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE): noncommercial
use, modification and distribution are allowed. Commercial use needs a
[commercial license](COMMERCIAL-LICENSE.md). It is not Open Source in the OSI sense.

The name and logo are covered by [TRADEMARKS.md](TRADEMARKS.md). Third-party components keep their
own licenses, listed in [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md).
