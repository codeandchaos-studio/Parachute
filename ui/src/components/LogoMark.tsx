export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="pcBg" x1="0" y1="0" x2="256" y2="256" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B0764" />
          <stop offset="50%" stopColor="#6D28D9" />
          <stop offset="100%" stopColor="#A855F7" />
        </linearGradient>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#pcBg)" />
      <rect x="10" y="10" width="236" height="236" rx="54" stroke="#E9D5FF" strokeOpacity="0.34" strokeWidth="4" />
      <path d="M52 128C52 80.5 86 48 128 48C170 48 204 80.5 204 128H168C168 103 151 86 128 86C105 86 88 103 88 128H52Z" fill="#FFFFFF" />
      <path d="M88 128C88 103 105 86 128 86C151 86 168 103 168 128H88Z" fill="#C4B5FD" />
      <path d="M62 128L116 184M102 128L124 184M154 128L132 184M194 128L140 184" stroke="#F5F3FF" strokeWidth="7" strokeLinecap="round" />
      <rect x="112" y="178" width="32" height="28" rx="8" fill="#FFFFFF" />
      <rect x="122" y="187" width="12" height="10" rx="3" fill="#7C3AED" />
    </svg>
  );
}
