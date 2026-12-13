// Lets an Android device rotate with the tablet, while iOS keeps the portrait
// lock from app.json's "orientation".
//
// app.json can only set one orientation for both platforms, and prebuild writes
// it into the manifest as android:screenOrientation="portrait". A HarmonyOS
// tablet honours that attribute for an Android-compatible app and offers no
// per-app override, so the app is stuck upright. "user" follows the system's
// auto-rotate setting instead of forcing all four orientations.
const { withAndroidManifest } = require('expo/config-plugins');

function setRotation(manifest) {
  const activities = manifest.manifest.application?.[0]?.activity ?? [];
  const main = activities.find((activity) =>
    (activity['intent-filter'] ?? []).some((filter) =>
      (filter.action ?? []).some((action) => action.$?.['android:name'] === 'android.intent.action.MAIN')
    )
  );
  if (!main) throw new Error('withAndroidRotation: no MAIN activity to unlock');
  main.$['android:screenOrientation'] = 'user';
  return manifest;
}

function withAndroidRotation(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults = setRotation(mod.modResults);
    return mod;
  });
}

module.exports = withAndroidRotation;
module.exports.setRotation = setRotation;
