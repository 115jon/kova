interface KovaLogoProps {
  size?: number;
  className?: string;
  variant?: "icon" | "full";
  theme?: "color" | "monochrome";
  /** Sets the mark on an ink tile, for app-icon style placements. */
  withBackground?: boolean;
}

// The Flint mark: a K struck from three shards, the lower leg in teal.
// Colours come from --kova-mark-ink / --kova-mark-accent (flipped for dark
// themes in styles.css); the literals are fallbacks for surfaces without it.
const INK = "var(--kova-mark-ink, #15191c)";
const ACCENT = "var(--kova-mark-accent, #0283a7)";
const TILE_INK = "#15191c";
const TILE_SHARD = "#eee9e0";
const TILE_ACCENT = "#1fa6cc";

const SHARDS = [
  "M13 8L38 4L40 96L11 91Z",
  "M45 47L66 5L93 9L59 53Z",
  "M50 60L63 50L95 91L69 96Z",
] as const;

// "Kova" in Archivo ExtraBold at 125% width, outlined (SIL OFL).
const WORDMARK = "M78 50V15.62H88.18V32.31L106.89 15.62H119.74L104.02 29.79L120.1 50H107.47L96.52 35.91L88.18 42.66V50ZM140.44 50.6Q135.18 50.6 131.27 49.06Q127.36 47.53 125.2 44.47Q123.04 41.4 123.04 36.8Q123.04 32.17 125.2 29.11Q127.36 26.05 131.27 24.53Q135.18 23.02 140.44 23.02Q145.71 23.02 149.62 24.53Q153.53 26.05 155.69 29.11Q157.84 32.17 157.84 36.8Q157.84 41.4 155.69 44.47Q153.53 47.53 149.62 49.06Q145.71 50.6 140.44 50.6ZM140.44 44.33Q143.05 44.33 144.81 43.44Q146.56 42.56 147.43 40.97Q148.3 39.39 148.3 37.3V36.3Q148.3 34.19 147.43 32.62Q146.56 31.04 144.81 30.17Q143.05 29.3 140.44 29.3Q137.83 29.3 136.08 30.17Q134.33 31.04 133.46 32.62Q132.59 34.19 132.59 36.3V37.3Q132.59 39.39 133.46 40.97Q134.33 42.56 136.08 43.44Q137.83 44.33 140.44 44.33ZM172.3 50 159.69 23.62H169.72L174.79 35.53Q175.11 36.28 175.54 37.42Q175.97 38.57 176.43 39.74Q176.89 40.9 177.21 41.82H177.66Q178.01 40.88 178.44 39.7Q178.87 38.51 179.32 37.37Q179.77 36.22 180.09 35.47L185.05 23.62H194.75L182.14 50ZM207.97 50.6Q205.52 50.6 203.4 50.24Q201.28 49.88 199.7 49Q198.12 48.13 197.24 46.61Q196.36 45.1 196.36 42.77Q196.36 39.6 198.07 37.78Q199.78 35.97 202.93 35.13Q206.07 34.29 210.35 34.06Q214.62 33.83 219.76 33.83V33.03Q219.76 31.52 219 30.62Q218.24 29.71 216.76 29.31Q215.28 28.92 213.05 28.92Q211.46 28.92 209.97 29.15Q208.49 29.38 207.54 29.91Q206.59 30.44 206.59 31.37V31.75H197.25Q197.2 31.55 197.18 31.4Q197.17 31.24 197.17 31.01Q197.17 28.66 199.02 26.86Q200.87 25.05 204.52 24.04Q208.17 23.02 213.55 23.02Q218.53 23.02 221.97 23.89Q225.42 24.75 227.21 26.67Q229 28.6 229 31.84V42.38Q229 43.24 229.38 43.79Q229.77 44.33 230.64 44.33H233.3V49.67Q232.58 49.95 231.04 50.28Q229.5 50.6 227.73 50.6Q225.26 50.6 223.78 50.09Q222.3 49.58 221.57 48.71Q220.84 47.84 220.53 46.8H220.13Q218.7 47.97 216.85 48.84Q214.99 49.7 212.77 50.15Q210.56 50.6 207.97 50.6ZM210.57 44.73Q211.71 44.73 213.25 44.48Q214.79 44.22 216.29 43.67Q217.79 43.12 218.77 42.24Q219.76 41.37 219.76 40.1V38.59Q214.84 38.59 211.68 38.99Q208.52 39.39 207.02 40.21Q205.52 41.03 205.52 42.35Q205.52 43.37 206.26 43.88Q207 44.39 208.17 44.56Q209.34 44.73 210.57 44.73Z";

export function KovaLogo({
  size = 32,
  className = "",
  variant = "icon",
  theme = "color",
  withBackground = false,
}: KovaLogoProps) {
  const mono = theme === "monochrome";
  const ink = mono ? "currentColor" : withBackground ? TILE_SHARD : INK;
  const accent = mono ? "currentColor" : withBackground ? TILE_ACCENT : ACCENT;

  const icon = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={variant === "icon" ? className : undefined}
      style={{ display: "block", flexShrink: 0 }}
      aria-hidden="true"
    >
      {withBackground ? (
        <>
          <rect width="100" height="100" rx="22" fill={mono ? "none" : TILE_INK} />
          <g transform="translate(20 20) scale(0.6)">
            <path d={SHARDS[0]} fill={ink} />
            <path d={SHARDS[1]} fill={ink} />
            <path d={SHARDS[2]} fill={accent} />
          </g>
        </>
      ) : (
        <>
          <path d={SHARDS[0]} fill={ink} />
          <path d={SHARDS[1]} fill={ink} />
          <path d={SHARDS[2]} fill={accent} />
        </>
      )}
    </svg>
  );

  if (variant === "icon") return icon;

  // Wordmark cap height sized to the mark, as in the lockup.
  const wordHeight = size * 0.56;
  return (
    <span
      className={className}
      style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.3) }}
      role="img"
      aria-label="Kova"
    >
      {icon}
      <svg
        height={wordHeight}
        width={(wordHeight * 156) / 36}
        viewBox="77.5 15 156.3 36"
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: "block", flexShrink: 0 }}
        aria-hidden="true"
      >
        <path d={WORDMARK} fill={mono ? "currentColor" : INK} />
      </svg>
    </span>
  );
}
