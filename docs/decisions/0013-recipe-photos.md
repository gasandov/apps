# 0013. Recipe photos: picking, size and on-device storage

- **Date:** 2026-12-19
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
Each recipe has one photo, taken with the camera or picked from the gallery
(spec task 5). The app is local-first (0008): guests keep their photos on their
own device, web included. Once sync exists, signed-in users get their photos on
every device "with a resolution that looks great but loads fast".

The picker only hands back a temporary photo: a full-size file in the phone's
cache, which the system may clear, or a blob URL on web, which is gone after a
reload. At the time, the web store lived in localStorage (about 5 MB), and it is
rewritten on every change, so photos can't go inside it. It has since moved to
IndexedDB ([0025](0025-web-storage-indexeddb.md)), in a database of its own.

## Options considered
1. **Copy on phone, keep in the browser on web.** The phone moves the photo
   into the app's documents folder, and web saves it in the browser. Free.
   Photos last, and the store stays small.
2. **Save the picker's URI as is.** Least code, but photos get lost on both
   platforms.
3. **Phone only, no photos on web until sync.** Keeps web simple, but guests
   can't add photos on web.

Shrinking photos: either add `expo-image-manipulator` (free, part of the Expo
SDK) or keep phone photos at full size (several MB each), which slows the list
and future sync.

## Decision
The owner approved `expo-image-picker` ("Apruebo la nueva librería"), chose
option 1 (one photo per recipe, guests keep their photos on the device), and
approved adding `expo-image-manipulator`.

- **Picker:** `expo-image-picker`, with Spanish iOS permission texts in
  `app.json` and the microphone permission turned off (no video).
- **Size:** every kept photo is a JPEG (quality 0.8) whose longest side is at
  most 1600 px (`PHOTO_MAX_SIDE`).
- **Phone:** `expo-image-manipulator` shrinks the photo, and `expo-file-system`
  (already part of Expo, now a direct dependency) moves it to
  `documents/photos/<uuid>.jpg`. The recipe's `photoUri` is `photo:<uuid>.jpg`,
  not the full path, because iOS can move the app's folder on updates and
  restores.
- **Web:** a canvas shrinks the photo, and it is saved in IndexedDB (database
  `recipes-photos`). The recipe's `photoUri` is `photo:<uuid>`.
- `usePhotoSource` turns a `photo:` URI into something an image can show: the
  file's current path on phones, a blob URL on web. Web links (`https://…`)
  are saved and shown as they are.
- A photo is kept only when the recipe is saved, so a cancelled form leaves no
  file behind. Replacing or removing a photo, or deleting the recipe, deletes
  the old file.

## Consequences
- Photos survive cache clears and page reloads, and the TinyBase store holds
  only short URIs.
- The recipe list shows photos in a grid (owner's choice, 2026-12-19): two
  columns on phones, three or four on wide screens. Each kept photo also gets
  a thumbnail (longest side 600 px, `THUMBNAIL_MAX_SIDE`), saved next to it as
  `<uuid>.thumb.jpg` on phones and `<uuid>.thumb` on web, so the grid never
  loads 1600 px photos. Photos kept before thumbnails existed show at full
  size. Deleting a photo deletes its thumbnail.
- Sync (0009) must upload photos to R2. `photo:` URIs are local to one device,
  so `photoUri` never syncs ([0028](0028-sync-through-a-relay-store.md)): it is
  always this device's own copy. The photos in the cloud have a table of their
  own ([0034](0034-photos-in-the-cloud.md)).
