# AURIS

Private audiobook player. React + JavaScript, deployed on Vercel. Files stay on your device and are never uploaded; only the resume point syncs.

## Deploy
1. Create a PRIVATE GitHub repo and push this folder.
2. On vercel.com import the repo (Vite is detected automatically).
3. In the Vercel project, Storage tab, add an Upstash Redis database from the Marketplace and connect it to the project.
4. Add an environment variable SYNC_KEY with a long random secret, then redeploy.
5. Open the site on each device, name the device, and enter the same key once.

Local dev with the API: `npm install` then `npx vercel dev`.

## Visual theme and artwork
The UI uses a single black, glass-inspired theme. The library and player continue to use each book's cover art. Space illustrations are loaded locally from `public/art/astronaut-music.webp`, `public/art/nebula-orbit.webp`, and `public/art/dream-listener.webp`. The full-size PNG originals are preserved in the local, ignored `art-originals/` folder. If an illustration is unavailable, the UI draws local vector fallback artwork and makes no extra image API requests.

The device settings pass key is checked by the server with the private `APP_PASS_KEY` environment variable. Set it in Vercel as a Secret for production, preview, and development; `.env` is ignored for local development. The profile photo is stored only on the current device. Listening positions are saved to Redis automatically, but applying a newer position from another device is manual with **Sync to latest play** in the player. Each book is identified by fingerprints of its audio parts; audio files remain local.

## Android app and home screen widget
The `android/` folder contains an Android host app and an AURIS playback widget. The widget shows the current book and progress, with play/pause and 10-second skip buttons. The web app remains the playback engine, so tapping a widget control opens AURIS to carry out the action.

Open `android/` in Android Studio, install the Android SDK and JDK 17 if prompted, and run the `app` configuration on a phone or emulator. The deployed site URL is set by `aurisUrl` in `android/gradle.properties`; change it to the HTTPS URL where this AURIS project is deployed if needed. Install the Android app, then long-press the phone home screen, choose **Widgets**, and add **AURIS player**. The **Open AURIS** app shortcut is available by long-pressing the AURIS icon and can be dragged onto the home screen. This native app has separate on-device storage from the browser-installed PWA. If you use sync, your book list and listening position can return; audio files stay local and may need to be selected again in the Android app.

## Notes
- Desktop Chrome/Edge remember the file after the first pick. Phones (and Safari/Firefox) ask you to re-pick the same file each session; the app recognizes it by fingerprint and resumes from the synced point.
- Resume point = where you paused minus 10 seconds. Tap -10/+10 repeatedly for 20s, 30s and so on. Keys: Space, Left, Right.
- Audible's own DRM files (.aax, .aa, .aaxc) cannot be played by any browser.
