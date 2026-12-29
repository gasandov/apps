# 0024. Sync code alongside Google

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** owner

## Context
Sync was planned with Google as the only way in ([0005](0005-sign-in.md)). The owner does not want customers to depend on Google for everything. It must stay at US$0 for now, and the app has no domain of its own ([0017](0017-web-hosting-cloudflare-workers-builds.md)), which reliable sign-in emails need.

## Options considered
1. **Email code:** no passwords. The email service has a free plan (Resend: 3,000 emails a month, 100 a day), but only delivers to other people from a domain we own, about US$10–15 a year.
2. **Email and password:** same domain cost for resets and verification. Password hashing likely exceeds the 10 ms of CPU on Workers Free, so it probably also needs Workers Paid (from US$5 a month).
3. **Passkeys:** US$0 on web. iOS probably needs the Apple Developer membership (US$99 a year). Passkeys are tied to the web address and are hard to recover without email.
4. **Sync code:** a secret code entered once on each device. US$0, no account and no personal data. We build it ourselves, and a lost code can't be recovered.
5. **Google only**, with email added once there is a domain.

## Decision
The owner chose **sync code + Google** on 2026-12-24. This amends 0005 and replaces the earlier choice of Google only.

- **One sync space, two ways in.** A sync space has its own random ID. A sync code or a Google account leads to a space; neither one is its ID.
- **Code:** at least 128 random bits made by the server, shown as grouped text and a QR. The server stores only its SHA-256 hash. A fast hash is enough because the code is random, not chosen by a person.
- **Devices:** joining gives each device its own token, which can be revoked and is stored hashed on the server. Phones keep the code and token in secure storage. Browsers have no equivalent, so a script running in the page could read them.
- **Showing and replacing the code:** a connected device that holds the code can show it. "Generar código nuevo" cancels the old code and disconnects the other devices.
- **Using both:** connecting Google on a synced device links its space to that account. If the account already has another space, the app asks first and then merges the two, as the amendment below says.
- **Disconnecting** a device keeps its local data.
- **Deleting against editing** (owner, 2026-12-24): if one device deletes a recipe and another edits it before they sync, the deletion wins, whichever came last. The other options were that the latest action wins, or that an edit always brings the recipe back. This one is the easiest to understand, and the case should be rare. Open tabs follow the same rule.
- **Clearing groceries** (owner, 2026-12-24): if one device clears the ticked groceries while another ticks a line before they sync, the new tick stays. The other option was that clearing wins, like deleting a recipe.
- **«Limpiar marcados» only puts items away** (owner, 2026-12-25): items added by hand move to «Comprados», like those from the menu, instead of being deleted. So a tick made on another device is never lost.
- **When the space is full** (owner, 2026-12-25): that device stops syncing and says so until space is freed; its recipes stay safe on it. The other option was to keep receiving without sending, which needs more code and leaves devices different for longer. The way out is a new space: [0032](0032-new-space-without-old-marks.md).
- **When a deletion beats an edit** (owner, 2026-12-25): the person whose edit is lost sees a short notice with the recipe's name. The other option was to say nothing.
- **Samples deleted before the first sync** (owner, 2026-12-24): a sample recipe deleted on a new device before it connects stays on the other devices, and comes back on the new one. The other option was to delete it everywhere, even where it is in use.
- **Joining again** (how it works today, not a choice of the owner, 2026-12-26): a device that disconnects and joins again counts as new, also in the same space. So a sample that it deleted while disconnected comes back, and its other deletions are sent: a recipe that it deleted while disconnected is deleted on every device. The app says so before joining. If a sample that was a favorite, planned or edited here was deleted in the space, the notice about lost edits names it, however old that use is.
- **A sample deleted on one device and used on another that joins later** (owner, 2026-12-25): the deletion wins, as with any other recipe, and the notice about lost edits names it. This happens when the space doesn't have the sample yet at the moment the first device sends its deletion, for example because that device was the first to sync. The other option was to keep a sample that was edited, a favorite or planned, with more rules to build and test.
- **Who shares a space** (owner, 2026-12-24): mostly one person with several devices. Several people at once should work, but isn't worth complex rules.
- **What syncs** (owner, 2026-12-24): recipes, favorites, the weekly menu and its «Comemos fuera» marks, the grocery list and its ticks, whether breakfast and dinner are shown, and the «Siempre tengo» list. The last two describe the household, not the device; if they differ when two devices first connect, the most recent change wins.
- **What stays on each device:** the light or dark theme, CHEF chats and recipe questions ([0033](0033-chats-stay-on-each-device.md)), photos (until S8), and development mock recipes. How they are kept out: [0028](0028-sync-through-a-relay-store.md).
- **Sample recipes** have the same IDs on every device, and time stamps from 1970, so a device that adds them late never undoes an edit or deletion made elsewhere. The stamps also depend on the sample's content (2026-12-28), so two versions of one never tie, which would leave devices different. But which version wins is chance, and it may be a mix of both. So a released sample never changes: to change one, add another with a new key.
- **Trust:** a joined device is trusted with its own space's content, so it may delete it or fill it up. It must not be able to lose or corrupt what others stored without them seeing it, crash the room again and again, do more harm after it is removed than leave the space full, or harm other spaces or CHEF.

**Limits**, approved by the owner on 2026-12-24 (how they work: [hosting.md](../hosting.md#sync-rooms-durable-objects)):

- 2,000 written rows a day per space.
- About 900 full recipes per space, so that it fits in a room's memory with room to spare. Raise it only after measuring on Cloudflare.
- 10 open connections and 200 connection tickets a day per device.
- 60,000 written rows a day for all spaces together, out of the 100,000 that the free plan shares with CHEF and imports. It protects those, not sync itself: thirty spaces that write all they may use it up, and then no space can save until 00:00 UTC.

## Amendment: joining two spaces, and phones (2026-12-28)
The first plan was that the server moved every device to the Google space and then deleted the old one. In a test, that deleted an edited sample recipe without a notice. The owner chose instead:

- **Each device moves by itself**, with the recipes and photos that it has. The other devices of the old space are told, and move when their person agrees.
- **The old space is never deleted automatically.** It stays as a copy until someone deletes it with «Eliminar mis datos de la nube».
- **A new code can take Google away** (owner, 2026-12-28): from a device that didn't get in with the space's Google account, «Generar código nuevo» also unlinks that account, and the app warns before. Otherwise somebody just disconnected could come back with it. The other option was to keep it linked.
- **Phones open Google with `expo-web-browser`**, Expo's free library for it. The other option was the phone's own browser, with a clumsier way back. It needs a new phone build. How the answer gets back safely was decided on 2026-12-29, below.
- **Better Auth stays** ([0005](0005-sign-in.md)), behind one file of ours. If its first request after a pause goes over the free plan's 10 ms of CPU on Cloudflare, we replace that file with our own code.

## Amendment: Google's logo on its button (2026-12-28)
The owner approved Google's official logo on «Continuar con Google», as an exception to the rule of theme colors only, and only there. The other option was the text alone.

- **What Google asks** ([branding guidelines](https://developers.google.com/identity/branding-guidelines), read on 2026-12-28): its own «G» with its size and colors unchanged, never without the text, in a button of the light, dark or neutral style, with the same weight as the other ways in.
- **What the app does** (`google-button.tsx`): Google's light style in the light theme and its dark one in the dark theme. The two logos are files of [Google's download](https://developers.google.com/static/identity/images/signin-assets.zip), copied as they are (icon only, square, Android and web, @4x). The button's colors are the `google` tokens of `global.css`.
- **A difference to know before Google verifies the app:** Google asks for the font Google Sans Medium, 14/20. The button uses the app's DM Sans Medium at 14/20, as another font would be one more download for everybody. If the verification doesn't accept it, add that font only for this button.

## Amendment: Google in the phone app, later (2026-12-29)
The owner chose to leave Google out of the phone app until there is a first Android build, and then to add it only there (S7.3). Until then phones use the website, or the app with the sync code. Options:

| Option | Cost | Risk |
| --- | --- | --- |
| **Wait, then Android only (chosen)**, with an address that only our app can open ([App Links](https://developer.android.com/training/app-links/about)) | US$0 | Low. Needs the first Android build, its signing key kept safe, and a test on a phone |
| The same on iPhone too (Universal Links) | US$99 a year: Apple gives the capability [only to paid members](https://developer.apple.com/help/account/reference/supported-capabilities-ios/) | Low, on iOS 17.4 or later |
| `recipes://` on both | US$0 | Another app on the phone may register the same address, and get into the account of whoever accepts its sign-in |

An iPhone app installed with a free Apple account stops working after 7 days ([Apple](https://developer.apple.com/support/compare-memberships)), so on iPhone the website is the practical way for now.

## Consequences
- Sync no longer requires an account, and the sync code can ship before any Google setup.
- Anyone with the code can see and change the recipes until it is replaced. The app must say so.
- With only a code, losing it and every connected device means losing the cloud copy. The app says this when the code is created and suggests saving it. Google gives a way back in.
- We own this security code, so creating and joining need a bot check and rate limits from the first version.
- Email codes can be added later as a third way in, once there is a domain.
