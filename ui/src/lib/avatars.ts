export const BUILTIN_AVATARS: { id: string; label: string; group: 'Boys' | 'Girls' }[] = [
  ...Array.from({ length: 16 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return { id: `boy_${n}.png`, label: `Boy ${n}`, group: 'Boys' as const };
  }),
  ...Array.from({ length: 10 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return { id: `girl_${n}.png`, label: `Girl ${n}`, group: 'Girls' as const };
  }),
];

export function resolveAvatarSrc(avatar?: string): string {
  if (!avatar) return './avatars/boy_01.png';
  if (avatar.startsWith('data:image/')) return avatar;
  if (avatar.startsWith('http://') || avatar.startsWith('https://')) return avatar;
  const clean = avatar.replace(/^\.?\/?avatars\//, '').replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!clean) return './avatars/boy_01.png';
  return `./avatars/${clean}`;
}
