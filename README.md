# dampy-history-studio
AI History Research and Kindle Publishing Studio

## Web app
Open `index.html` from any web server (it is deployed at https://dampy-history-studio.vercel.app).
The libraries it needs are in `vendor/`, so it also works offline once installed as an app.

If you add new Tailwind classes to `index.html`, rebuild the stylesheet:

```
npm install
npm run build:css
```

## Android app (APK)
The `android/` folder wraps the same `index.html` in an Android app. The web files are copied into the APK when it is built, so there is only one copy of the app to edit.

Pushes to `main` (and `android-apk` / `revamp/dampy-studio-v2`), pull requests, and non-publish `workflow_dispatch` runs execute security, web-script, Android lint, APK build, and emulator smoke QA checks **without uploading GitHub artifacts** (no APKs, private manuscripts, images, or keys; artifact uploads run only on `workflow_dispatch` from `main` with `publish_internal_apk=true`).

Publishing `dampy-history.apk` to the repository's **Releases** page happens **only** when triggered manually via `workflow_dispatch` on `main` with `publish_internal_apk=true`, after `build`, `smoke-test`, and `package-qa` all pass and stable release signing is configured via repository secrets (`DAMPY_RELEASE_KEYSTORE_B64`, `DAMPY_RELEASE_STORE_PASSWORD`, `DAMPY_RELEASE_KEY_ALIAS`, `DAMPY_RELEASE_KEY_PASSWORD`) and variable (`DAMPY_RELEASE_CERT_SHA256`).

To build it yourself with Android Studio or the Android SDK installed:

```
cd android
DAMPY_ALLOW_DEBUG_SIGNED_RELEASE=1 ./gradlew lint assembleRelease   # QA-only build; never share a debug-signed APK
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

When all four `DAMPY_RELEASE_*` environment variables are unset, release packaging stops with an error unless `DAMPY_ALLOW_DEBUG_SIGNED_RELEASE=1` is set; that opt-in falls back to debug signing for local/QA testing only. A phone that installs a debug-signed APK cannot be updated by the stable-signed app without uninstalling, and uninstalling erases the editor's saved work. If only some signing variables are set (or the keystore path is missing), the build fails loudly instead of silently falling back to debug signing. A production or Google Play release requires your own existing release key, which must never be stored in this repository.

Emulator QA tests use built-in synthetic fixtures (`The Test Harbour` / `Dampy Android Export QA`) only — separate from real book validation and Amazon Previewer checks.
