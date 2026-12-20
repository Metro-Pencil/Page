# Media Player — Music, Synced Lyrics & Metadata Fixer (PWA v1.0.0)

Installable Progressive Web App (PWA) for local music with 60 FPS word/line-synced lyrics, 4-color Lissajous Apple Music backdrop, Multi-Provider Lyrics Studio (LastWave + LRCLIB + SimpMusic), Metadata Fixer (iTunes / Deezer / MusicBrainz), 5-band Equalizer, IndexedDB offline persistence, and GitHub live auto-updates.

## Deploy to GitHub Pages (4 Steps)

1. Create a new public GitHub repository (for example `media-player-pwa`).
2. Upload all files from this folder (`index.html`, `manifest.json`, `sw.js`, `version.json`, `icon-192.png`, `icon-512.png`, `README.md`) to the root of the repository.
3. Open **Settings -> Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. Open your live `https://<username>.github.io/<repo>/` URL in Chrome, Edge, or Safari and click **Install App**.

## Pushing Future Updates

Whenever you upload an updated build to GitHub:
1. Bump `"version"` and `"cache"` in `version.json` (for example `v1.0.0` -> `v1.1.0`).
2. Match `APP_VERSION` / `CACHE_NAME` in `index.html` and `CACHE` in `sw.js`.
3. Installed PWAs automatically fetch `version.json` from GitHub, clear old caches, and reload to the new release.
