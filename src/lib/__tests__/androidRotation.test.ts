// The rotate fix is a manifest attribute written by a config plugin at
// prebuild time; this test pins the plugin's only decision.

const { setRotation } = jest.requireActual('../../../plugins/withAndroidRotation') as {
  setRotation: (manifest: unknown) => unknown;
};

function manifestWith(...activities: { launcher: boolean }[]) {
  return {
    manifest: {
      application: [
        {
          activity: activities.map(({ launcher }) => ({
            $: { 'android:name': '.MainActivity', 'android:screenOrientation': 'portrait' },
            'intent-filter': launcher
              ? [{ action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] }]
              : [],
          })),
        },
      ],
    },
  };
}

it('follows the device orientation on the launcher activity', () => {
  const manifest = manifestWith({ launcher: false }, { launcher: true });
  setRotation(manifest);
  const [secondary, launcher] = manifest.manifest.application[0]?.activity ?? [];
  expect(launcher?.$['android:screenOrientation']).toBe('user');
  expect(secondary?.$['android:screenOrientation']).toBe('portrait');
});
