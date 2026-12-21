<p align="center">
  <img src="assets/brand/parachute-lockup.png" alt="Parachute - Files, Free to Fly." width="540" />
</p>

<h3 align="center">
  <strong>CODE &amp; CHAOS</strong> | <code>we build stuff.</code><br />
  Private, fast local-network file, photo, clipboard, and rotating QR sharing for Windows and Android.
</h3>

<p align="center">
  <img alt="Studio" src="https://img.shields.io/badge/STUDIO-CODE%20%26%20CHAOS-272321?style=flat-square&labelColor=272321&color=C84435" />
  <img alt="Price" src="https://img.shields.io/badge/PRICE-%240.00%20FOREVER-272321?style=flat-square&labelColor=272321&color=862F29" />
  <img alt="Privacy" src="https://img.shields.io/badge/TELEMETRY-ZERO-272321?style=flat-square&labelColor=272321&color=C84435" />
  <img alt="Platforms" src="https://img.shields.io/badge/PLATFORMS-WINDOWS%20%7C%20ANDROID-272321?style=flat-square&labelColor=272321&color=862F29" />
  <img alt="Version" src="https://img.shields.io/badge/VERSION-1.0.1-272321?style=flat-square&labelColor=272321&color=F3E9D8&logoColor=272321" />
</p>

```text
+----------------------------------------------------------------------+
|  CODE & CHAOS  ::  PARACHUTE  ::  Files, Free to Fly.                |
|  ------------------------------------------------------------------  |
|  Status     : Released (v1.0.1)                                      |
|  Platforms  : Windows x64 (Setup + Portable) | Android (APK)         |
|  Transport  : Direct LAN HTTPS/HTTP + UDP Multicast (224.0.0.167)    |
|  Security   : Rotating 60-Second QR Tokens + Chunk SHA-256 Checks    |
|  Storage    : Local-First Only (Zero Cloud, Zero Account Walls)      |
|  Access     : View-Only Source (All Rights Reserved)                 |
+----------------------------------------------------------------------+
```

## Why Parachute Exists

Moving photos, screenshots, large videos, or copied text between a Windows PC and an Android phone should feel instant and private. Parachute skips cloud uploads, chat self-messages, accounts, and cables. Everything travels directly between your devices over local Wi-Fi or a direct hotspot link.

## Core Capabilities

- **Nearby Radar & Custom Avatars**: Choose from 26 built-in boy and girl avatars or upload your own photo in Settings. Your avatar and device name appear live across every nearby Parachute device.
- **Rotating 60-Second QR Drop**: Built-in offline QR code generator for direct Android-to-PC and PC-to-Android sharing. Every code expires after 60 seconds and rotates automatically for privacy.
- **Zero-Open OS Integration**:
  - **Windows**: Right-click any file or folder in File Explorer and pick **Send with Parachute**, plus **Send Latest Screenshot** inside the system tray menu.
  - **Android**: **Quick Settings Tile** to toggle Parachute on or off from the shade, plus native Share Sheet integration.
- **Pause, Resume & Direct Hotspot**: Chunked 2 MB verified transfers with SHA-256 chunk integrity and pause/resume controls, plus router-free hotspot detection.
- **Rich Previews & Smart Auto-Sort**: See thumbnail previews for incoming photos and page counts for PDFs before accepting. Smart Auto-Sort organizes photos into Pictures, videos into Videos, documents into Documents, and other files into Downloads/Parachute.
- **Shared Clipboard Sync & Screenshot Drop**: Send copied text or images directly from the clipboard, toggle automatic clipboard sync with trusted Favorites, or grab your latest screenshot in one tap.
- **Automatic In-App Updates**: Checks official GitHub Releases automatically, stays silent when up to date, verifies SHA-256 checksums before updating, and preserves all saved settings, avatars, favorites, history, and downloaded files.

## Specifications

| Property | Detail |
| --- | --- |
| User Cost | $0.00 Free Forever (no tiers, no ads, no paywalls) |
| Telemetry | Zero analytics, zero tracking endpoints, zero background beacons |
| Account Requirement | None |
| Theme | Clean light canvas with 40% balanced purple gradient wash |
| Transport | Direct LAN HTTPS/HTTP (`/api/parachute/v2/`) + UDP `224.0.0.167:53317` |
| Windows Storage | `%LocalAppData%\Parachute` (installed) or `.\Parachute-Data` (portable) |
| Android Storage | MediaStore folders (`Pictures`, `Movies`, `Documents`, `Downloads/Parachute`) |
| Maintainers | Independent collective of three developers at CODE & CHAOS |
| License | CODE & CHAOS Source-Available View-Only License (All Rights Reserved) |

## Brand Assets

<p align="center">
  <img src="assets/brand/parachute-symbol.png" alt="Parachute Symbol" width="108" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="assets/brand/parachute-wordmark.png" alt="Parachute Wordmark" width="320" />
</p>

## Official Downloads

Download official verified binaries from the [Releases page](https://github.com/codeandchaos-studio/Parachute/releases/latest):

| Platform | Package | Filename Pattern | Notes |
| --- | --- | --- | --- |
| Windows x64 | Setup Installer | `Parachute-Setup-[version].exe` | Branded purple installer with Desktop, Start Menu, Explorer menu, boot start, and Uninstaller |
| Windows x64 | Portable Binary | `Parachute-Portable-[version].exe` | Single standalone file, runs from any folder or USB drive |
| Android | Release APK | `Parachute-[version].apk` | Optimized signed release APK with Quick Settings Tile and Share menu |
| Verification | Checksums | `SHA256SUMS.txt` | SHA-256 digest for every official release binary |

> [!TIP]
> Cross-platform builds for macOS (`.dmg`) and Linux (`.AppImage`) are planned under active engineering.

## Security & Privacy

> [!IMPORTANT]
> Parachute runs entirely on your local network with zero cloud servers, zero accounts, zero analytics, and zero behavioral tracking.

- **Device Certificates**: Each install creates its own local RSA-2048 X.509 certificate and displays a SHA-256 device fingerprint under Device Identity.
- **Rotating QR Tokens**: QR Drop tokens expire automatically every 60 seconds and return `410 Gone` once expired.
- **Optional PIN Gate**: Enable **Require PIN Code** in Settings on shared office, campus, or public Wi-Fi networks.
- **Integrity Verification**: File transfers verify 2 MB chunks with SHA-256 digests, and every release download is verified against `SHA256SUMS.txt`.
- **Update Privacy**: In-app update checks send zero personal or device data and can be disabled anytime in Settings.

See [`docs/SECURITY.md`](docs/SECURITY.md) and [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) for complete documentation.

## License

Copyright (c) 2026 CODE & CHAOS. All Rights Reserved.

> [!CAUTION]
> This repository is published strictly under the **CODE & CHAOS Source-Available View-Only License** for architectural inspection, security verification, and audit purposes only.

Unauthorized cloning, copying, forking, mirroring, scraping, pull requests, modification, redistribution, commercial use, relicensing, or reverse engineering of compiled binaries is strictly prohibited. All repository rights are reserved exclusively to CODE & CHAOS.

See [`LICENSE`](LICENSE) for full terms.
