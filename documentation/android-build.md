# Android app: build, sign and install

App id: `com.omybuds.manager` (debug builds: `com.omybuds.manager.debug`). Min Android 9 (API 28), target API 36, compiled against API 37.2.

## Toolchain (verified 2026-12-15)
- JDK 21, Android SDK with `platforms;android-37.2` and `build-tools;36.1.0`
- Gradle wrapper 9.9.4, AGP 9.5.3, Kotlin 2.5.0, KSP 2.3.15, Compose BOM 2026.12.00
- Room 2.8.5, WorkManager 2.12.0, DataStore 1.3.0, Retrofit 3.0.0, OkHttp 5.5.1, Firebase BOM 35.3.0

## Local configuration (never committed)
`android/local.properties`:
```
sdk.dir=/path/to/Android/sdk
omb.apiBaseUrl=https://api.omybuds.com/        # emulator + local backend: http://10.0.2.2:3000/
# Optional push notifications (Firebase console → Project settings → your Android app):
omb.fcm.projectId=
omb.fcm.appId=
omb.fcm.apiKey=
omb.fcm.senderId=
```
Without the `omb.fcm.*` values the app works normally and push is simply off. These Firebase client ids are not
secrets, but they stay out of git so each environment can use its own project. The Firebase **service account**
belongs only on the server (`FCM_SERVICE_ACCOUNT_*` in the backend `.env`).

Cleartext HTTP is only allowed in debug builds and only to `10.0.2.2` / `localhost`.

## Commands
```
cd android
./gradlew :app:testDebugUnitTest     # 15 JVM/Robolectric tests
./gradlew :app:assembleDebug         # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:assembleRelease       # signed if keystore.properties exists, else app-release-unsigned.apk
./gradlew :app:bundleRelease         # AAB for Google Play
```

## Release signing
1. Create a keystore once and keep it **outside** the repo, backed up in two safe places (losing it means you can
   never update the installed app):
   `keytool -genkeypair -v -keystore omybuds-release.jks -alias omybuds -keyalg RSA -keysize 4096 -validity 10000`
2. Create `android/keystore.properties` (git-ignored):
   ```
   storeFile=/absolute/path/omybuds-release.jks
   storePassword=…
   keyAlias=omybuds
   keyPassword=…
   ```
3. `./gradlew :app:assembleRelease` → `app/build/outputs/apk/release/app-release.apk`.

Never paste keystore passwords into chat, tickets or source control.

## Distribution
Recommended for an internal staff app: install the signed APK directly (Android "Install unknown apps") or use a
**private** Google Play track (internal testing / managed Google Play). Cannabis apps face extra Play policy review;
an internal-only app avoids public listing. Publishing publicly requires Paul's explicit approval.

## Sandbox note
In the build container `repo.maven.apache.org` returns HTTP 429 to Gradle; a local, untracked Gradle init script
redirects Maven Central to `repo1.maven.org`. Normal developer machines do not need this.
