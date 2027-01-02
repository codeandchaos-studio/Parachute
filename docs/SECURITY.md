# Security & Privacy Model

The complete security architecture, verified Android and Windows permissions, binary checksum verification guide, and responsible disclosure policy live in the root [`SECURITY.md`](../SECURITY.md).

## Quick Summary

- **Zero Cloud & Zero Tracking**: All discovery, QR code rendering, and file transfers stay on your local Wi-Fi or direct hotspot.
- **Transport Safety**: Local RSA-2048 HTTPS certificates, 60-second rotating QR tokens, optional PIN gate, and SHA-256 chunk verification.
- **Single-File Integrity**: Incoming transfers stage into one `.part` file (`IS_PENDING = 1` on Android 10+) with free-space and path-containment guards before publishing once.
- **Disclosure Contact**: `codeandchaos.studio@gmail.com`
