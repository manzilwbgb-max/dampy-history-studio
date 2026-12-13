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

Every push to `main` (and to the `android-apk` branch) builds the APK on GitHub Actions, opens it on an Android emulator to check it starts, and puts the file on the repository's **Releases** page as `dampy-history.apk`.

To build it yourself with Android Studio or the Android SDK installed:

```
cd android
./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

The APK is signed with a temporary debug key, which is fine for installing on your own phone. A Google Play upload needs your own release key, which should never be stored in this repository.
