import type { ReactNode } from "react";

export function Illustration(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 288"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-52 max-w-full text-accent md:w-2/5"
    >
      <defs>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1.5" fill="currentColor" opacity=".24" />
        </pattern>
      </defs>
      <ellipse cx="180" cy="144" rx="178" ry="139" fill="url(#dots)" />
      <g transform="rotate(9 200 139)">
        <rect x="101" y="44" width="193" height="170" rx="16" fill="currentColor" opacity=".22" />
      </g>
      <g transform="rotate(-6 159 153)">
        <rect
          x="59"
          y="65"
          width="209"
          height="164"
          rx="16"
          stroke="currentColor"
          strokeWidth="3"
          fill="var(--surface)"
        />
        <path d="M89 96h76" stroke="currentColor" strokeWidth="10" />
        <path
          d="M120 132h111m-111 32h82m-82 32h57"
          stroke="currentColor"
          opacity=".3"
          strokeWidth="7"
        />
        <path d="m87 131 6 6 11-13m-17 39 6 6 11-13" stroke="currentColor" strokeWidth="4" />
        <circle cx="95" cy="196" r="8" stroke="currentColor" opacity=".5" strokeWidth="3" />
      </g>
      <circle cx="262" cy="193" r="42" fill="currentColor" stroke="var(--canvas)" strokeWidth="6" />
      <path d="m245 193 12 12 23-25" stroke="var(--accent-ink)" strokeWidth="6" />
    </svg>
  );
}
