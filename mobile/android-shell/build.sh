#!/usr/bin/env bash
# Builds a signed debug APK for Buy Easy WITHOUT Gradle:
#   aapt2 (resources) -> javac (Java 8 bytecode) -> dx (dex) -> zip assets -> zipalign -> apksigner
# Needs: JDK 17+, Android build-tools (aapt2, dx/d8, zipalign, apksigner) and an android.jar (API 34).
#   ANDROID_JAR=/path/to/platforms/android-34/android.jar BUILD_TOOLS=/path/to/build-tools/34.0.0 ./build.sh
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_JAR=${ANDROID_JAR:-/opt/android-sdk/platforms/android-34/android.jar}
BT=${BUILD_TOOLS:-/opt/android-sdk/build-tools/34.0.0}
WEB=${WEB_DIST:-../../web/dist}
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" "$OUT/apk"

echo "1/6 compile resources"
"$BT/aapt2" compile --dir res -o "$OUT/res/"
echo "2/6 link manifest + resources"
"$BT/aapt2" link -I "$ANDROID_JAR" --manifest AndroidManifest.xml -o "$OUT/base.apk" --java "$OUT/gen" \
  --min-sdk-version 24 --target-sdk-version 34 --version-code 1 --version-name 1.0.0 "$OUT"/res/*.flat
echo "3/6 compile Java"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$OUT/classes" \
  $(find src "$OUT/gen" -name '*.java')
echo "4/6 dex"
if [ -x "$BT/d8" ]; then "$BT/d8" --min-api 24 --lib "$ANDROID_JAR" --output "$OUT" $(find "$OUT/classes" -name '*.class');
else "$BT/dx" --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"; fi
echo "5/6 package web app"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
mkdir -p "$OUT/apk/assets/www" && cp -r "$WEB"/. "$OUT/apk/assets/www/"
cp "$OUT/classes.dex" "$OUT/apk/"
(cd "$OUT/apk" && zip -qr -0 ../unsigned.apk assets/www -i '*.woff2' '*.png' '*.jpg' && zip -qr ../unsigned.apk classes.dex assets)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
echo "6/6 sign"
KS=${KEYSTORE:-debug.keystore}
[ -f "$KS" ] || keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Buy Easy Debug,O=Global Trade,C=CN" >/dev/null 2>&1
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --out "$OUT/BuyEasy-debug.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/BuyEasy-debug.apk" && ls -lh "$OUT/BuyEasy-debug.apk"
