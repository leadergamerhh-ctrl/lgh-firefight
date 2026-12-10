Test-only files for `tests/updater.rs`.

- `test-only.key.pub`: a throwaway signing key's public half. Its private half was deleted right after signing the two
  payloads below. It is NOT Firefight's update key (that one is in `tauri.conf.json`; its private half is only in CI).
- `payload.bin` + `.sig`: signed with the test key for version 2.0.0.
- `payload-old.bin` + `.sig`: signed with the test key for version 1.5.0 (used to check an old build can't be passed
  off as a new one).
- `payload-unversioned.bin` + `.sig`: signed with the test key but no version (refused: `requireSignedVersion`).
- `latest.json`: the manifest `scripts/release-manifest.mjs` writes (its test checks it still matches).
