# Mimory

Mariam's handwriting notebook for iPad. It runs in the browser, with pressure-sensitive ink, Smart Script
handwriting clean-up, PDF annotation, stickers and English and Arabic text. Notes are stored on the
device and work offline.

## Run it

Needs [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm run dev       # development server, also reachable from an iPad on the same Wi-Fi
npm test          # engine, storage and sync tests
npm run build     # type-check and build into dist/
npm run preview   # serve the production build
```

## Put it on Mariam's iPad

1. Deploy it (below). Installing needs an `https://` address.
2. Open the address in **Safari** on the iPad.
3. Tap **Share**, then **Add to Home Screen**.

It then opens full screen, works offline, and keeps its notes separate from Safari's tabs. Open it from
the Home Screen every time: Safari may clear a website's data after a few weeks without visits, while
Home Screen apps are kept. Deleting the Home Screen icon deletes the notes on that iPad.

## Deploy

**Netlify**, in one command (it asks you to sign in the first time):

```bash
npm run deploy:netlify
```

**GitHub Pages**, in one command, once the project is in a GitHub repository:

```bash
npm run deploy:github
```

This pushes `dist/` to the `gh-pages` branch. The first time, choose that branch under
**Settings > Pages**. Asset paths are relative (`base: './'`), so any sub-path works.

## AI Neatify (optional)

In the app, open **Settings** and paste a [Gemini](https://aistudio.google.com/apikey) or
[OpenAI](https://platform.openai.com/api-keys) key. Then lasso some handwriting and tap **AI Neatify**.

The key is kept in the browser's `localStorage` and sent only to the chosen service, along with a
picture of the selected writing. Don't put it in `.env`: everything there becomes part of the public
site. The model name can be changed under **Settings > Model**.

## Accounts and backup (optional)

With a Firebase project, Mimory shows a sign-in button on the shelf. Notes are then backed up as they
are written, and signing in on another iPad, or after deleting the app, brings them back. Without one,
notes stay on the device and Firebase is never loaded.

1. Create a project in the [Firebase console](https://console.firebase.google.com). The free Spark plan
   is enough.
2. **Authentication > Sign-in method**: turn on **Email/Password**.
3. **Firestore Database**: create a database, then paste [`firestore.rules`](firestore.rules) into
   **Rules** and publish. Do not skip this: the rules are what keep each account's notes private.
4. **Project settings > Your apps**: add a web app. Copy `.env.example` to `.env` and fill in the
   `VITE_FIREBASE_*` values it shows. They identify the project and are not secret.
5. Deploy again.
6. Create the account in the app, then turn off new sign-ups under **Authentication > Settings > User
   actions**, so strangers cannot use up the free space.

When the same page is edited on two devices, the later edit wins. AI keys are not backed up.

## Tips

| To | Do this |
| --- | --- |
| Straighten handwriting | Tap **Beautify** for the whole page, or lasso part of it first |
| Erase a word without changing tools | Scribble back and forth over it with the pen |
| Hide an answer while studying | Drag **Study tape** over it. Tap the tape to peek, and again to cover it |
| Learn with flashcards | **Flashcards** in the notebook's top bar, or its menu on the shelf. Known cards wait 1, 3, 7, 16, 35, then 70 days |
| Get a deleted notebook back | Open **Trash** at the end of the folder tabs. Nothing there is deleted until you say so |
| Find something | **Search** covers notebook names, bookmarks, flashcards, typed text and PDF text, not handwriting |
| Keep a page handy | Tap the ribbon in the top bar, then name it under **Pages**, **Bookmarks** |
| Point while explaining | **Laser pointer**. The trail fades and is never saved |
| Draw a clean shape | Draw it and hold the pencil still for half a second |
| Zoom and move | Two fingers. Swipe sideways past the edge to turn the page |
| See the whole page, or 100% | Tap the zoom badge |
| Draw with a finger again | Turn off **Palm rejection** in Settings |

Keyboard: `P` `B` `H` `E` `S` `C` `L` `T` `X` `M` pick tools, `Cmd/Ctrl+F` searches, `Cmd/Ctrl+Z` undoes, `Cmd/Ctrl+Shift+Z` redoes,
`Cmd/Ctrl+D` duplicates, `Delete` removes the selection, and holding `Space` moves the page.

## Where things are

```
src/engine/      smartScript, strokeGeometry, autoShape, eraser, tape, textSearch, paperRenderer, exporter,
                 canvasController (layers and input), palmRejection, selection, pdf, aiVision
src/storage/     db (IndexedDB), firebaseSync (optional Firestore)
src/state/       store, actions, text editing, welcome notebook
src/assets/      covers and stickers, drawn as SVG
src/components/  shelf, workspace, toolbars, drawers, dialogs
```
