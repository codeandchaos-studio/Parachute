# Security & Privacy Policy

Parachute is built by **CODE & CHAOS** (`we build stuff.`) as a strictly **local-first, zero-telemetry** file sharing application for Windows and Android.

## 1. Local-First & Zero-Telemetry Architecture

- **Zero Cloud Servers**: Parachute never uploads your files, photos, messages, device names, avatars, or clipboard contents to any external server.
- **Zero Analytics & Zero Tracking**: There are zero analytics SDKs, zero advertising libraries, zero telemetry beacons, zero behavioral profiling scripts, and zero account walls.
- **One Optional External Request**: The built-in update checker reads the latest public release metadata from GitHub Releases to see if a newer version exists. It sends no personal or device data and can be disabled anytime under **Settings > Check Automatically on Startup**.

## 2. Exact Local Data Locations

All settings, avatars, favorites, certificates, and transfer history remain strictly on your device:

| Platform | Local Storage Location | What Is Stored |
| --- | --- | --- |
| Windows (Installed) | `%LocalAppData%\Parachute` | `settings.json`, `favorites.json`, `history.json`, local device certificate |
| Windows (Portable) | `.\Parachute-Data` beside `Parachute.exe` | Same local JSON files and certificate so the app stays portable |
| Android | App-private `SharedPreferences` (`parachute_store`) + `cacheDir/incoming` | Preferences, favorites, history, temporary `.part` staging files (cleaned automatically) |

Received files are saved into standard user folders (`Pictures/Parachute`, `Videos/Parachute` or `Movies/Parachute`, `Music/Parachute`, `Documents/Parachute`, `Downloads/Parachute/Programs`, `Downloads/Parachute/Compressed`, and `Downloads/Parachute`).

## 3. Transport & Transfer Safeguards

- **Local HTTPS Device Certificates**: Each installation generates its own RSA-2048 X.509 certificate locally and displays a short SHA-256 fingerprint under Device Identity.
- **Rotating 60-Second QR Tokens**: Every QR Drop code uses a random 8-character token that expires after 60 seconds. Expired links return `410 Gone`.
- **Optional PIN Code Gate**: Turn on **Require PIN Code** in Settings to block unwanted incoming transfers on office, campus, or public Wi-Fi networks.
- **Chunk & Single-File Integrity**: Windows chunked transfers verify every 2 MB chunk with SHA-256 digests before writing. Both Windows and Android stage incoming files into a single `.part` file (with `IS_PENDING = 1` on Android 10+) and publish only after completion so large APKs, videos, and archives arrive intact as one file.
- **Safety Guards**: Receivers enforce free-storage pre-checks (64 MB safety reserve), strict announced-size limits, sanitized filenames, path-containment checks against directory traversal, and automatic `.part` cleanup on cancel, error, or restart.

## 4. Verified OS Permissions

### Android Permissions (`AndroidManifest.xml`)

| Permission | Why It Exists |
| --- | --- |
| `INTERNET` | Direct HTTP/HTTPS transfers with nearby devices on your local Wi-Fi or hotspot, plus optional update checks. |
| `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` | Detects local Wi-Fi IPv4 addresses and mobile hotspot links for discovery. |
| `CHANGE_WIFI_MULTICAST_STATE` | Allows UDP multicast discovery so nearby phones and PCs appear quickly in Nearby Radar. |
| `FOREGROUND_SERVICE` | Keeps active transfers running smoothly while transferring large files. |
| `POST_NOTIFICATIONS` | Shows transfer status and Quick Settings tile feedback. |
| `CAMERA` (optional) | Used strictly offline inside **QR Drop** to scan another device's QR code. |
| `READ_EXTERNAL_STORAGE` (Android 12 and lower) / `READ_MEDIA_IMAGES` | Lets the one-tap **Screenshot** action queue your latest screenshot. |
| `WRITE_EXTERNAL_STORAGE` (Android 9 and lower) | Saves received files on older Android versions (Android 10+ uses Scoped Storage / MediaStore). |
| `REQUEST_INSTALL_PACKAGES` | Opens the standard Android installer when you tap **Update Now** after verifying a newer release APK. |

### Windows Integrations

- **File Explorer Right-Click Menu** (optional, toggle in Settings): Adds **Send with Parachute** under `HKCU\Software\Classes` (no admin required).
- **Start at Boot** (optional, toggle in Settings): Uses `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` with `--background` so RAM stays low in the tray.
- **Local Network Port**: Listens on TCP/UDP port `53317` (configurable in Settings) and multicast group `224.0.0.167`.

## 5. Verifying Download Integrity

Always install Parachute from the Official Portal (`https://parachute.codeandchaos.dpdns.org/`) or official studio release channels.

Every official release includes `SHA256SUMS.txt`. To verify your downloaded file on Windows PowerShell:

```powershell
Get-FileHash .\Parachute-Setup-1.2.0.exe -Algorithm SHA256
```

Compare the output hash (case-insensitive) against the matching line in `SHA256SUMS.txt`. Parachute's built-in updater also performs this SHA-256 verification automatically before applying any update.

## 6. Responsible Vulnerability Disclosure

If you discover a security issue, privacy concern, or unexpected network behavior in Parachute:

1. **Email**: `codeandchaos.studio@gmail.com` with the subject `[Parachute Security]`.
2. **Include**: Affected version (`Windows` or `Android`), clear reproduction steps, and any proof-of-concept details.
3. **Please do not** open public issues disclosing unpatched security flaws before our team can verify and release a fix.

We acknowledge valid reports promptly and publish plain-language advisories alongside patched releases.

For our public privacy disclosure page, visit: `https://codeandchaos.dpdns.org/privacy/parachute`.
