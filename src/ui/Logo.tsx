/** The storm-ring mark: a closing ring with the cut slashed through it. Original LGH artwork. */
export function Logo({ size = 22, spin = false }: { size?: number; spin?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden className={spin ? "logo-spin" : undefined}>
      <defs>
        <linearGradient id="ffring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb347" />
          <stop offset=".45" stopColor="#ff5a1f" />
          <stop offset="1" stopColor="#a28dff" />
        </linearGradient>
        <linearGradient id="ffcore" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1d6" />
          <stop offset="1" stopColor="#ff7a3d" />
        </linearGradient>
      </defs>
      <circle className="ring" cx="256" cy="256" r="168" fill="none" stroke="url(#ffring)" strokeWidth="34" strokeLinecap="round" strokeDasharray="880 176" transform="rotate(-58 256 256)" />
      <circle cx="256" cy="256" r="122" fill="none" stroke="#a28dff" strokeOpacity=".35" strokeWidth="6" strokeDasharray="14 18" />
      <path className="slash" d="M150 362 L338 150 L362 174 L174 386 Z" fill="url(#ffcore)" />
      <path className="slash" d="M338 150 L392 122 L362 174 Z" fill="#fff1d6" />
      <circle cx="256" cy="256" r="18" fill="#0b0b0f" stroke="#ffb347" strokeWidth="6" />
    </svg>
  );
}
