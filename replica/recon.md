# Parachute Architecture Map

Product: **Parachute** (`Files, Free to Fly.`) by **CODE & CHAOS**
Platforms: **Windows x64** (Setup + Portable) and **Android** (APK)

## 1. Screens

| ID | Screen | Navigation | Purpose |
| --- | --- | --- | --- |
| S01 | Nearby Radar | Default | Orbital device discovery, peer avatars, incoming previews, quick actions, hotspot indicator |
| S02 | Send Deck | Rail / Dock | Queue files, folders, screenshots, clipboard text/images, and send directly to a receiver |
| S03 | QR Drop | Rail / Dock | Rotating 60-second offline QR code generator with countdown timer and QR connect input |
| S04 | Favorites | Rail / Dock | Pinned devices for quick sending, direct refresh, and clipboard sync |
| S05 | History | Rail / Dock | Local transfer log with sender avatar, file status, copy text, and open folder actions |
| S06 | Settings | Rail / Dock | Name, 26 boy/girl avatars or custom photo upload, Smart Auto-Sort, PIN, HTTPS, Explorer menu, tray |
| S07 | Transfer Modal | Overlay | Live progress, speed, verified 2 MB chunk readout, Pause/Resume, and Cancel |

## 2. Transport Routes (`/api/parachute/v2/`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/parachute/v2/info` | Device alias, avatar, version, model, fingerprint, and port |
| POST | `/api/parachute/v2/register` | Mutual peer registration and discovery response |
| POST | `/api/parachute/v2/prepare-upload` | Sends file manifest with thumbnail previews and PDF page counts |
| POST | `/api/parachute/v2/upload` | Streams chunked uploads with `offset` and per-chunk `sha256` verification |
| POST | `/api/parachute/v2/cancel` | Aborts active session |
| POST | `/api/parachute/v2/clipboard` | Bidirectional clipboard sync for trusted Favorites |
| POST | `/api/parachute/v2/prepare-download` | Token-checked manifest for rotating QR Drop downloads |
| GET | `/api/parachute/v2/download` | Serves queued files/text while the 60-second QR token is valid |
| GET | `/q/{token}` | Browser landing page for rotating QR Drop (returns 410 after expiry) |

Discovery uses UDP multicast on `224.0.0.167:53317` with automatic subnet probe fallback and router-free hotspot detection (`192.168.137.*`, `192.168.43.*`, `192.168.49.*`).
