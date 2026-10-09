/**
 * The primitives this starter's screens are built from. They are plain
 * Tailwind over the tokens in `main.css` — no component library, nothing to
 * eject from. `ui.test.tsx` checks their keyboard and screen-reader behaviour
 * and that the tokens meet WCAG 2.2 AA contrast in both themes.
 *
 * Their props follow shadcn/ui's shapes (`variant`, `size`, `asChild`-free),
 * so a project that later wants the real thing can drop shadcn components in
 * beside these without rewriting the call sites.
 *
 * @module
 */

import {
  type ComponentProps,
  createContext,
  type HTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Link as RouterLink, NavLink } from "react-router";

/** Joins class names, dropping the falsy ones. */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const INSET_FOCUS =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

const CONTROL =
  "rounded-md border border-border-control bg-surface-raised text-sm font-normal text-ink aria-[invalid=true]:border-danger";

export type ButtonVariant =
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive";
export type ButtonSize = "sm" | "default";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-accent text-accent-ink hover:brightness-95",
  secondary: "bg-border/60 text-ink hover:bg-border",
  outline: "border border-border bg-surface-raised text-ink hover:bg-border/30",
  ghost: "text-ink hover:bg-border/40",
  destructive: "bg-danger text-accent-ink hover:brightness-95",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-xs",
  default: "h-9 px-3.5 text-sm",
};

export interface ButtonProps extends ComponentProps<"button"> {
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
        "transition-opacity motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-50",
        "aria-disabled:not-focus-visible:opacity-50",
        FOCUS,
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
    />
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={cn(
        "h-9 w-full px-2.5 placeholder:text-ink-muted",
        CONTROL,
        FOCUS,
        className,
      )}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={cn(
        "min-h-24 w-full px-2.5 py-2 placeholder:text-ink-muted",
        CONTROL,
        FOCUS,
        className,
      )}
    />
  );
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={cn("h-9 w-full px-2", CONTROL, FOCUS, className)}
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

/** What {@link Field} hands its control so the label, hint and error reach it. */
export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

export interface FieldProps {
  label: ReactNode;
  /** Help that stays visible, read after the label. */
  hint?: ReactNode;
  /** What is wrong with the value; marks the control invalid while set. */
  error?: ReactNode;
  id?: string;
  className?: string;
  /** Renders the control; spread what it is given onto it. */
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * A labelled form control with optional hint and error text.
 *
 * @example
 * ```tsx
 * <Field label="Email" hint="We send receipts here." error={errors.email}>
 *   {(control) => <Input {...control} name="email" type="email" />}
 * </Field>
 * ```
 */
export function Field(
  { label, hint, error, id, className, children }: FieldProps,
) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null]
    .filter(Boolean).join(" ");
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={controlId} className="text-sm font-medium text-ink">
        {label}
      </label>
      {hint
        ? <p id={hintId} className="text-xs text-ink-muted">{hint}</p>
        : null}
      {children({
        id: controlId,
        "aria-describedby": describedBy || undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {error
        ? (
          <p id={errorId} className="text-xs font-medium text-danger-ink">
            {error}
          </p>
        )
        : null}
    </div>
  );
}

export interface CheckboxProps extends Omit<ComponentProps<"input">, "type"> {
  label: ReactNode;
}

export function Checkbox({ label, className, id, ...props }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div className={cn("flex items-start gap-2", className)}>
      <input
        {...props}
        id={inputId}
        type="checkbox"
        className={cn(
          "mt-0.5 size-4 shrink-0 accent-accent disabled:opacity-50",
          FOCUS,
        )}
      />
      <label htmlFor={inputId} className="text-sm text-ink">{label}</label>
    </div>
  );
}

export interface SwitchProps
  extends Omit<ComponentProps<"input">, "type" | "role"> {
  label: ReactNode;
}

/**
 * An on/off setting. It is a native checkbox with the `switch` role, so it
 * submits with its form and works before the page's script has loaded.
 */
export function Switch({ label, className, id, ...props }: SwitchProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="relative inline-flex shrink-0">
        <input
          {...props}
          id={inputId}
          type="checkbox"
          role="switch"
          className={cn(
            "peer h-5 w-9 cursor-pointer appearance-none rounded-full border border-transparent",
            "bg-border-control transition-colors checked:bg-accent",
            "disabled:cursor-not-allowed disabled:opacity-50",
            "forced-colors:border-[CanvasText] motion-reduce:transition-none",
            FOCUS,
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0.5 left-0.5 size-4 rounded-full bg-surface-raised",
            "transition-transform peer-checked:translate-x-4",
            "forced-colors:bg-[CanvasText] motion-reduce:transition-none",
          )}
        />
      </span>
      <label htmlFor={inputId} className="text-sm text-ink">{label}</label>
    </div>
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

/** A page's title — its one `h1` — with an optional summary and actions. */
export function PageHeader(
  { title, description, actions }: {
    title: ReactNode;
    description?: ReactNode;
    actions?: ReactNode;
  },
) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight break-words text-ink">
          {title}
        </h1>
        {description
          ? <p className="max-w-prose text-sm text-ink-muted">{description}</p>
          : null}
      </div>
      {actions
        ? <div className="flex flex-wrap items-center gap-2">{actions}</div>
        : null}
    </div>
  );
}

/** What a list shows when it has nothing in it, and the way to add the first. */
export function EmptyState(
  { title, description, action, headingLevel = 2, className }: {
    title: ReactNode;
    description?: ReactNode;
    action?: ReactNode;
    headingLevel?: 2 | 3;
    className?: string;
  },
) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center",
        className,
      )}
    >
      <Heading className="text-base font-semibold text-ink">{title}</Heading>
      {description
        ? <p className="max-w-prose text-sm text-ink-muted">{description}</p>
        : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * A placeholder shape while content loads. It is hidden from assistive
 * technology: mark the container it fills with `aria-busy` instead.
 */
export function Skeleton(
  { className, ...props }: HTMLAttributes<HTMLDivElement>,
) {
  return (
    <div
      aria-hidden="true"
      {...props}
      className={cn(
        "h-4 rounded-md bg-border motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

/**
 * A data table named by `label`, which is also the name of the scroll region
 * that keeps a wide table from widening the page.
 */
export function Table(
  { label, className, children, ...props }: ComponentProps<"table"> & {
    label: string;
  },
) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        "overflow-x-auto rounded-lg border border-border",
        INSET_FOCUS,
      )}
    >
      <table
        {...props}
        className={cn("w-full border-collapse text-left text-sm", className)}
      >
        <caption className="sr-only">{label}</caption>
        {children}
      </table>
    </div>
  );
}

export function TableHeader(
  { className, ...props }: ComponentProps<"thead">,
) {
  return (
    <thead
      {...props}
      className={cn("border-b border-border bg-surface", className)}
    />
  );
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return (
    <tbody {...props} className={cn("divide-y divide-border", className)} />
  );
}

export function TableRow(props: ComponentProps<"tr">) {
  return <tr {...props} />;
}

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      scope="col"
      {...props}
      className={cn(
        "px-3 py-2 text-xs font-medium whitespace-nowrap text-ink-muted",
        className,
      )}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td {...props} className={cn("px-3 py-2 align-middle", className)} />;
}

export interface DialogProps {
  open: boolean;
  /** Called on Cancel, Escape or any other request to close; set `open` false. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** The buttons that act, after Cancel; put a destructive one last. */
  actions?: ReactNode;
  cancelLabel?: string;
}

/**
 * A modal dialog on the native `<dialog>`. Opening it focuses Cancel, so
 * Enter never confirms a destructive action by accident, and closing it
 * returns focus to whatever held it when it opened.
 *
 * @example
 * ```tsx
 * <Dialog
 *   open={confirming}
 *   onClose={() => setConfirming(false)}
 *   title="Archive Roadmap?"
 *   description="Members can still read it, but nobody can change it."
 *   actions={<Button variant="destructive" onClick={archive}>Archive</Button>}
 * />
 * ```
 */
export function Dialog(
  {
    open,
    onClose,
    title,
    description,
    children,
    actions,
    cancelLabel = "Cancel",
  }: DialogProps,
) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      const focusIsLost = dialog.contains(document.activeElement) ||
        document.activeElement === document.body;
      if (focusIsLost && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
      className={cn(
        "m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border",
        "bg-surface-raised p-6 text-ink shadow-xl backdrop:bg-black/50",
      )}
    >
      <h2 id={titleId} className="text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {description
        ? (
          <p id={descriptionId} className="mt-2 text-sm text-ink-muted">
            {description}
          </p>
        )
        : null}
      {children ? <div className="mt-4">{children}</div> : null}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button
          ref={cancelRef}
          type="button"
          variant="outline"
          onClick={onClose}
        >
          {cancelLabel}
        </Button>
        {actions}
      </div>
    </dialog>
  );
}

/**
 * A button that shows and hides a list of links and actions. Escape, a click
 * outside, or choosing an item closes it; Escape and choosing return focus to
 * the button.
 */
export function Menu(
  { label, children, align = "end", "aria-label": ariaLabel }: {
    label: ReactNode;
    children: ReactNode;
    align?: "start" | "end";
    "aria-label"?: string;
  },
) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function closeAndRefocus() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div
      ref={rootRef}
      className="relative inline-block"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        closeAndRefocus();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        {label}
      </Button>
      <div
        id={panelId}
        hidden={!open}
        onClick={(event) => {
          if ((event.target as Element).closest("a, button")) {
            closeAndRefocus();
          }
        }}
        className={cn(
          "absolute z-20 mt-1 min-w-48 rounded-md border border-border bg-surface-raised p-1 shadow-lg",
          align === "end" ? "right-0" : "left-0",
        )}
      >
        {children}
      </div>
    </div>
  );
}

const MENU_ITEM =
  "flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-ink hover:bg-border/40";

/** An action inside a {@link Menu}. */
export function MenuItem({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(MENU_ITEM, INSET_FOCUS, className)}
    />
  );
}

/** A link inside a {@link Menu}; takes the same props as {@link Link}. */
export function MenuLink(
  { href, reloadDocument, className, ...props }: LinkProps,
) {
  return (
    <RouterLink
      {...props}
      to={href}
      reloadDocument={reloadDocument}
      className={cn(MENU_ITEM, INSET_FOCUS, className)}
    />
  );
}

function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((word) => [...word][0].toUpperCase()).join("") || "?";
}

/**
 * A person's picture, or their initials when there is none. It is
 * decorative: show the name beside it, or name the control that holds it.
 */
export function Avatar(
  { name, src, className }: { name: string; src?: string; className?: string },
) {
  const shape = cn("size-8 shrink-0 rounded-full", className);
  if (src) {
    return <img src={src} alt="" className={cn(shape, "object-cover")} />;
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        shape,
        "inline-flex items-center justify-center bg-accent/15 text-xs font-semibold text-ink",
      )}
    >
      {initials(name)}
    </span>
  );
}

export interface LinkProps extends Omit<ComponentProps<"a">, "href"> {
  href: string;
  /**
   * Load the page from the server instead of navigating in the browser. A
   * path this app answers outside its pages, such as `/auth/login`, needs it.
   */
  reloadDocument?: boolean;
}

/** A text link. It navigates between this app's pages without a reload. */
export function Link(
  { href, reloadDocument, className, ...props }: LinkProps,
) {
  return (
    <RouterLink
      {...props}
      to={href}
      reloadDocument={reloadDocument}
      className={cn(
        "rounded-sm font-medium text-accent underline underline-offset-2 hover:no-underline",
        FOCUS,
        className,
      )}
    />
  );
}

/**
 * Links between the sections of one page, such as a settings area. The link
 * whose path is the current URL is marked with `aria-current="page"`.
 */
export function Tabs(
  { label, items }: {
    label: string;
    items: { href: string; label: ReactNode }[];
  },
) {
  return (
    <nav aria-label={label} className="overflow-x-auto border-b border-border">
      <ul className="flex gap-1">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink
              to={item.href}
              end
              className={({ isActive }) =>
                cn(
                  "inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap",
                  isActive
                    ? "border-accent text-ink"
                    : "border-transparent text-ink-muted hover:text-ink",
                  INSET_FOCUS,
                )}
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Where the current page sits; the last item is the current page. */
export function Breadcrumb(
  { items }: { items: { label: ReactNode; href?: string }[] },
) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-ink-muted">
        {items.map((item, index) => {
          const current = index === items.length - 1;
          return (
            <li key={index} className="flex items-center gap-1.5">
              {index > 0 ? <span aria-hidden="true">/</span> : null}
              {item.href && !current
                ? <Link href={item.href}>{item.label}</Link>
                : (
                  <span
                    aria-current={current ? "page" : undefined}
                    className={current ? "text-ink" : undefined}
                  >
                    {item.label}
                  </span>
                )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * The first thing in the page: a link, shown when focused, that jumps past
 * the header to the element whose id `href` names.
 */
export function SkipLink(
  { href = "#main", children = "Skip to content" }: {
    href?: string;
    children?: ReactNode;
  },
) {
  return (
    <a
      href={href}
      className={cn(
        "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50",
        "focus:rounded-md focus:bg-surface-raised focus:px-3 focus:py-2 focus:text-sm",
        "focus:font-medium focus:text-ink focus:shadow-lg",
        FOCUS,
      )}
    >
      {children}
    </a>
  );
}

const AnnounceContext = createContext<((message: string) => void) | null>(
  null,
);

/**
 * Holds one polite live region for everything inside it. Mount it once, around
 * the app, and announce outcomes with {@link useAnnounce}: a screen reader
 * reads a region's text when it changes, not when the region first appears.
 */
export function LiveRegion({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const announce = useCallback((next: string) => {
    setMessage((current) => current === next ? `${next}\u00a0` : next);
  }, []);
  return (
    <AnnounceContext value={announce}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {message}
      </div>
    </AnnounceContext>
  );
}

/**
 * Returns `announce(message)`, which has screen readers read `message` out,
 * the same message twice included. Throws outside a {@link LiveRegion}.
 */
export function useAnnounce(): (message: string) => void {
  const announce = useContext(AnnounceContext);
  if (!announce) {
    throw new Error(
      "useAnnounce needs a <LiveRegion> above it; mount one around the app in routes/main.tsx",
    );
  }
  return announce;
}

/**
 * A notice for the outcome of something a person did: `[notice, setNotice]`
 * like `useState`, except that `setNotice(message)` also announces `message`
 * through {@link useAnnounce}, the same message twice included, and
 * `setNotice(null)` clears the notice without a word. Call `setNotice` where
 * the outcome happens. Throws outside a {@link LiveRegion}.
 */
export function useNotice(): [
  string | null,
  (message: string | null) => void,
] {
  const announce = useAnnounce();
  const [notice, setNotice] = useState<string | null>(null);
  const show = useCallback((message: string | null) => {
    setNotice(message);
    if (message) announce(message);
  }, [announce]);
  return [notice, show];
}

export type BadgeVariant = "default" | "outline" | "ok" | "danger";

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  default: "bg-border/60 text-ink",
  outline: "border border-border text-ink-muted",
  ok: "bg-ok/15 text-ok-ink",
  danger: "bg-danger/15 text-danger-ink",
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
  ok: "border-ok/30 bg-ok/10 text-ok-ink",
  danger: "border-danger/30 bg-danger/10 text-danger-ink",
};

/**
 * A message box. It is static: an outcome that should be read out as it
 * happens also goes through {@link useAnnounce}. A link inside it is drawn in
 * the alert's own ink, so put a filled, button-like link outside the alert.
 */
export function Alert(
  { variant = "default", className, ...props }:
    & HTMLAttributes<HTMLDivElement>
    & { variant?: AlertVariant },
) {
  return (
    <div
      {...props}
      className={cn(
        "rounded-md border px-3 py-2 text-sm [&_a]:text-current",
        ALERT_VARIANTS[variant],
        className,
      )}
    />
  );
}

/** A monospace inline code span, for ids and claims. It wraps anywhere. */
export function Code({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <code
      {...props}
      className={cn(
        "rounded bg-border/50 px-1 py-0.5 font-mono text-xs [overflow-wrap:anywhere]",
        className,
      )}
    />
  );
}
