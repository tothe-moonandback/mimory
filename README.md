# Mariam's Notes

A handwriting notebook for iPad that runs in the browser. It has pressure-sensitive ink, Smart Script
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

## Cloud sync (optional)

Without this, notes stay on the device and Firebase is never loaded.

1. Create a project in the [Firebase console](https://console.firebase.google.com) and add a web app.
2. Turn on **Authentication > Anonymous** and create a **Firestore** database.
3. Copy `.env.example` to `.env`, fill in the `VITE_FIREBASE_*` values, then build and deploy.
4. Publish these Firestore rules:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    match /vaults/{code}/{document=**} {
      allow read, write: if request.auth != null && code.size() >= 20;
    }
  }
}
```

Each device shows a private sync code in Settings. Enter one device's code on another to link them.
Anyone with the code can read and change the notes, so treat it like a password. When the same page
is edited on two devices, the later edit wins.

## Tips

| To | Do this |
| --- | --- |
| Straighten handwriting | Tap **Beautify** for the whole page, or lasso part of it first |
| Draw a clean shape | Draw it and hold the pencil still for half a second |
| Zoom and move | Two fingers. Swipe sideways past the edge to turn the page |
| See the whole page, or 100% | Tap the zoom badge |
| Draw with a finger again | Turn off **Palm rejection** in Settings |

Keyboard: `P` `B` `H` `E` `S` `L` `T` `M` pick tools, `Cmd/Ctrl+Z` undoes, `Cmd/Ctrl+Shift+Z` redoes,
`Cmd/Ctrl+D` duplicates, `Delete` removes the selection, and holding `Space` moves the page.

## Where things are

```
src/engine/      smartScript, strokeGeometry, autoShape, eraser, paperRenderer, exporter,
                 canvasController (layers and input), palmRejection, selection, pdf, aiVision
src/storage/     db (IndexedDB), firebaseSync (optional Firestore)
src/state/       store, actions, text editing, welcome notebook
src/assets/      covers and stickers, drawn as SVG
src/components/  shelf, workspace, toolbars, drawers, dialogs
```
