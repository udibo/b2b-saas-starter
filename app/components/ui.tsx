/**
 * The handful of building blocks every page uses. Restyle them here and every
 * page follows.
 *
 * @module
 */

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { Form, Link, useLocation, useNavigate, useNavigation } from "react-router";

function classes(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** A page's heading row, with an optional action beside it. Its heading takes focus after a navigation. */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-balance">
          {title}
        </h1>
        {description ? <p className="text-ink-muted">{description}</p> : null}
      </div>
      {action}
    </header>
  );
}

const BUTTON = `inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-5 py-2 text-sm font-semibold shadow-xs aria-disabled:cursor-wait ${FOCUS}`;

const VARIANTS = {
  primary: "bg-accent text-accent-ink hover:underline hover:underline-offset-4",
  outline: "border border-control-border bg-surface hover:bg-canvas",
  danger: "border border-danger text-danger hover:bg-danger-surface",
} as const;

/**
 * A form's submit button. It says it is working while its own form is being
 * sent, and refuses a second press while any form on the page is, so a double
 * click never sends a change twice.
 */
export function SubmitButton({
  children,
  variant = "primary",
  name,
  value,
}: {
  children: ReactNode;
  variant?: keyof typeof VARIANTS;
  name?: string;
  value?: string;
}): ReactNode {
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting";
  const sending = submitting && (name === undefined || navigation.formData?.get(name) === value);
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-disabled={submitting}
      onClick={(event) => {
        if (submitting) event.preventDefault();
      }}
      className={classes(BUTTON, VARIANTS[variant], submitting && "opacity-70")}
    >
      {sending ? "Working…" : children}
    </button>
  );
}

/** A link styled as a button. */
export function ButtonLink({
  variant = "primary",
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: keyof typeof VARIANTS }): ReactNode {
  return <Link {...props} className={classes(BUTTON, VARIANTS[variant], className)} />;
}

/** A labelled text input with its error beside it. */
export function TextField({
  label,
  name,
  error,
  hint,
  ...props
}: Omit<ComponentProps<"input">, "name"> & {
  label: string;
  name: string;
  error?: string | null;
  hint?: string;
}): ReactNode {
  const id = `field-${name}`;
  const described = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={described.length > 0 ? described.join(" ") : undefined}
        className="border-control-border block min-h-11 w-full rounded-lg border bg-surface px-3 focus-visible:outline-2 focus-visible:outline-accent"
        {...props}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A ref for a form that moves focus to its first invalid field each time
 * `result`, the action's answer, changes. Mark fields invalid with
 * {@linkcode TextField}'s `error`.
 */
export function useFocusFirstInvalid(result: unknown): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (result === undefined) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [result]);
  return form;
}

const AnnounceContext = createContext<((message: string) => void) | null>(null);

/**
 * One polite live region for everything inside it; mount it once around the
 * app and announce outcomes with {@linkcode useAnnounce}. A screen reader
 * reads a region when its text changes, not when it first appears.
 */
export function LiveRegion({ children }: { children: ReactNode }): ReactNode {
  const [message, setMessage] = useState("");
  const announce = useCallback((next: string) => {
    setMessage((current) => (current === next ? `${next} ` : next));
  }, []);
  return (
    <AnnounceContext value={announce}>
      {children}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {message}
      </div>
    </AnnounceContext>
  );
}

/** `announce(message)` reads `message` out through the {@linkcode LiveRegion} above; a no-op without one. */
export function useAnnounce(): (message: string) => void {
  return useContext(AnnounceContext) ?? noAnnouncement;
}

function noAnnouncement(): void {}

/**
 * Announces a text message through the {@linkcode LiveRegion}. Set
 * `announce={false}` on a secondary notice when an action outcome takes priority.
 */
export function Notice({
  tone = "info",
  announce = true,
  children,
}: {
  tone?: "info" | "ok" | "danger";
  announce?: boolean;
  children: ReactNode;
}): ReactNode {
  const announceMessage = useAnnounce();
  const text = announce && typeof children === "string" ? children : null;
  useEffect(() => {
    if (text) announceMessage(text);
  }, [announceMessage, text]);
  const tones = {
    info: "border-border bg-surface",
    ok: "border-ok bg-ok-surface text-ok",
    danger: "border-danger bg-danger-surface text-danger",
  } as const;
  return <div className={classes("rounded-md border p-4", tones[tone])}>{children}</div>;
}

/** What a list shows when it has nothing in it, and the next step. */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <div className="rounded-xl border border-dashed border-border bg-surface px-5 py-12 text-center">
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 text-ink-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** A bordered panel. */
export function Panel({ children, label }: { children: ReactNode; label?: string }): ReactNode {
  return (
    <section
      aria-label={label}
      className="space-y-4 rounded-xl border border-border bg-surface p-4 shadow-xs sm:p-6"
    >
      {children}
    </section>
  );
}

/** Shown while the next page loads, so a slow answer never looks like a frozen one. */
export function PendingIndicator(): ReactNode {
  const navigation = useNavigation();
  if (navigation.state !== "loading") return null;
  return <output className="block text-sm text-ink-muted">Loading…</output>;
}

/** The first thing on the page: a link, shown when focused, that jumps to the main content. */
export function SkipLink(): ReactNode {
  return (
    <a
      href="#main"
      className={`sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium ${FOCUS}`}
    >
      Skip to content
    </a>
  );
}

/** Moves focus to the page heading after every navigation but the first, so a screen reader starts at the new page. */
export function FocusOnNavigate(): null {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    document.querySelector<HTMLElement>("#main h1")?.focus();
  }, [pathname]);
  return null;
}

const CONFIRM_TRIGGER = "[data-confirm-trigger]";

interface RowPlace {
  list: Element;
  index: number;
  heading: HTMLElement | null;
}

function rowPlace(trigger: HTMLElement): RowPlace | null {
  const row = trigger.closest("li");
  const list = row?.parentElement;
  if (!row || !list) return null;
  const labelledBy = list.getAttribute("aria-labelledby");
  const named = labelledBy ? document.getElementById(labelledBy) : null;
  return {
    list,
    index: Array.from(list.children).indexOf(row),
    heading:
      named ??
      Array.from(list.closest("section")?.querySelectorAll<HTMLElement>("h2, h3, h4") ?? []).find(
        (heading) => !list.contains(heading),
      ) ??
      null,
  };
}

function focusAfterRemoval(place: RowPlace | null): void {
  const next = place?.list.isConnected
    ? Array.from(place.list.children)
        .slice(place.index)
        .map((row) => row.querySelector<HTMLElement>(CONFIRM_TRIGGER))
        .find((control) => control !== null)
    : undefined;
  if (next) {
    next.focus();
    return;
  }
  const heading = place?.heading;
  if (heading?.isConnected) {
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus();
    return;
  }
  document.querySelector<HTMLElement>("#main h1")?.focus();
}

/**
 * A destructive action behind a confirmation. The trigger links to
 * `?confirm=<id>`, so the confirmation works without JavaScript; with it, the
 * confirmation is a modal dialog that focuses Cancel first, so Enter never
 * confirms by accident, and returns focus to the trigger when it closes. When
 * the action removed the trigger's list row, focus moves to the same control
 * on the next row, or to the list's heading (its `aria-labelledby`, else its
 * section's heading) when no following row has one; a removed trigger outside
 * a list sends focus to the page heading. The confirm button posts `fields` to
 * the page's action; until that settles, Cancel and Escape leave the dialog
 * open.
 */
export function ConfirmAction({
  id,
  label,
  title,
  description,
  confirmLabel,
  fields,
}: {
  id: string;
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  fields: Record<string, string>;
}): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const settling = navigation.state !== "idle" && navigation.formMethod !== undefined;
  const params = new URLSearchParams(location.search);
  const open = params.get("confirm") === id;
  params.delete("confirm");
  const closed = `${location.pathname}${params.size > 0 ? `?${params}` : ""}`;
  params.set("confirm", id);
  const opening = `${location.pathname}?${params}`;
  const dialogId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLAnchorElement>(null);
  const trigger = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return undefined;
    if (typeof element.showModal === "function") {
      element.close();
      element.showModal();
    }
    cancel.current?.focus();
    const opener = trigger.current;
    const place = opener ? rowPlace(opener) : null;
    return () => {
      if (typeof element.close === "function") element.close();
      if (opener?.isConnected) opener.focus();
      else focusAfterRemoval(place);
    };
  }, [open]);
  const [first, ...rest] = Object.entries(fields);
  return (
    <>
      <Link
        ref={trigger}
        data-confirm-trigger=""
        to={opening}
        replace
        preventScrollReset
        className={classes(BUTTON, VARIANTS.danger)}
      >
        {label}
      </Link>
      {open ? (
        <dialog
          ref={dialog}
          open
          aria-labelledby={`${dialogId}-title`}
          aria-describedby={`${dialogId}-description`}
          onCancel={(event) => {
            event.preventDefault();
            if (!settling) void navigate(closed, { replace: true, preventScrollReset: true });
          }}
          className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-6 text-ink shadow-xl backdrop:bg-black/50"
        >
          <h2 id={`${dialogId}-title`} className="text-lg font-semibold">
            {title}
          </h2>
          <p id={`${dialogId}-description`} className="mt-2 text-sm text-ink-muted">
            {description}
          </p>
          <Form method="post" action={closed} className="mt-6 flex flex-wrap justify-end gap-2">
            {rest.map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <Link
              ref={cancel}
              to={closed}
              replace
              preventScrollReset
              aria-disabled={settling || undefined}
              onClick={(event) => {
                if (settling) event.preventDefault();
              }}
              className={classes(BUTTON, VARIANTS.outline, settling && "opacity-70")}
            >
              Cancel
            </Link>
            <SubmitButton variant="danger" name={first?.[0]} value={first?.[1]}>
              {confirmLabel}
            </SubmitButton>
          </Form>
        </dialog>
      ) : null}
    </>
  );
}
