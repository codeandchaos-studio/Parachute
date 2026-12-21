# Security & Privacy Model

## Local-First Design

Parachute has zero cloud backend, zero analytics SDKs, zero user accounts, and zero external requests. All device discovery, QR generation, and file transfers happen exclusively inside your local network.

## Transport Protection

- **HTTPS with Device Certificate**: Each installation generates a local RSA-2048 X.509 certificate and displays a short SHA-256 fingerprint under your device identity.
- **Rotating 60-Second QR Tokens**: Every QR Drop session uses an 8-character random token valid for 60 seconds. Once expired, the server responds with `410 Gone`.
- **Optional PIN Gate**: Enable **Require PIN Code** in Settings to protect incoming transfers on shared office, campus, or cafe Wi-Fi.
- **Per-Chunk Integrity Verification**: Files transfer in 2 MB chunks accompanied by SHA-256 digests so corrupted bytes are rejected immediately.

## Data Storage

- **Installed Windows**: `%LocalAppData%\Parachute`
- **Portable Windows**: `.\Parachute-Data` beside the executable
- **Android**: App-private `SharedPreferences` plus standard MediaStore user folders
