# Releases

## 0.1.0-beta · 2026-12-16

- Apple silicon menu app with a bundled runtime, QR pairing and device controls.
- English and Simplified Chinese for the phone, Mac menu and command-line controls.
- Per-browser sessions. Re-pair existing devices after upgrading. A phone can sign itself out. Only the Mac manages other devices.
- Draft preservation, a visible length limit and request tracking for duplicate deliveries.
- An empty task title produces an unconfirmed result. Check the Mac before repeating a task.
- An occupied tunnel port now causes a retry without terminating another service.
- A bilingual [interactive simulation](https://phone2skydive.shouyulove.cn/) runs on sample files.

### Known limits

The Mac needs to stay awake and unlocked. Replies depend on local task titles and may be incomplete after Skydive updates. Direct Wi-Fi uses plain HTTP. The Mac package lacks Developer ID signing and notarization. Physical iPhone notification delivery and in-page speech recognition are unverified.
