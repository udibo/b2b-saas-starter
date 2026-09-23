/**
 * The eight primitives this starter's screens are built from. They are plain
 * Tailwind over the tokens in `main.css` — no component library, no runtime
 * dependency, nothing to eject from.
 *
 * Their props follow shadcn/ui's shapes (`variant`, `size`, `asChild`-free),
 * so a project that later wants the real thing can drop shadcn components in
 * beside these without rewriting the call sites.
 *
 * @module
 */

import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";

/** Joins class names, dropping the falsy ones. */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export type ButtonVariant =
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive";
export type ButtonSize = "sm" | "default";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-accent text-accent-ink hover:opacity-90",
  secondary: "bg-border/60 text-ink hover:bg-border",
  outline: "border border-border bg-surface-raised text-ink hover:bg-border/30",
  ghost: "text-ink hover:bg-border/40",
  destructive: "bg-danger text-accent-ink hover:opacity-90",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-xs",
  default: "h-9 px-3.5 text-sm",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * A submission in flight. The button stays focusable and says so with
   * `aria-disabled`, and a click, Enter or Space on it does nothing. Use it
   * instead of `disabled`, which drops keyboard focus to the page body.
   */
  pending?: boolean;
}

export function Button(
  {
    variant = "default",
    size = "default",
    pending = false,
    className,
    onClick,
    ...props
  }: ButtonProps,
) {
  return (
    <button
      {...props}
      aria-disabled={pending || props["aria-disabled"]}
      onClick={pending ? (event) => event.preventDefault() : onClick}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-md font-medium",
        "transition-opacity disabled:pointer-events-none disabled:opacity-50",
        "aria-disabled:not-focus-visible:opacity-50",
        FOCUS,
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
    />
  );
}

export function Input(
  { className, ...props }: InputHTMLAttributes<HTMLInputElement>,
) {
  return (
    <input
      {...props}
      className={cn(
        "h-9 w-full rounded-md border border-border bg-surface-raised px-2.5 text-sm",
        "placeholder:text-ink-muted",
        FOCUS,
        className,
      )}
    />
  );
}

export function Select(
  { className, ...props }: SelectHTMLAttributes<HTMLSelectElement>,
) {
  return (
    <select
      {...props}
      className={cn(
        "h-9 rounded-md border border-border bg-surface-raised px-2 text-sm",
        FOCUS,
        className,
      )}
    />
  );
}

export function Label(
  { className, ...props }: LabelHTMLAttributes<HTMLLabelElement>,
) {
  return (
    <label
      {...props}
      className={cn("text-xs font-medium text-ink-muted", className)}
    />
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cn(
        "rounded-lg border border-border bg-surface-raised",
        className,
      )}
    />
  );
}

export function CardHeader(
  { title, description }: { title: ReactNode; description?: ReactNode },
) {
  return (
    <div className="border-b border-border px-4 py-3">
      <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
      {description
        ? <p className="mt-1 text-xs text-ink-muted">{description}</p>
        : null}
    </div>
  );
}

export type BadgeVariant = "default" | "outline" | "ok" | "danger";

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  default: "bg-border/60 text-ink",
  outline: "border border-border text-ink-muted",
  ok: "bg-ok/15 text-ok",
  danger: "bg-danger/15 text-danger",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge(
  { variant = "default", className, ...props }: BadgeProps,
) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium",
        BADGE_VARIANTS[variant],
        className,
      )}
    />
  );
}

export type AlertVariant = "default" | "ok" | "danger";

const ALERT_VARIANTS: Record<AlertVariant, string> = {
  default: "border-border bg-border/25 text-ink",
  ok: "border-ok/30 bg-ok/10 text-ink",
  danger: "border-danger/30 bg-danger/10 text-ink",
};

export function Alert(
  { variant = "default", className, ...props }:
    & HTMLAttributes<HTMLDivElement>
    & { variant?: AlertVariant },
) {
  return (
    <div
      {...props}
      role="status"
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        ALERT_VARIANTS[variant],
        className,
      )}
    />
  );
}

/** A monospace inline code span, for ids and claims. */
export function Code({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <code
      {...props}
      className={cn(
        "rounded bg-border/50 px-1 py-0.5 font-mono text-xs",
        className,
      )}
    />
  );
}
