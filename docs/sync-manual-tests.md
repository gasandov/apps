# Manual tests of sync (Recipes)

What the automated tests can't see: real devices, cameras, networks and Google. Do the first list after a large change to sync or photos; the others when they apply. For tasks S1 to S9 of the [spec](specs/recipes-v1.md). If something fails, start with [hosting.md](hosting.md#when-something-is-wrong).

**DELETES** marks what deletes data for good.

## With a phone and a computer (about half an hour)

**Before:** on the computer, make a new profile in Chrome, so that your own recipes aren't touched. On the phone use a browser that isn't in your space, or the installed app if you accept that its recipes join the test. Have a second Google account at hand, one without recipes. Creating a code can be done 3 times a day per device, and joining 10.

| #   | Do                                                                                                                                                      | You must see                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Phone: add two recipes, «Arroz» and «Fénix», each with a photo from the camera. Then Ajustes → «Guardar una copia»                                      | A file with today's date. Keep it: it is the way back                                                                                                                            |
| 2   | Computer: add «Pozole» with a photo and put it in this week's menu. Ajustes → «Crear un código»                                                         | The code and its QR, then «Sincronizado»                                                                                                                                         |
| 3   | Phone: Ajustes → «Tengo un código», and write 28 letters that aren't the code                                                                           | It says that the code isn't valid or wasn't found. Nothing changes                                                                                                               |
| 4   | Phone: scan the QR with the camera (in the app, write the code instead)                                                                                 | The web version opens with the code filled in, and joins only after you press. Then both devices have the three recipes with their photos, each sample recipe once, and the menu |
| 5   | Computer: change an ingredient of «Fénix». Phone: tick two things of the grocery list                                                                   | Each change arrives on the other in a few seconds                                                                                                                                |
| 6   | Lock the phone for two minutes. Meanwhile, change the title of a recipe on the computer. Unlock                                                         | The new title, without touching anything else                                                                                                                                    |
| 7   | Phone: open «Pozole», then airplane mode. Pick a photo for it and save, and then another one                                                            | «Sin conexión» in Ajustes. The photo shows on the phone                                                                                                                          |
| 8   | Computer, meanwhile: change the servings of «Fénix». Then turn off airplane mode                                                                        | Both changes on both devices, and the **second** photo on the computer. «Faltan … fotos por subir» goes away                                                                     |
| 9   | Computer: under the photo of «Pozole», «Fotos anteriores» → «Recuperar» one of them                                                                     | Both devices show it, and the one it had is now in that list                                                                                                                     |
| 10  | Phone: airplane mode, and change the notes of «Pozole». Computer: delete «Pozole». Turn off airplane mode                                               | The phone says that it was deleted on another device. The notice is still there after closing and opening the app                                                                |
| 11  | Phone: Ajustes → «Eliminadas recientemente» → «Recuperar»                                                                                               | «Pozole» is back on both, with its photo, its notes and its place in the menu                                                                                                    |
| 12  | Computer: set the clock an hour ahead and load the page again. Then correct it and press «Reintentar»                                                   | A notice about the clock, and «Ver en Ajustes» opens the sync card. Then «Sincronizado»                                                                                          |
| 13  | Computer: «Guardar una copia», without having opened «Arroz» there                                                                                      | Its photo is there only as a thumbnail, so it offers «Descargar las fotos», and says what is left out if you go on without them                                                  |
| 14  | Computer: «Restaurar una copia» with the file of step 1, sent from the phone                                                                            | It says what it would change before writing anything. What you changed after making the copy stays                                                                               |
| 15  | Computer: «Generar código nuevo»                                                                                                                        | The phone says «Este dispositivo ya no está conectado» and keeps its recipes. It joins again with «Desconectar para volver a unirlo» and the new code                            |
| 16  | Computer: «Continuar con Google» with the second account                                                                                                | «Tu cuenta ya abre tus recetas»                                                                                                                                                  |
| 17  | Computer, in a private window: add a recipe with a photo, «Crear un código», wait for «Sincronizado», and then «Continuar con Google» with that account | «Esa cuenta ya tiene otras recetas». After «Cambiar a mi cuenta», that window and the other devices have the recipes and photos of both                                          |
| 18  | Private window: «Desconectar este dispositivo»                                                                                                          | If photos are missing, it offers to download them. Its recipes stay, and there are no «Fotos anteriores»                                                                         |
| 19  | **DELETES.** Computer: delete «Fénix», and then «Eliminar para siempre»                                                                                 | It isn't on the phone any more, nor in its «Eliminadas recientemente»                                                                                                            |
| 20  | **DELETES.** Computer: «Eliminar mis datos de la nube». Read the warning before you accept                                                              | The phone says «La sincronización terminó». Both keep their recipes and the photos that they have. The code finds nothing any more                                               |

Afterwards, delete the profile of Chrome. The space that the private window left in step 17 stays in the cloud with one recipe, which harms nothing.

## Safari and Firefox

| Do                                                                                                         | You must see                                                                     |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Open the app, add a recipe with a photo and load the page again, in light and in dark                      | Everything is still there                                                        |
| Steps 4, 5 and 16                                                                                          | The same                                                                         |
| Make a copy, and restore it in another browser. On a Mac, Safari may unpack it: choose `recetas.json` then | The same recipes. From `recetas.json` alone, it says that the photos are missing |
| Edit in two tabs, and load both again                                                                      | Both edits, on both                                                              |
| Open the app without a connection                                                                          | A message, never an empty page                                                   |
| Leave a tab open during a deploy, then open Ajustes and make a copy                                        | It works, or asks to load the page again                                         |

## Android, and the app on an iPhone

They need a build of the app. On Android, wait for the first one; Google in the app comes after it (S7.3).

| Do                                                                                                               | You must see                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The first list, with the app on the phone, but without the QR nor Google                                         | The same                                                                              |
| Leave the app during the first sync, and come back after a minute                                                | It goes on and ends                                                                   |
| Lock the phone for ten minutes, and come back                                                                    | It connects by itself                                                                 |
| Make a copy: share it, and also cancel the sheet. Restore it, also from Drive or iCloud, and one made on the web | On Android, check that the sheet can save it in the phone. Cancelling changes nothing |
| Take a photo with mobile data, and with a poor signal                                                            | It goes up later, once, and its line in Ajustes goes away                             |
| iPhone: with two devices, «Desconectar este dispositivo» → «Generar código nuevo» if it offers it                | The second dialog opens                                                               |
| iPhone: **DELETES** the recipes of the app. Uninstall it, and install it again                                   | It connects by itself, and the recipes come back from the cloud                       |
| Android: restore the phone's backup on another phone, and use both                                               | Both stay in the space, or one asks to join again. No recipe is lost                  |
| With 1,000 recipes: join, edit one, delete one                                                                   | No pause that you would notice after an edit. Note how long the first sync takes      |

## Large text, or a screen reader

With the largest text of the system, and then with VoiceOver or TalkBack:

| Do                                     | You must see or hear                                                  |
| -------------------------------------- | --------------------------------------------------------------------- |
| The sync card, and each of its dialogs | No text is cut and every button can be reached, also on a small phone |
| Create a code                          | The code is read, and «Código copiado» is announced                   |
| Make and restore a copy                | The progress, the summary and the result are read                     |
| Delete a recipe and recover it         | The result is read, and the focus goes to something that makes sense  |
| «Fotos anteriores» → «Recuperar»       | Each photo has its name, and the result is read                       |

## Hard to do by hand

Automated tests with the real room cover these. Only a person with a local API and lower limits can try them on a screen.

- A space that is full: the card says how to go on, and «Desconectar este dispositivo» offers to download the photos that are only a thumbnail. After a new code they show on a second device.
- A cloud without room for photos: «Las fotos nuevas se quedan en este dispositivo», and recipes go on.
- A disk that is full, on a phone or on the web: «No se guardaron tus últimos cambios».
