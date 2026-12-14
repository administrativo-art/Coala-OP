import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { mobileReleaseForPackage, mobileReleaseQuerySchema } from '../../src/lib/mobile-app-release';
import { COALA_GO_RELEASE } from '../../src/lib/mobile-app-release';
import { COALA_APP_INSTALLERS } from '../../src/lib/signage';

test('default version and download now select the only mobile app, Coala Go', () => {
  const expected = { ...COALA_GO_RELEASE, packagePath: COALA_APP_INSTALLERS.mobile.packagePath };
  assert.deepEqual(mobileReleaseForPackage(), expected);
  assert.deepEqual(mobileReleaseForPackage('coalaone.go'), expected);
  assert.equal(expected.packagePath, '/app/CoalaGo.apk');
  assert.ok(expected.minVersionCode >= 63, 'withdrawal photo capture requires the release that sends the immutable source IDs');
  assert.ok(expected.minVersionCode <= expected.versionCode);
});

test('published Coala Go APK stays within the download size budget', () => {
  const apk = resolve('public/app/CoalaGo.apk');
  const size = statSync(apk).size;
  const descriptor = openSync(apk, 'r');
  const signature = Buffer.alloc(4);
  try { assert.equal(readSync(descriptor, signature, 0, 4, 0), 4); }
  finally { closeSync(descriptor); }
  assert.deepEqual([...signature], [0x50, 0x4b, 0x03, 0x04], 'installer must be an APK/ZIP file');
  assert.ok(size >= 1024 * 1024, 'installer must be a built APK');
  assert.ok(size <= 32 * 1024 * 1024, `installer exceeds 32 MiB: ${size} bytes`);
});

test('withdrawn legacy package never receives the Go installer', () => {
  assert.equal(mobileReleaseForPackage('com.coalaone.notas').packagePath, null);
  const selected = mobileReleaseForPackage('coalaone.go');
  selected.versionCode = 100;
  assert.equal(mobileReleaseForPackage('coalaone.go').versionCode, COALA_GO_RELEASE.versionCode);
});

test('package selection rejects unsupported apps and unknown query fields', () => {
  assert.equal(mobileReleaseQuerySchema.safeParse({}).success, true);
  assert.equal(mobileReleaseQuerySchema.safeParse({ packageName: 'coalaone.go' }).success, true);
  assert.equal(mobileReleaseQuerySchema.safeParse({ packageName: 'evil' }).success, false);
  assert.equal(mobileReleaseQuerySchema.safeParse({ packageName: 'coalaone.go', redirect: '//evil' }).success, false);
  assert.throws(() => mobileReleaseForPackage('evil'));
});
