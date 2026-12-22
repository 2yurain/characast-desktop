const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const yaml = require('js-yaml');
const pkg = require('../package.json');
const { owner, repo } = pkg.build.publish[0];

function signing(env) {
  const publisherName = env.CC_WINDOWS_PUBLISHER?.trim();
  const certificateSubjectName = env.CC_WINDOWS_CERTIFICATE_SUBJECT?.trim();
  const { CC_SIGN_ENDPOINT: endpoint, CC_SIGN_ACCOUNT: codeSigningAccountName, CC_SIGN_PROFILE: certificateProfileName } = env;
  const cloud = endpoint || codeSigningAccountName || certificateProfileName;
  if (!publisherName || [cloud, certificateSubjectName, env.WIN_CSC_LINK].filter(Boolean).length !== 1) {
    throw Error('請設定 CC_WINDOWS_PUBLISHER 和唯一的 Windows 簽章來源');
  }
  if (cloud) {
    if (!/^https:\/\/[\w-]+\.codesigning\.azure\.net\/?$/.test(endpoint) || !codeSigningAccountName || !certificateProfileName) {
      throw Error('請確認 Microsoft Artifact Signing 設定');
    }
    return { azureSignOptions: { publisherName, endpoint, codeSigningAccountName, certificateProfileName } };
  }
  return { signtoolOptions: { publisherName, certificateSubjectName, signingHashAlgorithms: ['sha256'] } };
}

function checkUpdate(config, manifest, publisher, installer, hash) {
  const names = [].concat(config.publisherName || []);
  if (config.provider !== 'github' || config.owner !== owner || config.repo !== repo ||
      names.length !== 1 || names[0] !== publisher || manifest.version !== pkg.version ||
      manifest.files?.length !== 1 || manifest.files[0].url !== installer ||
      manifest.path !== installer || manifest.sha512 !== hash || manifest.files[0].sha512 !== hash) {
    throw Error('發行者或更新檔資訊不符');
  }
}

async function main(publish) {
  process.chdir(path.resolve(__dirname, '..'));
  const options = signing(process.env);
  const publisher = process.env.CC_WINDOWS_PUBLISHER.trim();
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  function checkSource() {
    if (git('status', '--porcelain') || git('rev-parse', 'HEAD') !== sha ||
        git('ls-remote', 'https://github.com/' + owner + '/' + repo + '.git', 'refs/heads/main').split(/\s/)[0] !== sha) {
      throw Error('請先確認本機乾淨且與遠端 main 一致');
    }
  }
  if (publish) checkSource();
  // 每次都建置到新目錄，避免沿用上次產物。
  fs.mkdirSync('dist', { recursive: true });
  const output = fs.mkdtempSync('dist/signed-');
  const { build, Platform, Arch } = require('electron-builder');
  await build({ targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never',
    config: { ...pkg.build, directories: { output }, forceCodeSigning: true,
      win: { ...pkg.build.win, ...options, verifyUpdateCodeSignature: true, artifactName: 'CharaCast-Desktop-Setup-${version}.${ext}' } } });
  const file = name => path.resolve(output, name);
  const installer = 'CharaCast-Desktop-Setup-' + pkg.version + '.exe';
  for (const name of ['win-unpacked/' + pkg.build.productName + '.exe', installer]) {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(__dirname, 'verify-signature.ps1'), '-FilePath', file(name), '-Publisher', publisher], { stdio: 'inherit' });
  }
  const read = name => yaml.load(fs.readFileSync(file(name), 'utf8'));
  checkUpdate(read('win-unpacked/resources/app-update.yml'), read('latest.yml'), publisher, installer,
    createHash('sha512').update(fs.readFileSync(file(installer))).digest('base64'));
  if (!fs.statSync(file(installer + '.blockmap')).size) throw Error('更新索引空白');
  console.log('簽章與更新檔驗證成功', output);
  if (!publish) return;
  checkSource();
  const tag = 'v' + pkg.version;
  const release = (action, ...args) => execFileSync('gh', ['release', action, tag, '--repo', owner + '/' + repo, ...args], { stdio: 'inherit' });
  release('create', '--draft', '--target', sha, '--generate-notes', file(installer), file(installer + '.blockmap'), file('latest.yml'));
  release('edit', '--draft=false');
}

module.exports = { signing, checkUpdate };
if (require.main === module) main(process.argv.includes('--publish')).catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
