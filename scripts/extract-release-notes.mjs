import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const rawTag = process.argv[2] || '';
const version = rawTag.replace(/^v/, '') || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');

const lines = changelog.split(/\r?\n/);
const headerPrefix = `## [${version}]`;
let start = lines.findIndex((l) => l.startsWith(headerPrefix));

if (start === -1) {
  console.log(`Parachute ${version} is ready for Windows and Android.`);
  console.log('');
  console.log('- Download the Windows Setup installer if you want desktop and Start Menu shortcuts.');
  console.log('- Download the Windows Portable file if you want to run Parachute straight from a folder or USB drive.');
  console.log('- Download the Android APK to install Parachute on your phone.');
  process.exit(0);
}

let end = lines.length;
for (let i = start + 1; i < lines.length; i++) {
  if (lines[i].startsWith('## [')) {
    end = i;
    break;
  }
}

const body = lines.slice(start + 1, end).join('\n').trim();
console.log(body);
console.log('');
console.log('---');
console.log('### Files included in this release');
console.log(`- \`Parachute-Setup-${version}.exe\` (Windows installer with shortcuts and uninstaller)`);
console.log(`- \`Parachute-Portable-${version}.exe\` (Windows standalone file, no install needed)`);
console.log(`- \`Parachute-${version}.apk\` (Android app installer)`);
console.log('- `SHA256SUMS.txt` (verification checksums for every download)');
