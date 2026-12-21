export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diff < 10) return 'Just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const d = new Date(timestamp);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function shortFingerprint(fp: string): string {
  if (!fp) return 'UNSET';
  const clean = fp.replace(/[^A-Fa-f0-9]/g, '').toUpperCase();
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
}

const ADJECTIVES = [
  'Velvet', 'Quiet', 'Swift', 'Bright', 'Amber', 'Clear', 'Silver',
  'Misty', 'Calm', 'Crisp', 'Royal', 'Soft', 'Grand', 'Quick',
];
const NOUNS = [
  'Violet', 'Orchid', 'Canopy', 'Harbor', 'Signal', 'Beacon', 'Meadow',
  'Breeze', 'Lantern', 'Pocket', 'Bridge', 'Feather', 'Glider', 'Comet',
];

export function generateAlias(): string {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${a} ${n}`;
}
