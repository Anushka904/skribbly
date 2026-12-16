/** Skribbly wordmark: a squiggle mark plus puffy sign lettering. */
export function Brand() {
  return (
    <a aria-label="Skribbly home" className="brand" href="/">
      <span className="brand__mark">
        <svg viewBox="0 0 44 44" fill="none" aria-hidden="true">
          <path d="M8 27C8 15 17 7 27 10C35 12 39 21 34 29C29 37 18 38 12 31C8 27 11 20 17 19C23 18 27 23 24 28" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M28 8L35 7M34 7L35 14" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
        </svg>
      </span>
      <span className="brand__word">skribbly<span>.</span></span>
    </a>
  );
}
