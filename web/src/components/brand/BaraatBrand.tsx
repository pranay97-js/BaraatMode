export function BaraatArchMark({
  className = "text-primary",
  accent = "#A27A3F",
  size = 28
}: {
  className?: string;
  accent?: string;
  size?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d="M5 23V12C5 7.5 9 4 14 4C19 4 23 7.5 23 12V23" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M9 23V13.5C9 10.5 11.2 8.5 14 8.5C16.8 8.5 19 10.5 19 13.5V23" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M3 23H25" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M11 18H17M10 20.5H18" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function JaaliLattice() {
  return (
    <div className="px-gutter-lg py-gutter-xs opacity-30" aria-hidden="true">
      <svg width="100%" height="14" viewBox="0 0 180 14" fill="none">
        <path
          d="M0 7L7 0L14 7L7 14L0 7ZM18 7L25 0L32 7L25 14L18 7ZM36 7L43 0L50 7L43 14L36 7ZM54 7L61 0L68 7L61 14L54 7ZM72 7L79 0L86 7L79 14L72 7ZM90 7L97 0L104 7L97 14L90 7ZM108 7L115 0L122 7L115 14L108 7ZM126 7L133 0L140 7L133 14L126 7ZM144 7L151 0L158 7L151 14L144 7ZM162 7L169 0L176 7L169 14L162 7Z"
          stroke="#D99424"
          strokeWidth="0.9"
        />
      </svg>
    </div>
  );
}

export function StationArchMotif() {
  return (
    <svg width="140" height="72" viewBox="0 0 140 72" fill="none" aria-hidden="true">
      <path d="M16 68V40C16 20 38 6 70 6C102 6 124 20 124 40V68" stroke="#A27A3F" strokeWidth="1.25" />
      <path d="M26 68V42C26 26 44 14 70 14C96 14 114 26 114 42V68" stroke="#E5DDD1" strokeWidth="1" />
      <circle cx="70" cy="34" r="6" fill="#D99424" fillOpacity="0.2" stroke="#A27A3F" strokeWidth="1.25" />
      <circle cx="70" cy="34" r="2.2" fill="#7A1F2B" />
      <path d="M10 68H130" stroke="#A27A3F" strokeWidth="1" />
    </svg>
  );
}
