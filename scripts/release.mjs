import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mode = process.argv[2];

if (!['patch', 'minor', 'major', 'lock'].includes(mode)) {
  console.error('Usage: node scripts/release.mjs <patch|minor|major|lock>');
  process.exit(1);
}

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

function bump(ver, kind) {
  const [maj, min, pat] = ver.split('.').map((n) => Number.parseInt(n, 10));
  if (kind === 'major') return `${maj + 1}.0.0`;
  if (kind === 'minor') return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

function versionCodeOf(ver) {
  const [maj, min, pat] = ver.split('.').map((n) => Number.parseInt(n, 10));
  return maj * 10000 + min * 100 + pat;
}

const nextVersion = mode === 'lock' ? pkg.version : bump(pkg.version, mode);
const tag = `v${nextVersion}`;

if (mode !== 'lock') {
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  const uiPkgPath = path.join(root, 'ui', 'package.json');
  const uiPkg = JSON.parse(fs.readFileSync(uiPkgPath, 'utf8'));
  uiPkg.version = nextVersion;
  fs.writeFileSync(uiPkgPath, `${JSON.stringify(uiPkg, null, 2)}\n`);

  for (const rel of ['desktop-win/Parachute.Win.csproj', 'installer-win/Parachute.Setup.csproj']) {
    const p = path.join(root, rel);
    let txt = fs.readFileSync(p, 'utf8');
    txt = txt.replace(/<Version>[^<]+<\/Version>/, `<Version>${nextVersion}</Version>`);
    txt = txt.replace(/<AssemblyVersion>[^<]+<\/AssemblyVersion>/, `<AssemblyVersion>${nextVersion}.0</AssemblyVersion>`);
    txt = txt.replace(/<FileVersion>[^<]+<\/FileVersion>/, `<FileVersion>${nextVersion}.0</FileVersion>`);
    fs.writeFileSync(p, txt);
  }

  const gradlePath = path.join(root, 'android', 'app', 'build.gradle.kts');
  let g = fs.readFileSync(gradlePath, 'utf8');
  g = g.replace(/versionCode\s*=\s*\d+/, `versionCode = ${versionCodeOf(nextVersion)}`);
  g = g.replace(/versionName\s*=\s*"[^"]+"/, `versionName = "${nextVersion}"`);
  fs.writeFileSync(gradlePath, g);

  const enginePath = path.join(root, 'android', 'app', 'src', 'main', 'java', 'org', 'codeandchaos', 'parachute', 'ParachuteEngine.kt');
  let eng = fs.readFileSync(enginePath, 'utf8');
  eng = eng.replace(/put\("version",\s*"\d+\.\d+\.\d+"\)/, `put("version", "${nextVersion}")`);
  fs.writeFileSync(enginePath, eng);

  const changelogPath = path.join(root, 'CHANGELOG.md');
  let cl = fs.readFileSync(changelogPath, 'utf8');
  if (!cl.includes(`## [${nextVersion}]`)) {
    const today = new Date().toISOString().slice(0, 10);
    const entry =
      `## [${nextVersion}] - ${today}\n\n` +
      `### What is new in Parachute ${nextVersion}\n\n` +
      `- Write plain, easy-to-read updates here before you tag and publish this release.\n\n`;
    cl = cl.replace(/\n## \[/, `\n${entry}## [`);
    fs.writeFileSync(changelogPath, cl);
  }

  console.log(`Updated version files to ${nextVersion}.`);
}

console.log('');
console.log('No tag was pushed automatically. Verify your local builds first:');
console.log('  1. npm run package:win');
console.log('  2. npm run package:android');
console.log(`  3. Test release/Parachute-Portable-${nextVersion}.exe and release/Parachute-${nextVersion}.apk`);
console.log(`  4. Update CHANGELOG.md with clear, everyday notes for ${nextVersion}`);
console.log('  5. When ready to publish manually, run:');
console.log(`     git add -A && git commit -m "release: ${tag}"`);
console.log(`     git tag ${tag}`);
console.log(`     git push origin main --tags`);
