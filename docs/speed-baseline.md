# Speed baseline of the web app

Step 1 of task D5 of the [spec](specs/recipes-v1.md): how fast the production web build is before changing anything, and what that justifies. Measured on 2026-12-28, at commit `aa23a9c`.

## How to repeat it

From `apps/recipes`, with Node 24 and Chrome installed (`CHROME_PATH` if it isn't in the usual place on a Mac):

```sh
npx expo export --platform web --source-maps --output-dir /tmp/speed-site
node scripts/speed/measure.mjs /tmp/speed-site
```

It takes about 9 minutes, or 3 with `--runs 1`. `--only bytes|start|parts|use` runs one part, `--recipes 1000` one size, and `--runs`, `--cpu` and `--json <file>` change the rest. It serves the export itself, with nothing to install, and Chrome can't reach any other server.

- **Phone:** headless Chrome 159 on an Apple M4 Pro with the CPU slowed 4 times. That is still quicker than many mid-range phones: with 8 times, the times of the processor double or more.
- **Connection:** "Slow 4G" of the devtools: 1.44 Mbps down, 0.675 Mbps up and 562.5 ms added to each request. HTTP/1.1, without the time to connect.
- **Server:** what Workers does by default: `max-age=0, must-revalidate` with an `ETag`, and Brotli at level 4, which is our assumption for what Cloudflare compresses as it serves it (gzip is 3% larger for the scripts). A `_headers` file in the export is followed.
- **Recipes:** the 3 samples plus the mock recipes, made with the app's own code and put in IndexedDB. No photos. 0 recipes is a new device. A first visit has nothing cached; a repeat visit is the third or later.
- **Runs:** 5 of each; medians. The time of the list moved by 4% at most between runs; ranges are given for what is shorter. Another job was running on the computer (load 2 to 12), and an earlier series gave the same times for the list within 2%.

## Results

Milliseconds since the visit began, first visit / repeat visit, unless it says otherwise.

| What                                          | 0 recipes     | 100 recipes   | 1,000 recipes          |
| --------------------------------------------- | ------------- | ------------- | ---------------------- |
| Scripts downloaded                            | 5,698 / 1,729 | 5,707 / 1,726 | 5,697 / 1,731          |
| First paint with content (the spinner)        | 6,008 / 1,892 | 6,028 / 1,924 | 5,984 / 1,860          |
| Saved recipes read from IndexedDB             | 6,036 / 1,869 | 6,030 / 1,846 | 5,983 / 1,848          |
| Fonts downloaded                              | 8,182 / 2,475 | 8,205 / 2,448 | 8,156 / 2,450          |
| **The list shows recipes**                    | 8,342 / 2,622 | 8,401 / 2,610 | **8,462 / 2,756**      |
| Largest paint                                 | 8,328 / 2,604 | 8,388 / 2,592 | 8,444 / 2,732          |
| No long task left, so a press answers at once | 8,342 / 2,622 | 8,401 / 2,610 | 9,428 / 3,574          |
| Longest task                                  | 135 / 115     | 147 / 134     | 534 / 534              |
| Total blocking time, whole visit              | 207 / 74      | 275 / 102     | 939 / 837              |
| Received, without the HTML (6.6 KB)           | 1,143 / 4.5 KB | 1,141 / 4.5 KB | 1,141 / 4.5 KB        |
| Typing a letter in the search: until painted  |               |               | 144 (144 to 168)       |
| Turning on a filter: until painted            |               |               | 144 (144 to 160)       |
| Opening a recipe: first time / again          |               |               | 786 / 151              |
| Going back to the list                        |               |               | 89                     |
| Marking a favorite: blocked / on disk after   |               |               | 180 / 217              |
| Saving an edit: blocked / on disk after       |               |               | 507 (499 to 594) / 575 |
| Written to IndexedDB for each change          |               |               | 3.95 million characters |

**Bytes of the first screen** (sent; in brackets, uncompressed): scripts 805 KB (3,303), fonts 285 KB (661), CSS 8 KB (51), HTML 6.6 KB (21). About 42 KB more are the scripts of the other tabs, right after.

- **Scripts:** `entry` 331 KB, `__common` 262, `_layout` 206, `index` 4, the runtime and another `_layout` 2. On demand: backup 23, QR 21, Ajustes 21, sync 19, Menú 10, Compras 7.
- **Packages** (each one's share of its script): react-native-reanimated 133 KB, expo-router 126, our code 86, react-native-web 80, react-native-gesture-handler 56, react-dom 53, react-aria 46, culori (from uniwind) 33, tinybase 25, gluestack core 22, expo-audio 11.
- **Fonts:** Font Awesome Solid 167 KB and Regular 27, for 33 icons in all; three weights of DM Sans, 30 each. Nothing asks for the other 16 fonts of the export.
- **Loaded and not needed:** no screen uses gestures or reanimated. `GestureHandlerRootView` in `_layout.tsx` brings both, 189 KB. Almost half of the code loaded (about 1.5 of 3.2 MB) never runs at the start.

**The start with 1,000 recipes**, by the profiler, which is a bit slower: of 2.3 s of work, 0.53 s are the browser's own (layout, painting), 0.52 React and the screens, 0.50 building the store, 0.46 copying whole tables for the hooks that read them, 0.10 taking the JSON apart, 0.10 garbage and 0.04 running the scripts. Reading IndexedDB takes 2 ms. There are no TinyBase indexes; sorting and filtering the list takes under 20 ms. The second after the list is for the other tabs, which `lazy: false` mounts once their scripts arrive.

**In use**, copying tables is 46% of the time of typing five letters, against 1% for the search, and 59% of saving an edit. `useTable` copies the whole table for each component, and again each time one renders.

**With sync on** (read in the code, not measured in Chrome): after the list shows, it loads 19 KB, asks for a ticket and opens a socket. For each connection it copies the store into a second one, in one go. In Node that takes 1.8 times what loading the saved recipes takes, so about 1 s blocked on this phone with 1,000 recipes.

## After the smaller downloads (step 3 of D5)

Same phone and connection, 100 recipes, medians of 5 runs, first visit / repeat visit. "Before" is the table above.

| What                                   | Before         | After step 3   |
| -------------------------------------- | -------------- | -------------- |
| First paint with content (the spinner) | 6,028 / 1,924  | 5,152 / 788    |
| **The list shows recipes**             | 8,401 / 2,610  | 5,467 / 984    |
| Longest task                           | 147 / 134      | 165 / 156      |
| Received, without the HTML             | 1,141 / 4.5 KB | 701 / 0 KB     |
| Scripts of the first screen, sent      | 805 KB         | 579 KB         |
| Fonts, sent                            | 285 KB         | 71 KB          |

- **Cache:** files with a hash in their name are kept for a year (`public/_headers`), and `site/worker.ts` answers 404 for one that is missing. Tried with the local Workers runtime and two versions of the app: a deploy and a rollback with the page open, and a page whose files haven't arrived.
- **Fonts:** DM Sans whole, as WOFF2, and only the 33 icons of Font Awesome. The page itself asks for them, so they arrive long before the scripts end.
- **Gestures:** no gesture-handler nor reanimated on web.

## After the skeleton (step 2 of D5)

Same measurements, first visit / repeat visit. "First paint" is new in the script, so there is no earlier number: until now the page was blank, then showed a spinner at the first paint with content.

| What                                | After step 3 | After step 2 too |
| ----------------------------------- | ------------ | ---------------- |
| **First paint: the skeleton**       | not measured | 1,344 / 612      |
| First paint with content (the list) | 5,152 / 788  | 5,352 / 912      |
| **The list shows recipes**          | 5,467 / 984  | 5,366 / 919      |
| Longest task                        | 165 / 156    | 143 / 104        |

- Browsers don't count plain shapes as content, so "first paint with content" is now the list itself.
- **Fonts:** preloading them, as Expo does by itself, delays the skeleton by about 100 ms (1,444). With no preload they arrive at 5.9 s, after the list, whose text can't be read until then. So the page asks for them right after the skeleton is painted: 1,344, and they are there at 2.6 s.

## Conclusions

Gains are for this connection, tried on edited copies of the export with 100 recipes unless it says otherwise.

1. **Step 2, skeleton: yes.** The page is empty for 6.0 s, though its HTML has arrived in 0.6. A test skeleton showed at 1.35 s (1.2 on repeat). It doesn't make the list come sooner. Risk: it must match the saved theme and go away without a jump.
2. **Step 3, cache of files with a hash in their name: first, as it is one `_headers` file.** Repeat visits go from 2.76 to 1.62 s with 1,000 recipes. Risk: a missing script is answered with the page itself, which must not be kept for a year; check it on a preview.
3. **Step 3, fonts: yes.** Only the 33 icons and the Latin letters: 285 to about 58 KB, 1.35 s less. Asking for them in the HTML: 0.5 s less in both visits, but the first paint comes 1.6 s later without step 2. Risk: a new icon missing from the file, so a test must compare it with `icon.tsx`.
4. **Step 3, no gesture handler on web: yes.** 197 KB and 1.2 s less, from one line. Risk: low, but check the select sheets and dialogs.
5. **All of the above together:** the list at 5.9 s instead of 8.4, and at 0.92 instead of 2.61 on repeat visits.
6. **Step 4, one shared copy of each table: yes, in `store/hooks.ts`.** By the profile, up to 20% less work at the start with 1,000 recipes, 46% less in the search and 59% less when saving. Risk: a stale copy would show old recipes, so it needs tests. With 100 recipes nobody would notice.
7. **Step 4, later and only if a real phone needs it:** mount the other tabs when the page is idle, and load a recipe's screen in advance (its first press shows nothing for 0.8 s).
8. **Not worth it:** TinyBase indexes, a faster search, a virtual list (it already makes only 62 cards), other ways to read IndexedDB, and splitting react-dom, expo-router or react-native-web.
9. **Not justified yet:** saving only what changed. Each change writes everything, 4 MB with 1,000 recipes and 8 MB once any text has an emoji or something was deleted (one such character makes Chrome store all the text with two bytes each), but it blocks for only 0.1 s, and that code protects the recipes.
