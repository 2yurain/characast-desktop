const test = require('node:test');
const assert = require('node:assert/strict');
const { signing, checkUpdate } = require('../tools/release-win.cjs');
const pkg = require('../package.json');

test('Windows 發布必須指定發行者及單一完整簽章來源', () => {
  const env = { CC_WINDOWS_PUBLISHER: 'Test' };
  assert.throws(() => signing({}));
  assert.throws(() => signing(env));
  assert.throws(() => signing({ ...env, CC_SIGN_ACCOUNT: 'test' }));
  assert.throws(() => signing({ ...env, WIN_CSC_LINK: 'file', CC_WINDOWS_CERTIFICATE_SUBJECT: 'test' }));
  assert.equal(signing({ ...env, WIN_CSC_LINK: 'file' }).signtoolOptions.publisherName, 'Test');
  assert.equal(signing({ ...env, CC_SIGN_ENDPOINT: 'https://eus.codesigning.azure.net/', CC_SIGN_ACCOUNT: 'a', CC_SIGN_PROFILE: 'p' }).azureSignOptions.publisherName, 'Test');
});

test('擋下錯誤的發行者、版本及安裝檔', () => {
  const cfg = { ...pkg.build.publish[0], publisherName: ['Test'] };
  const info = { version: pkg.version, path: 'setup.exe', sha512: 'abc', files: [{ url: 'setup.exe', sha512: 'abc' }] };
  const check = (config, meta) => checkUpdate(config, meta, 'Test', 'setup.exe', 'abc');
  check(cfg, info);
  assert.throws(() => check({ ...cfg, publisherName: ['Other'] }, info));
  assert.throws(() => check(cfg, { ...info, version: '0.0.0' }));
  assert.throws(() => check(cfg, { ...info, sha512: 'def' }));
  assert.throws(() => check(cfg, { ...info, files: [{ url: 'other.exe', sha512: 'abc' }] }));
});
