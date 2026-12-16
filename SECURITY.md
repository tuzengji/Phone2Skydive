# Security

Please [report security issues privately](https://github.com/tuzengji/Phone2Skydive/security/advisories/new). Include your version, connection mode, impact and a minimal example with dummy data. If the form is unavailable, ask the maintainer for a private channel without posting details.

Use the latest beta. A paired device can issue commands to an unlocked Mac, read chat history, request screenshots and change settings. Keep a person at the Mac for consequential actions.

- Use direct HTTP only on a trusted, isolated network. It exposes messages and credentials to anyone who can read the traffic.
- A self-hosted relay terminates HTTPS. Use a server you control. The relay can read and change what passes through it.
- Keep pairing codes, local data, task titles, screenshots and logs private. The Home Screen app and Safari can hold separate sessions.
- Revoke a single device in the Mac menu or with `./p2s revoke ID`. Use `./p2s disconnect` to invalidate all sessions. Review the Mac before retrying an uncertain request.
- For an incident, stop the service, review the affected Mac, and clear site data on affected devices. Revocation cannot recall data a device has already received.

The downloadable Apple silicon beta is ad hoc signed and has no Apple notarization. Verify its SHA-256 checksum against the release. Build from source if you prefer to inspect the code first.
