import type { ReactNode } from "react";

import { APP_NAME } from "../brand.ts";

/** The product's mark and name. Replace the mark with yours. */
export function Logo(): ReactNode {
  return (
    <span className="inline-flex max-w-full items-center gap-2.5 text-lg font-semibold tracking-tight">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-8 shrink-0 text-accent">
        <rect x="3" y="3" width="8" height="8" rx="2" fill="currentColor" />
        <rect x="13" y="3" width="8" height="8" rx="2" fill="currentColor" opacity="0.6" />
        <rect x="3" y="13" width="8" height="8" rx="2" fill="currentColor" opacity="0.6" />
        <rect x="13" y="13" width="8" height="8" rx="2" fill="currentColor" opacity="0.3" />
      </svg>
      {APP_NAME}
    </span>
  );
}
