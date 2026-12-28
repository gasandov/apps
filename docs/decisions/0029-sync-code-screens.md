# 0029. QR link, secure storage and copy button for the sync code

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decided by:** owner

## Context
The screens of the sync code (S5) need a way to pass a code of 28 letters and numbers to another device, and a place to keep it on each one ([0024](0024-sync-code-and-google.md)). It must stay at US$0.

## Options considered
**Passing the code**
1. **A QR with a link, plus copy and paste:** the phone's own camera opens the web version with the code filled in. Needs a small library without dependencies to make the QR (`uqr`), drawn with `react-native-svg`, which the app already has. In the installed app the code is pasted or typed.
2. **The same, plus scanning inside the app:** needs camera permission and a much larger library (`expo-camera`).
3. **No QR:** only copy, paste or type.

**Keeping it on phones**
1. **Secure storage:** Expo's `expo-secure-store`.
2. **With the app's other data:** no library, less protected.

**A copy button**
1. **Yes:** Expo's `expo-clipboard`.
2. **No:** people select the text by hand.

## Decision
The owner chose the first option of each on 2026-12-26: `uqr`, `expo-secure-store` and `expo-clipboard`. All are free (MIT).

- **The link** carries the code after `#`, which browsers don't send to the server. The app takes it out of the address at once, but the browser's own history may keep the address that was opened, which a page can't delete. The owner accepted it on 2026-12-27: recipes aren't confidential, and a device that joins keeps the code anyway. Short-lived codes in links were the other option; they can be added later, with changes to the API and the database.
- **Opening a link never joins by itself.** It fills in the code, and the person confirms: someone could send a link to their own space to receive another person's recipes.
- **On web** there is no secure storage, so the code and the token are kept with the site's data, as 0024 says.

## Consequences
- In the installed app, a scanned QR opens the web version, which has its own data. The screen must say to paste or type the code in the app instead.
- Scanning inside the app can be added later without changing the code or the link.
- `expo-secure-store` must keep `configureAndroidBackup: false` in `app.json`: its own backup rules would leave the recipes out of Android's backups. What it stores can't be read on another phone, so a restored one has the recipes but must join again.
- Sync has a random device ID of its own, kept with the code. CHEF's travels in backups, and two phones with the same ID would throw each other out of the space.
