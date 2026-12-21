import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const skipDirs = new Set(['node_modules', 'dist', 'bin', 'obj', 'release', '.git', '.gradle', 'build', 'payload', 'www']);
const textExts = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.css', '.html', '.cs', '.xaml', '.csproj', '.kt', '.kts', '.xml', '.md', '.yml', '.yaml', '.json', '.ps1', '.csv', '.py']);

const bannedPatterns = [
  /\bartificial intelligence\b/i,
  /\bllm\b/i,
  /\bllms\b/i,
  /\bcopilot\b/i,
  /\bchatgpt\b/i,
  /\bopenai\b/i,
  /\bprompt engineering\b/i,
  /\bmachine learning\b/i,
  /\bgenerative ai\b/i,
  /\blocal\s*send\b/i,
  /\u2014/,
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (textExts.has(path.extname(entry.name).toLowerCase())) {
      if (entry.name === 'verify-compliance.mjs' || entry.name === 'package-lock.json') continue;
      const content = fs.readFileSync(full, 'utf8');
      for (const rx of bannedPatterns) {
        if (rx.test(content)) {
          findings.push(`${path.relative(root, full)} matched ${rx}`);
        }
      }
    }
  }
}

walk(root);

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const winProj = fs.readFileSync(path.join(root, 'desktop-win', 'Parachute.Win.csproj'), 'utf8');
const setupProj = fs.readFileSync(path.join(root, 'installer-win', 'Parachute.Setup.csproj'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');

if (!winProj.includes(`<Version>${pkg.version}</Version>`)) findings.push('Parachute.Win.csproj version mismatch');
if (!setupProj.includes(`<Version>${pkg.version}</Version>`)) findings.push('Parachute.Setup.csproj version mismatch');
if (!gradle.includes(`versionName = "${pkg.version}"`)) findings.push('android build.gradle.kts version mismatch');

if (findings.length > 0) {
  console.error('Compliance check failed:');
  for (const f of findings) console.error(' -', f);
  process.exit(1);
}

console.log(`Compliance check passed for Parachute v${pkg.version}.`);
