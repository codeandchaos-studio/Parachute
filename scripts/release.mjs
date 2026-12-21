import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mode = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

if (!['patch', 'minor', 'major', 'lock'].includes(mode)) {
  console.error('Usage: npm run release:patch | release:minor | release:major | release:lock');
  process.exit(1);
}

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

function run(cmd, capture = false) {
  return execSync(cmd, {
    cwd: root,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
}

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

function toPlainLanguage(subject) {
  const clean = subject
    .replace(/^(feat|fix|docs|style|refactor|perf|ci|chore|build|release)(\([^)]*\))?:\s*/i, '')
    .trim();
  if (!clean) return '';
  const sentence = clean.charAt(0).toUpperCase() + clean.slice(1);
  return sentence.endsWith('.') ? sentence : `${sentence}.`;
}

function collectRecentHighlights() {
  try {
    const lastTag = run('git describe --tags --abbrev=0', true).trim();
    const log = run(`git log ${lastTag}..HEAD --pretty=format:%s`, true).trim();
    const lines = log
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !/^release:/i.test(s))
      .map(toPlainLanguage)
      .filter(Boolean);
    if (lines.length > 0) return lines;
  } catch {
    // fallback below
  }
  return ['General improvements, reliability fixes, and small refinements across Windows and Android.'];
}

if (mode === 'lock') {
  console.log(`Current version: v${pkg.version}`);
  console.log('To publish a new version automatically, run one of:');
  console.log('  npm run release:patch   (bug fixes and small updates)');
  console.log('  npm run release:minor   (new features)');
  console.log('  npm run release:major   (big redesign or major release)');
  process.exit(0);
}

const prevVersion = pkg.version;
const nextVersion = bump(prevVersion, mode);
const tag = `v${nextVersion}`;

// 1. Update all version manifests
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

const readmePath = path.join(root, 'README.md');
let rd = fs.readFileSync(readmePath, 'utf8');
rd = rd.replace(/VERSION-\d+\.\d+\.\d+-/g, `VERSION-${nextVersion}-`);
rd = rd.replace(/Released \(v\d+\.\d+\.\d+\)/g, `Released (v${nextVersion})`);
fs.writeFileSync(readmePath, rd);

// 2. Auto-populate plain-language CHANGELOG entry if not already written
const changelogPath = path.join(root, 'CHANGELOG.md');
let cl = fs.readFileSync(changelogPath, 'utf8');
if (!cl.includes(`## [${nextVersion}]`)) {
  const today = new Date().toISOString().slice(0, 10);
  const bullets = collectRecentHighlights().map((line) => `- ${line}`).join('\n');
  const entry =
    `## [${nextVersion}] - ${today}\n\n` +
    `### What is new in Parachute ${nextVersion}\n\n` +
    `${bullets}\n\n`;
  cl = cl.replace(/\n## \[/, `\n${entry}## [`);
  fs.writeFileSync(changelogPath, cl);
}

// 3. Run studio compliance and version consistency check
console.log(`Preparing Parachute ${tag}...`);
run('npm run verify');

if (dryRun) {
  console.log(`Dry run complete for ${tag}. No git commit, tag, or push performed.`);
  process.exit(0);
}

// 4. Commit, tag, and push automatically
console.log(`Committing, tagging ${tag}, and pushing to GitHub...`);
run('git add -A');
run(`git commit -m "release: ${tag}"`);
run(`git tag -a ${tag} -m "Parachute ${tag}"`);
run('git push origin main --tags');

console.log('');
console.log(`Done! Parachute ${tag} is pushed and GitHub Actions is now building the release.`);
console.log('Track build : https://github.com/codeandchaos-studio/Parachute/actions');
console.log(`Release page: https://github.com/codeandchaos-studio/Parachute/releases/tag/${tag}`);
