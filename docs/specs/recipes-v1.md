# Recipes app — v1 spec

- **Status:** Approved
- **Owner approval:** 2026-12-18 (PRs 2 and 3 merged). Voice dictation added 2026-12-19 (PR 18).

## Goal
Let one person (later, many) keep their recipes in one place, plan the week's meals in a few taps, and walk into the store with a complete grocery list. An AI agent, CHEF, can suggest a full week on demand, and recipes can be imported from Instagram and Facebook posts.

## User stories
- As a user, I can use the whole app right away, with no sign-up or sign-in. My data stays on my device.
- As a user, I can optionally sign in to sync my recipes, favorites and menus across my devices.
- As a user, I can add, edit and delete recipes, each with ingredients, steps, cuisine, course and the number of servings the quantities make.
- As a user, I can filter recipes by cuisine, ingredient, course and favorites, and search by name.
- As a user, I can mark recipes as favorites and see them in one list.
- As a user, I can build a weekly menu with as many dishes as I want, including sides and desserts, choosing the servings for each.
- As a user, I see every recipe in the menu with quantities scaled to the servings I chose.
- As a user, I get a grocery list for the week that adds up the same ingredient across dishes, and I can tick items off while shopping.
- As a user, I can ask CHEF to generate a weekly menu, review it, swap dishes, and save it.
- As a user, I can ask CHEF any cooking question.
- As a user, I can share an Instagram or Facebook link together with the caption text, a screenshot, or the saved video, and get a draft recipe to review, or be told to enter it by hand.
- As a user, I can dictate a recipe aloud instead of typing it, and get a draft recipe to review and correct before it is saved (owner, 2026-12-19).

## Screens and flows
Spanish titles as they will appear (final wording reviewed by `spanish-ui-checker`).

| Screen | Main actions |
|---|---|
| **Recetas** | Photo grid (name below each photo; two columns on phones, three or four on wide screens), search, filters (Cocina, Ingrediente, Tiempo, Favoritas), add button |
| **Detalle de receta** | Ingredients scaled to chosen servings (selector "Porciones"), steps, favorite, edit, delete, add to menu |
| **Nueva receta / Editar receta** | Title, cuisine, course, base servings, ingredients (quantity, unit, name, note), steps, photo, source link |
| **Favoritas** | Favorite recipes: a «Favoritas» filter chip on Recetas, combinable with the other filters (owner, 2026-12-19) |
| **Menú semanal** | Week view by day; **comida** is the default meal, desayuno and cena can be turned on; add dish with servings and course (plato fuerte, guarnición, postre, …); "Generar con CHEF" |
| **Lista de compras** | Ingredients for the week, grouped by store section, with totals; tick off; add extra items |
| **CHEF** | Chat with CHEF; generate a week with preferences (cuisines, days, servings, restrictions) |
| **Importar receta** | Share or paste a link, then add the caption text, a screenshot or the saved video; draft for review or "Captura la receta manualmente" |
| **Dictar receta** | Opened from "Dictar receta" on Nueva receta. Record button with timer (up to 5 minutes) and "Detener"; live text while speaking when the device recognizes speech; then "Creando tu receta…"; then the same draft review as Importar receta ("Revisa tu receta"), with "Guardar" and "Descartar". If nothing usable comes out: "No entendimos la receta. Intenta de nuevo o captúrala manualmente" |
| **Ajustes** | Preferences, CHEF model switch, and an optional "Sincronizar entre dispositivos" section to sign in with Google (Apple later) or sign out |

## Data
**Local-first** ([0008](../decisions/0008-local-first-optional-sign-in.md)): all data lives on the device in a TinyBase store (expo-sqlite on phones, browser storage on web, [0009](../decisions/0009-tinybase-sync.md)) and the app works fully without an account. Every record has a client-generated UUID. On first sign-in, local data is merged into the user's sync room on Cloudflare Durable Objects.

- **recipe**: id, user_id, title, description, cuisine, course, base_servings, prep_minutes, cook_minutes, steps (ordered list), photo (one per recipe; local file on device, IndexedDB on web, at most 1600 px, plus a 600 px thumbnail for the grid; uploaded to R2 only when sync is on), source_url, source_type (manual | instagram | facebook | voice), created_at, updated_at.
- **recipe_ingredient**: recipe_id, position, quantity (nullable), unit, ingredient_name, note, scalable (false for "al gusto").
- **ingredient**: canonical name, store section; used to merge the grocery list and power the ingredient filter.
- **favorite**: user_id, recipe_id.
- **menu**: id, user_id, week_start (date), generated_by (user | chef).
- **menu_item**: menu_id, day, meal, course, recipe_id, servings (for each day), days (how many days in a row it is eaten, from `day`; cooked once, shown as "Sobras" after the first day; default 1).
- **meal_out**: menu_id, day, meal: a meal marked «Comemos fuera» (owner, 2026-12-19); it has no dishes and adds nothing to the grocery list.
- **grocery_item**: menu_id, ingredient, total_quantity, unit, checked, extra (true for items added by hand).
- **import_job**: id, user_id, url (empty for dictation), input_type (text | image | video | voice), status, result recipe_id, error. Uploaded screenshots, videos and voice recordings are stored in R2 temporarily and deleted after the import finishes.

## Rules and edge cases
- **Scaling:** factor = chosen servings ÷ base servings (e.g. 500 g pasta makes 4; 8 servings → 1 kg). Non-scalable lines ("sal al gusto") are shown unchanged. Results are rounded to sensible steps per unit (e.g. grams to 5 g, eggs and pieces to whole or half units).
- **Units:** convert within a family (g↔kg, ml↔l) and show the most readable one. Grocery totals add only compatible units; incompatible ones are listed separately.
- **Dishes over several days (owner, 2026-12-19):** a dish is cooked once and eaten on `days` days in a row (not past Sunday). The grocery list buys the recipe scaled to servings × days, once. "Ver receta" opens it scaled the same way.
- **Grocery list:** regenerated when the menu changes; ticked items and extras are kept. A ticked item whose total grows comes back unticked with the new total, so the difference gets bought; a total that stays the same or shrinks stays ticked (owner, 2026-12-19). The same ingredient merges ignoring case, accents and plurals ("chiles poblanos" with "chile poblano"). "Al gusto" ingredients are listed once without an amount, unless another dish gives them one. Tazas, cucharadas and pieces only add to the same unit; they are not converted to grams or millilitres.
- **Store sections:** Frutas y verduras, Carnes y pescados, Lácteos y huevo, Panadería y tortillas, Abarrotes, Especias y condimentos, Congelados, Bebidas, Otros. A built-in list of common Mexican ingredients picks the section (whole name first, then its first word: "caldo de pollo" → Abarrotes); unknown ingredients go to Otros. A section the user picks for an ingredient is remembered and wins (owner, 2026-12-19).
- **CHEF:** suggests a menu using saved recipes first, then new ones; new recipes are saved only if the user accepts them. CHEF answers in Spanish. Daily usage limit per user to control cost. CHEF talks to models through one provider interface with two implementations, Claude Haiku 5.5 and Cloudflare Workers AI, selectable in settings ([0006](../decisions/0006-chef-ai-providers.md)).
- **Import (assisted, [0007](../decisions/0007-assisted-import.md)):** the app never scrapes Instagram or Facebook. The user provides the link plus one of: caption text (pasted), a screenshot (read by the AI model's vision), or the saved video (audio transcribed). Video audio is transcribed with Cloudflare Workers AI Whisper (free daily allowance, about 240 audio minutes a day). The AI turns it into ingredients and steps. If nothing usable comes out, show "Captura la receta manualmente". The draft is always reviewed by the user before saving.
- **Voice dictation:** reuses the import pipeline instead of adding new services. The user records the recipe in one go, up to 5 minutes (value in configuration). Speech becomes text on the device first, with Workers AI Whisper (0007) as the fallback when the device or browser can't do it ([0014](../decisions/0014-voice-dictation-speech-to-text.md)). The transcript goes to the same CHEF provider interface (0006) that turns caption text into ingredients, quantities, units, steps, servings and times. The result is always a **draft**: nothing is saved until the user taps "Guardar" on the review screen, where every field can be edited. Fields the user did not mention (e.g. servings, cuisine) stay empty and are highlighted for the user to fill in. Quantities said in words ("medio kilo", "dos tazas") become numbers and unit codes (0012). When Whisper is used, the recording is deleted after transcription. Dictation counts toward the same per-device daily limit as import and CHEF for guests, with the same Turnstile check. Needs microphone permission; if it is denied, explain why it is needed and offer to type the recipe instead. Needs a connection (v1 is online only).
- **Empty states:** no recipes, empty menu, empty grocery list, CHEF unavailable or daily limit reached, import failed.
- **Offline:** online only for v1, except the grocery list, which stays viewable offline.
- **Language and units:** Mexican Spanish (e.g. "jitomate", "comida"). Grams and millilitres are the main units; tazas and cucharadas are kept when a recipe uses them.
- **Sign-in is optional** and only needed to sync across devices. Never block a screen behind sign-in. Better Auth on Cloudflare with Google; Sign in with Apple is added once the owner has an Apple Developer membership ([0005](../decisions/0005-sign-in.md)).
- **AI features without an account:** CHEF and import are open to everyone, no sign-in needed. The server applies a daily limit per device (anonymous device ID generated on first launch) and checks requests with Cloudflare Turnstile (free, invisible bot check). Limit values live in configuration so the owner can change them.
- **Sync:** when signed in, TinyBase syncs changes in the background through a Cloudflare Durable Object for that user; TinyBase's CRDT resolves conflicts. Signing out keeps the local data.

## Open decisions
None. Decided on 2026-12-18: sign-in (0005), local-first (0008), AI features open to guests with daily limits, CHEF's AI providers (0006), import approach (0007), Mexican Spanish and units, comida as default meal, online only with offline grocery list, Workers AI Whisper for transcription, TinyBase with Durable Objects for storage and sync (0009). Decided on 2026-12-19: voice dictation in milestone 4, on-device speech recognition with Whisper fallback, 5-minute recordings (0014).

## Out of scope
Nutrition facts, sharing recipes between users, store price lookup or online ordering, any language other than Spanish, publishing to app stores (later, see milestone 7).

## Milestones
1. Core app, on-device only with no account: recipes, filters, favorites, scaling, weekly menu, grocery list.
2. CHEF agent with the provider switch.
3. Optional sign-in (Google) and sync across devices.
4. Assisted import from Instagram and Facebook, and voice dictation (owner, 2026-12-19).
5. Later: the Recipes app as an MCP connector, so users can plan menus from their own AI assistant (e.g. Claude) using their own subscription. Explore after CHEF works.
6. Later: Sign in with Apple, once the Apple Developer membership exists.
7. Later: publish the Android app on Google Play (owner, 2026-12-20; moved after CHEF).

## Tasks

### Tooling (confirmed, [0010](../decisions/0010-app-tooling.md))
- **Package manager / workspaces:** pnpm workspaces (free, fast, standard for monorepos).
- **Navigation:** Expo Router (Expo's default).
- **Tests:** Jest with `jest-expo` (Expo's default).
- **Lint and format:** ESLint (Expo config) + Prettier.
- **UI components:** gluestack-ui v5 (chosen by the owner on 2026-12-18), Tailwind-style classes, components copied into the repo via its CLI. Styled with Uniwind.
- **Animations:** Reanimated (Expo's standard).
- **Spanish strings:** one typed strings module (`src/i18n/es.ts`); no translation library, since the app is Spanish only.

### Milestone 1: core app, on-device, no account
Each task is one PR. The app works offline throughout, since all data is on the device.

- [x] **1. Scaffold the app.** `apps/recipes` Expo app (TypeScript, Expo Router) inside pnpm workspaces; tabs Recetas, Menú, Lista de compras, Ajustes with placeholder screens; Spanish strings module; gluestack-ui set up with a shared theme; lint, type check and Jest wired into CI. *Done when:* the app opens on a phone (Expo Go) and web, and CI runs lint, types and tests.
- [x] **2. Data store.** TinyBase store and schema for recipes, recipe ingredients, ingredients, favorites, menus, menu items and grocery items; persisted with expo-sqlite on phones and browser storage on web; UUID helper; a few sample recipes on first launch. *Tests:* schema, create/read/update/delete helpers.
- [x] **3. Scaling and units logic.** Pure functions: scale quantities by servings, skip "al gusto" lines, convert g↔kg and ml↔l, keep tazas/cucharadas, round per unit. *Tests:* the 500 g → 4 servings → 1 kg for 8 example, rounding, eggs/pieces, mixed units.
- [x] **4. Recipe list and detail.** Recetas list with search by name; Detalle de receta with "Porciones" selector showing scaled ingredients and steps. *Manual check:* list, open, change servings.
- [x] **5. Create, edit and delete recipes.** Nueva receta / Editar receta form: title, cuisine, course, base servings, times, ingredient rows (quantity, unit, name, note, "al gusto"), steps, photo from camera or gallery (stored on device), source link; delete with confirmation. *Tests:* form validation. *Status:* done; photos per [0013](../decisions/0013-recipe-photos.md).
- [x] **6. Filters and favorites.** Filters by cocina, ingrediente, tiempo, tipo de plato and favoritas; favorite toggle; Favoritas list. *Tests:* filter logic. The Favoritas list is a filter chip on Recetas, not its own screen (owner, 2026-12-19).
- [x] **7. Weekly menu.** Menú semanal: week view, comida by default with desayuno/cena switchable in Ajustes; add a recipe with servings and course (plato fuerte, guarnición, postre…); move and remove dishes; change week. *Manual check:* plan a full week. *Status:* done. On phones the whole week is one scrolling list (owner, 2026-12-19). Defaults to confirm with the owner: weeks run Monday to Sunday, and dishes move with day and meal choices, not drag and drop.
- [x] **8. Grocery list logic.** Build the list from the week's menu: scale each dish, merge the same ingredient, add compatible units, list incompatible ones separately, group by store section; keep ticked items and extras when the menu changes. *Tests:* merging, units, regeneration. *Status:* done. The list is built from the menu each time it is read, so it always matches the menu and works offline; `groceryItems` holds ticks (with the total at tick time) and extras.
- [x] **9. Grocery list screen.** Lista de compras grouped by section; tick off; add extra items; clear ticked. *Manual check:* full shopping flow, airplane mode. *Status:* done. "Limpiar marcados" hides ticked menu items for the week ("Ver comprados" shows them) and deletes ticked extras; a hidden item comes back unticked if the menu needs more (owner, 2026-12-19).
- [x] **10. Design refresh (Huerto).** Restyle every screen in the look the owner chose ([0016](../decisions/0016-visual-direction-huerto.md)), following the [mockups](https://claude.ai/artifact/Sp7qvnYRYaDfttrEtrX1fv). No new features and no logic changes. One small PR each:
  - **10a. Theme and shell:** Huerto token values (light and dark) and the new `highlight` token in `global.css`; DM Sans (400, 500, 700) through `@expo-google-fonts/dm-sans`; type scale; tab bar with an active pill. *Manual check:* every screen in light and dark, contrast spot checks.
  - **10b. Recetas:** header with recipe count, rounded search with icon, filter chips in one scrolling row, restyled cards (time with clock icon, filled heart on favorites), floating "Nueva receta" button.
  - **10c. Detalle de receta:** large photo with back, edit and favorite buttons on it; cuisine, course and time chips; servings card; quantities in a column; numbered steps.
  - **10d. Nueva receta / Editar receta:** fields grouped in cards, photo area first, steppers for servings, a fixed "Guardar receta" button at the bottom.
  - **10e. Menú semanal:** week strip with today marked, one card per day, "Ver lista de compras" shortcut.
  - **10f. Lista de compras and Ajustes:** progress bar, sections as cards, quick add; settings grouped in cards.
  *Manual check (each PR):* phone light and dark, web, text at 200%.
- [x] **11. Web hosting.** Deploy the web build to Cloudflare (Workers static assets) from `main`, built by Cloudflare's Workers Builds, so no GitHub secret and no CI minutes ([0017](../decisions/0017-web-hosting-cloudflare-workers-builds.md), [setup](../hosting.md)). Needs the owner's Cloudflare account. *Done when:* the web app loads from a Cloudflare URL, including a reload on a recipe page. *Status:* done, live at https://recipes.cloudflare-decorated061.workers.dev/ (2026-12-20).

Milestones 3–7 are planned when the one before is done.

### Milestone 2: CHEF agent with the provider switch
Each task is one PR. This is the first milestone with a server, so the Worker comes first. Open choices are listed per task and must be answered by the owner before that task starts ([0006](../decisions/0006-chef-ai-providers.md) already fixes the two providers).

- [x] **1. Worker scaffold.** A Cloudflare Worker for the API (folder, router, health route, local dev, deploy through Workers Builds like the web app). Hono in `apps/recipes-api` ([0020](../decisions/0020-chef-api-hono-and-folder.md)). *Done when:* a health URL answers from Cloudflare.
- [x] **2. Provider interface.** One `ChefProvider` interface with two implementations, Claude Haiku 5.5 and Cloudflare Workers AI, plus the prompt and a JSON-output check that rejects malformed replies. Keys only in Worker secrets. *Decide first:* the Workers AI model (Llama 3.3 70B is the ADR example; check Spanish quality) and how Claude is called (plain HTTPS or the SDK). *Tests:* both providers against mocked responses, bad JSON handling.
- [x] **3. Guest guard.** Per-device daily limit and Cloudflare Turnstile check on every AI request; limits read from configuration. *Decide first:* where counters live (KV, D1 or a Durable Object) and the first limit values. *Tests:* limit counting, day rollover, Turnstile pass and fail.
- [x] **4. Chat endpoint.** CHEF answers cooking questions in Spanish through the selected provider. *Decide first:* who picks the provider (a Worker setting only the owner changes, or a per-user choice in Ajustes) and whether replies stream. *Decided (owner, 2026-12-20): the provider is a Worker setting (`CHEF_PROVIDER`) only the owner changes; replies do not stream (one JSON reply). Route: `POST /chef/chat`, body `{ messages }`, reply `{ reply }`; errors 400, 403, 429, 502.*
- [x] **5. Menu endpoint.** Generate a week from the user's saved recipes only; CHEF never invents dishes (owner, 2026-12-20). *Decided:* `POST /chef/menu`; the app sends its saved recipes (id, title, cuisine, course, servings, ingredient names; at most 80) and the preferences (days, meals with comida by default, servings, cuisines, restrictions, note). The reply is `{ items: [{ day, meal, recipeId, servings }], note, repeated }` in Mexican Spanish. Cuisines are a rule (owner, 2026-12-20): choose "mexicana" and the whole week is Mexican; choose none and CHEF varies cuisines (no matching saved recipe: 422). Balanced weeks: varied courses, few repeats, leftovers and shared ingredients to shorten the grocery list. The server rejects unknown recipe ids, days or meals not asked for, and a recipe twice in the same day and meal. With too few recipes the week repeats recipes on other days and the note says so. *Tests:* validation, saved-recipes-only, same day and meal, retry, errors.
- [x] **6. App client and settings.** Device ID on first launch, API client, Turnstile on web and phones, "Ajustes" section showing the CHEF requests left today (no model switch: the model is a Worker setting). Decided in [0022](../decisions/0022-chef-app-client.md).
- [ ] **7. CHEF chat screen.** Chat with CHEF, with the empty states for CHEF unavailable and daily limit reached. *Manual check:* ask, error, limit reached. *Status:* done. A fifth tab "CHEF"; the conversation is kept on the device in the TinyBase `chefMessages` table, with "Nueva conversación" to clear it; three starter questions and "Te quedan N consultas hoy" (owner, 2026-12-20). Narrowing to saved recipes is left to tasks 9 and 10.
- [ ] **8. "Generar con CHEF" in Menú.** Preferences form, review, swap dishes, save; new recipes are saved only when accepted. *Manual check:* generate, swap, save, cancel.
- [ ] **9. "¿Qué cocino con lo que tengo?"** The user lists the ingredients on hand and CHEF picks dishes from the saved recipes that fit, saying what is missing for each. Never invents dishes (owner, 2026-12-20). *Decide first:* how much may be missing before a recipe is left out.
- [x] **10. Recipe questions.** CHEF answers questions about one saved recipe ("can I make this without an oven?", "what can I swap for crème fraîche?"). The chat is narrowed to the user's own recipes instead of open cooking questions (owner, 2026-12-20). *Ask the owner before changing the merged `/chef/chat` behaviour.* *Done (owner, 2026-12-20):* the merged `/chef/chat` is unchanged; a new `POST /chef/recipe-chat` takes the saved recipe plus the conversation and answers only from it. A «Pregúntale a CHEF» button on the recipe detail opens a sheet with starter questions, history kept per recipe on the device (`recipeMessages`, deleted with the recipe) and «Nueva conversación»; each question uses one daily CHEF use.
- [ ] **11. Sync chat history.** Keep the CHEF conversation across the signed-in user's devices (owner, 2026-12-20: "we should have it"). Needs sign-in and the sync from [0009](../decisions/0009-tinybase-sync.md); `chefMessages` is already in the mergeable store, so no data migration. *Decide first:* how long history is kept and whether several conversations are allowed.

### Milestone 4: assisted import from Instagram and Facebook
Each task is one PR, in order. Rules: [0007](../decisions/0007-assisted-import.md), no scraping and no comment reading; open to guests, counted as "import" by the guest guard (3 per device per day, [0021](../decisions/0021-guest-guard-counter-and-limits.md)); reuses `ChefProvider` and the app's CHEF client ([0022](../decisions/0022-chef-app-client.md)). The result is always a draft the user reviews. Open choices are listed per task and must be answered by the owner before that task starts. Voice dictation (milestone 4, second half) reuses tasks 1, 5 and 6.

- [x] **1. Draft from text.** `POST /import/text`, body `{ url, text }`, reply `{ draft }` or "nothing found". The provider turns pasted caption text into a recipe draft (title, servings, times, ingredients with quantity and unit codes from [0012](../decisions/0012-unit-codes.md), steps), in Mexican Spanish, with a JSON-output check. Guarded as `import`. *Decided (owner, 2026-12-20):* the text model follows the `CHEF_PROVIDER` setting. *Decided (owner, 2026-12-20):* always HTTP 200 with `status` `complete`, `partial` (with a `missing` list) or `none` (draft null); errors are only 400, 429, 502. *Tests:* validation, unit codes, empty text, bad JSON, limit reached.
- [x] **2. Draft from a screenshot.** `POST /import/image`, multipart form with `image` and `url`; the image goes to a vision model and then through the same draft step and reply as task 1. JPEG, PNG or WebP only; the image is never stored. *Decided (owner, 2026-12-20):* the vision model follows the `CHEF_PROVIDER` Worker setting, so the owner can compare models. *Decided (owner, 2026-12-20):* 5 MB cap; on Workers AI, llama reads images with Llama 3.2 11B Vision (one-time license call: send `{"prompt":"agree"}` to the model once) and mistral with Mistral Small 3.1. *Tests:* limits, rejected types, mocked vision replies.
- [x] **3. Draft from a saved video.** `POST /import/video`: Workers AI Whisper transcribes the audio, then the same draft step. Uploaded media is deleted after processing (R2 only if needed). *Decided (owner, 2026-12-20):* the app uploads the whole video, capped at about 25 MB, and it is deleted right after processing (it only lives in memory, nothing is stored). *Decided (owner, 2026-12-20):* Whisper large-v3-turbo with Spanish as the language hint; the optional `caption` field is joined with the transcript; a silent video with no caption answers `none` without calling the model; mp4, mov and webm only. *Tests:* size cap, mocked transcript, cleanup, empty audio.
- [ ] **4. Importar receta screen.** Entry from the recipe list and from "Nueva receta". The user pastes the link and picks text, screenshot or video; progress and error states (limit reached, CHEF unavailable, nothing found). *Manual check:* each input type, error, limit reached. *Decided (owner, 2026-12-20):* paste only for now; receiving shares from Instagram or Facebook (needs a development build) comes later.
- [x] **5. Draft review and save.** "Revisa tu receta": every field editable, missing fields highlighted, "Guardar" stores the recipe with `source_url` and `source_type` (instagram, facebook), "Descartar" drops it. Shared with voice dictation. *Tests:* draft to recipe mapping, missing-field detection.
- [x] **6. Nothing usable.** When extraction finds no recipe, show "Captura la receta manualmente" and open "Nueva receta" with the link already filled in. Never the other way round: the user enters it, the app does not retry silently. *Manual check:* empty text, unreadable screenshot, silent video.

### Milestone 4, second half: voice dictation
Each task is one PR, in order. Rules: the **Voice dictation** rule above and [0014](../decisions/0014-voice-dictation-speech-to-text.md). Reuses the import draft step (`POST /import/text`, task 1), the draft review (task 5), the manual fallback (task 6), `ChefProvider`, Whisper (task 3) and the guest guard (counted as "import", shared with the import limit). The result is always a draft the user reviews. Open choices are listed per task and must be answered by the owner before that task starts.

- [x] **V1. Voice type and limits in shared code.** `voice` joins `SourceType` in the app store and `@apps/shared`; `MAX_VOICE_SECONDS = 300` and the accepted audio types and size cap live once in `@apps/shared`. No screens yet. *Tests:* source type mapping, limit constants.
- [x] **V2. Draft from audio (API).** `POST /import/audio`: multipart `audio` (optional `url` stays empty), Whisper transcribes (same model and `es` hint as video), then the same draft step and reply as `/import/text`. Recording held in memory only and never stored. Guarded as `import`. Silent audio answers `none` without calling the model. *Decided (owner, 2026-12-21):* audio cap of about 10 MB; accepted types m4a, mp4, webm, wav, mp3. *Tests:* size and type limits, mocked transcript, empty audio, limit reached.
- [ ] **V3. Transcription chooser.** A pure module with one interface, `Transcriber`, and the rule that picks the path: on-device when the device or browser has a recognizer with es-MX, Whisper otherwise, and Whisper again when on-device recognition fails. *Tests:* every branch of the fallback choice (no recognizer, no es-MX, failure mid-way, permission denied).
- [x] **V4. On-device recognizer.** The adapter for the speech library, with live partial text and restarts in segments so a dictation reaches 5 minutes; prefers on-device mode where the platform offers it. *Decided (owner, 2026-12-21):* the library is `expo-speech-recognition` (free; live text on iOS, Android and web; needs a development build, so it does not run in Expo Go). *Manual check:* iPhone, Android, Chrome and Safari; Firefox must go straight to Whisper.
- [x] **V5. Recorder and Whisper upload.** The adapter that records up to 5 minutes (stops by itself at the limit) and uploads the recording for Whisper. *Decided (owner, 2026-12-21):* the recording is kept while on-device dictation runs, so a failure falls back to Whisper without asking the user to repeat. *Decided (owner, 2026-12-21):* the Whisper path calls a new transcript-only endpoint `POST /import/transcribe` (reply `{ text }`), then the app sends the text to `/import/text`; transcribe is bot-checked but not counted, so one dictation uses one import. *Decided (owner, 2026-12-21):* recording with `expo-audio` (part of Expo). *Manual check:* record, stop, upload, error and limit-reached states.
- [x] **V6. Dictar receta screen.** Entry from "Nueva receta" and the recipe list next to "Importar receta". Microphone permission request, plus a plain explanation and "Escribirla yo" when it is denied; big record button, timer, live text when on-device, progress while the draft is made. Errors: limit reached, CHEF unavailable, nothing found (goes to the manual fallback, task 6). On success it hands the draft to the review screen with `source_type` `voice` and the fields the user did not mention highlighted. *Manual check:* permission denied, 5-minute stop, silence, offline.

### Milestone 4, third part: automatic import from a link
Rules: [0023](../decisions/0023-automatic-import-from-link.md) (proposed). Public posts only; provider Apify first, Bright Data later as a fallback; order caption, then audio, then 5 comments. Step 1 (A1 to A4) waits on the import screen; step 2 (B1 to B4) adds the fallback with a background job and notifications. Monthly pause at $1 of Apify usage, set by one Worker setting (owner, 2026-12-22). Open in 0023: Instagram scope.

- [x] **A1. Provider interface and Apify.** API module with a small `PostSource` interface (post details, comments) and the Apify implementation; the key is a Worker secret. *Tests:* mapped fields, empty post, provider error.
- [x] **A2. Pipeline.** Caption, then audio (download the video link, Whisper), then 5 comments, stopping at the first step that yields a recipe; reuses the draft step and reply of `/import/text`. *Tests:* each stopping point, no recipe anywhere.
- [x] **A3. Endpoint and limits.** `POST /import/link`, guarded as `import` (3 per device per day) plus the monthly pause once `AUTO_IMPORT_MONTHLY_BUDGET_USD` (default 1) of Apify usage is spent; the app then offers manual entry. *Decided (2026-12-22):* the budget is read live from Apify (`/users/me/limits`, cached 1 minute) and checked before the device count; if usage cannot be read the import pauses. Replies: 503 `auto_import_paused`, 404 `post_not_found`, 400 `unsupported_link`, 502 `source_unavailable`. *Tests:* budget parsing, pause, limit reached, error mapping.
- [x] **A4. Import screen.** A "Pegar enlace" path that shows progress while it works, then opens the review; nothing found goes to the manual fallback. *Manual check:* public reel, private post, no recipe.
- [x] **A5. Instagram.** Instagram links use the same Apify route with `apify~instagram-scraper`; one call returns the caption, the video link and the first and latest comments, so the separate comments scraper is not used. *Tested live (2026-12-22, about $0.03 in total):* reels, carousel posts (no video link, caption only) and a missing post (an error item, treated as not found; a private post is assumed to answer the same way, not tested for lack of a private link). Captions on the tested food accounts were short blurbs or stories, so a caption with a full recipe was covered by unit tests only. *Tests:* mapping, error item, comments from the post item. *Manual check:* public reel, photo or carousel post, private post.
- [ ] **B1. Bright Data fallback.** Second `PostSource`, used when Apify's free usage is out.
- [ ] **B2. Background job.** Start, status and result endpoints; the provider calls back and the result is stored in D1.
- [ ] **B3. In-app notice.** "Working" state, a "listo" notice and a badge on the recipe list.
- [ ] **B4. Push notifications.** Expo push when the job finishes (development build).

### Milestone 3: optional sign-in and sync
Rules: [0005](../decisions/0005-sign-in.md), [0008](../decisions/0008-local-first-optional-sign-in.md), [0009](../decisions/0009-tinybase-sync.md), [0013](../decisions/0013-recipe-photos.md). The app never blocks a screen behind sign-in; signing out keeps local data. Everything fits the Cloudflare free plan (D1, Durable Objects with SQLite, R2 10 GB). Each task is one PR, in order.

- [ ] **S1. Auth API.** Better Auth in `apps/recipes-api` on a new D1 database (`recipes-auth`), Google provider only (owner, 2026-12-22: no email sign-in), migrations committed, secrets as Worker secrets, `.env.example` only. *Needs the owner:* a Google Cloud OAuth client (steps in `docs/auth-setup.md`). *Tests:* session helper and route guard with a fake session.
- [ ] **S2. Sign-in in the app.** "Ajustes > Cuenta": "Iniciar sesión con Google" and "Cerrar sesión", signed-in state in a small `useSession` hook behind an `AuthClient` interface (web cookie, phones token in secure storage). Nothing else changes for guests. *Manual check:* guest flow untouched; sign in and out on web and phone.
- [ ] **S3. Sync server.** A `UserSync` Durable Object (TinyBase `WsServerDurableObject`, SQLite storage) at `/sync/<user>`; the Worker only upgrades the connection when the session's user matches the room. *Tests:* room-access rule.
- [ ] **S4. Sync client.** When signed in, a TinyBase synchronizer connects the mergeable store to the user's room, reconnects in the background, and pauses on sign-out (local data kept). First sign-in merges local data into the room. A small "Sincronizado / Sin conexión" status in Cuenta. *Tests:* two stores converge; first-sign-in merge with data on both sides.
- [ ] **S5. Photo upload and download.** Signed-in only: on save, upload the synced-size photo and thumbnail to R2 (`<user>/<id>`), served through the Worker with the session check; a `remotePhoto` cell syncs, and other devices fetch it into their local photo store and show it through `usePhotoSource`. Guests never upload. Includes a one-time upload of photos saved before sign-in. *Tests:* key and ownership rules, photo reconcile logic.
- [ ] **S6. Account data controls.** "Eliminar mis datos de la nube" (deletes the room, R2 photos and the auth user) with a confirmation; Ajustes text about what is stored where. Local data stays.
- [ ] **S7. Sync chat history.** Sync `chefMessages` once S4 is done (see the open question in Milestone 2, task 11).
- [ ] **S8. Hardening and docs.** Rate limits on auth routes, ADR for session handling, `docs/hosting.md` update, manual test list for two devices.

### Milestone 7: Google Play (later)
Publish the Android app: EAS build and submit, Google Play developer account (one-time US$25), closed test first. Planned when the owner decides to start.
