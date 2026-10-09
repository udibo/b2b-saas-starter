import "@udibo/juniper/utils/global-jsdom";
import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { stub } from "@std/testing/mock";
import {
  configure,
  fireEvent,
  render,
  type RenderResult,
  screen,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  Component,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import { MemoryRouter } from "react-router";

import {
  Alert,
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Link,
  LiveRegion,
  Menu,
  MenuItem,
  MenuLink,
  Select,
  SkipLink,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  Textarea,
  useAnnounce,
  useNotice,
} from "./ui.tsx";

configure({ asyncUtilTimeout: 10_000 });

const mounted: RenderResult[] = [];

function mount(element: ReactElement): RenderResult {
  const result = render(element);
  mounted.push(result);
  return result;
}

function unmountAll(): void {
  for (const result of mounted.splice(0)) {
    result.unmount();
    result.container.remove();
  }
}

afterEach(unmountAll);

interface RenderedButton {
  "aria-disabled"?: boolean;
  disabled?: boolean;
  className: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}

function rendered(element: ReactElement): RenderedButton {
  return element.props as RenderedButton;
}

function click(button: RenderedButton): { prevented: boolean } {
  const outcome = { prevented: false };
  button.onClick?.({
    preventDefault: () => {
      outcome.prevented = true;
    },
  } as MouseEvent<HTMLButtonElement>);
  return outcome;
}

describe("Button pending", () => {
  it("stays focusable and says so with aria-disabled, never the native attribute", () => {
    const button = rendered(Button({ type: "submit", pending: true }));

    assertEquals(button["aria-disabled"], true);
    assertFalse(
      button.disabled,
      "a natively disabled button that holds focus drops it to the page body",
    );
  });

  it("cancels a click, which is what stops a second form submit, and skips the caller's onClick", () => {
    let calls = 0;
    const button = rendered(
      Button({ type: "submit", pending: true, onClick: () => calls++ }),
    );

    assert(click(button).prevented, "the submit must be cancelled");
    assertEquals(calls, 0);
  });

  it("submits and runs onClick as usual once it is idle", () => {
    let calls = 0;
    const button = rendered(Button({ type: "submit", onClick: () => calls++ }));

    assertFalse(click(button).prevented);
    assertEquals(calls, 1);
    assertFalse(button["aria-disabled"]);
  });

  it("dims while pending except under a keyboard focus ring (WCAG 1.4.11)", () => {
    const { className } = rendered(Button({ pending: true }));

    assert(
      className.split(" ").includes(
        "aria-disabled:not-focus-visible:opacity-50",
      ),
    );
  });
});

describe("Field", () => {
  it("names its control with the label and describes it with the hint and the error", () => {
    mount(
      <Field
        label="Email"
        hint="We send receipts here."
        error="Enter an email address."
      >
        {(control) => <Input {...control} type="email" />}
      </Field>,
    );

    const input = screen.getByRole("textbox", {
      name: "Email",
      description: "We send receipts here. Enter an email address.",
    });
    assertEquals(input.getAttribute("aria-invalid"), "true");
  });

  it("marks nothing invalid and describes the control with the hint alone while there is no error", () => {
    mount(
      <Field label="Name" hint="Shown to your team.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    const input = screen.getByRole("textbox", {
      name: "Name",
      description: "Shown to your team.",
    });
    assertFalse(input.hasAttribute("aria-invalid"));
  });
});

describe("form controls", () => {
  it("draw typed text in ink at regular weight inside a control-border boundary, the pairings the contrast check measures", () => {
    mount(
      <>
        <Field label="Name">{(control) => <Input {...control} />}</Field>
        <Field label="Plan">
          {(control) => (
            <Select {...control}>
              <option>Team</option>
            </Select>
          )}
        </Field>
        <Field label="Notes">{(control) => <Textarea {...control} />}</Field>
      </>,
    );

    for (
      const control of [
        screen.getByRole("textbox", { name: "Name" }),
        screen.getByRole("combobox", { name: "Plan" }),
        screen.getByRole("textbox", { name: "Notes" }),
      ]
    ) {
      for (
        const token of ["border-border-control", "text-ink", "font-normal"]
      ) {
        assert(
          control.classList.contains(token),
          `${control.tagName.toLowerCase()} must use ${token}; without it typed text inherits a label's muted colour or the boundary falls under 3:1`,
        );
      }
    }
  });
});

describe("Checkbox", () => {
  it("is named by its label, and a click on the label toggles it", async () => {
    const user = userEvent.setup();
    mount(<Checkbox label="Send me a weekly summary" />);
    const box = screen.getByRole("checkbox", {
      name: "Send me a weekly summary",
    }) as HTMLInputElement;
    assertFalse(box.checked);

    await user.click(screen.getByText("Send me a weekly summary"));

    assert(box.checked);
  });
});

describe("Table", () => {
  it("names its table and the scroll region around it, and lets the keyboard reach that region (2.1.1)", () => {
    mount(
      <Table label="Projects">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Apollo rebrand</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );

    const region = screen.getByRole("region", { name: "Projects" });
    assertEquals(
      region.tabIndex,
      0,
      "a wide table scrolls, and a region the keyboard cannot reach cannot be scrolled without a pointer",
    );
    assert(
      region.contains(screen.getByRole("table", { name: "Projects" })),
    );
  });
});

describe("SkipLink", () => {
  it("links past the header to #main by default", () => {
    mount(<SkipLink />);

    assertEquals(
      screen.getByRole("link", { name: "Skip to content" }).getAttribute(
        "href",
      ),
      "#main",
    );
  });
});

describe("Link", () => {
  it("links to its href and draws the kit's focus ring", () => {
    mount(
      <MemoryRouter>
        <Link href="/settings">Settings</Link>
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "Settings" });
    assertEquals(link.getAttribute("href"), "/settings");
    assert(link.classList.contains("focus-visible:outline-accent"));
  });
});

function ArchiveDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>Archive…</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Archive Roadmap?"
        description="Nobody can change it afterwards."
        actions={
          <Button type="button" variant="destructive">Archive project</Button>
        }
      />
    </>
  );
}

function modalDialogs() {
  const opened: HTMLDialogElement[] = [];
  const closed: HTMLDialogElement[] = [];
  const showModal = stub(
    HTMLDialogElement.prototype,
    "showModal",
    function (this: HTMLDialogElement) {
      opened.push(this);
      this.setAttribute("open", "");
    },
  );
  const close = stub(
    HTMLDialogElement.prototype,
    "close",
    function (this: HTMLDialogElement) {
      closed.push(this);
      this.removeAttribute("open");
    },
  );
  return {
    opened,
    closed,
    [Symbol.dispose]() {
      unmountAll();
      showModal.restore();
      close.restore();
    },
  };
}

function domEvent(target: Element, type: string, init?: EventInit): Event {
  return new target.ownerDocument.defaultView!.Event(type, init);
}

describe("Dialog", () => {
  it("opens as a modal named by its title, with focus on Cancel rather than the destructive action", async () => {
    using dialogs = modalDialogs();
    const user = userEvent.setup();
    mount(<ArchiveDialog />);

    await user.click(screen.getByRole("button", { name: "Archive…" }));

    assertEquals(dialogs.opened.length, 1, "it must open with showModal");
    const dialog = screen.getByRole("dialog", {
      name: "Archive Roadmap?",
      description: "Nobody can change it afterwards.",
    });
    assert(dialog === dialogs.opened[0]);
    assert(
      document.activeElement === screen.getByRole("button", { name: "Cancel" }),
      "Enter on the first focused control must not archive",
    );
  });

  it("closes on Escape and returns focus to the button that opened it", async () => {
    using dialogs = modalDialogs();
    const user = userEvent.setup();
    mount(<ArchiveDialog />);
    const trigger = screen.getByRole("button", { name: "Archive…" });
    await user.click(trigger);

    await user.keyboard("{Escape}");

    assertEquals(dialogs.closed.length, 1);
    assertFalse(dialogs.opened[0].hasAttribute("open"));
    assert(document.activeElement === trigger, "focus must return to Archive…");
  });

  it("closes on Cancel and returns focus to the button that opened it", async () => {
    using dialogs = modalDialogs();
    const user = userEvent.setup();
    mount(<ArchiveDialog />);
    const trigger = screen.getByRole("button", { name: "Archive…" });
    await user.click(trigger);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    assertEquals(dialogs.closed.length, 1);
    assert(document.activeElement === trigger, "focus must return to Archive…");
  });

  it("closes through onClose on any other request to close, such as a back gesture, and returns focus", async () => {
    using dialogs = modalDialogs();
    const user = userEvent.setup();
    mount(<ArchiveDialog />);
    const trigger = screen.getByRole("button", { name: "Archive…" });
    await user.click(trigger);
    const request = domEvent(dialogs.opened[0], "cancel", { cancelable: true });

    fireEvent(dialogs.opened[0], request);

    assert(
      request.defaultPrevented,
      "a browser that closes the dialog itself leaves open=true behind it",
    );
    assertEquals(dialogs.closed.length, 1);
    assert(document.activeElement === trigger, "focus must return to Archive…");
  });

  it("tells its owner when the browser closes it, as a method=dialog form does, so its button opens it again", async () => {
    using dialogs = modalDialogs();
    const user = userEvent.setup();
    mount(<ArchiveDialog />);
    const trigger = screen.getByRole("button", { name: "Archive…" });
    await user.click(trigger);
    dialogs.opened[0].removeAttribute("open");

    fireEvent(dialogs.opened[0], domEvent(dialogs.opened[0], "close"));
    await user.click(trigger);

    assertEquals(dialogs.opened.length, 2, "Archive… must open it again");
    assert(dialogs.opened[1].hasAttribute("open"));
  });
});

function AccountMenu() {
  return (
    <MemoryRouter>
      <Menu label="Ada">
        <MenuLink href="/settings">Settings</MenuLink>
        <MenuItem>Switch organization</MenuItem>
      </Menu>
    </MemoryRouter>
  );
}

describe("Menu", () => {
  it("says whether it is open with aria-expanded and shows its items only while it is", async () => {
    const user = userEvent.setup();
    mount(<AccountMenu />);
    const trigger = screen.getByRole("button", { name: "Ada" });
    assertEquals(trigger.getAttribute("aria-expanded"), "false");
    assertEquals(screen.queryAllByRole("link", { name: "Settings" }).length, 0);

    await user.click(trigger);

    assertEquals(trigger.getAttribute("aria-expanded"), "true");
    assertEquals(screen.getAllByRole("link", { name: "Settings" }).length, 1);
  });

  it("closes on Escape from inside the list and returns focus to its button", async () => {
    const user = userEvent.setup();
    mount(<AccountMenu />);
    const trigger = screen.getByRole("button", { name: "Ada" });
    await user.click(trigger);
    await user.tab();
    assert(
      document.activeElement === screen.getByRole("link", { name: "Settings" }),
    );

    await user.keyboard("{Escape}");

    assertEquals(trigger.getAttribute("aria-expanded"), "false");
    assert(document.activeElement === trigger, "focus must return to Ada");
  });

  it("closes when an item is chosen and returns focus to its button", async () => {
    const user = userEvent.setup();
    mount(<AccountMenu />);
    const trigger = screen.getByRole("button", { name: "Ada" });
    await user.click(trigger);

    await user.click(
      screen.getByRole("button", { name: "Switch organization" }),
    );

    assertEquals(trigger.getAttribute("aria-expanded"), "false");
    assert(document.activeElement === trigger);
  });

  it("draws a link item as a menu row, with none of a text link's colour or underline", async () => {
    const user = userEvent.setup();
    mount(<AccountMenu />);
    await user.click(screen.getByRole("button", { name: "Ada" }));

    const settings = screen.getByRole("link", { name: "Settings" });
    for (const textLink of ["text-accent", "underline", "font-medium"]) {
      assertFalse(
        settings.classList.contains(textLink),
        `${textLink} competes with the row's own classes, and which wins depends on stylesheet order`,
      );
    }
  });

  it("closes on a click outside it", async () => {
    const user = userEvent.setup();
    mount(<AccountMenu />);
    const trigger = screen.getByRole("button", { name: "Ada" });
    await user.click(trigger);

    await user.click(document.body);

    assertEquals(trigger.getAttribute("aria-expanded"), "false");
  });
});

class Caught extends Component<{ children: ReactNode }, { error?: string }> {
  override state: { error?: string } = {};

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: String(error) };
  }

  override render(): ReactNode {
    return this.state.error
      ? <p role="alert">{this.state.error}</p>
      : this.props.children;
  }
}

function SaveButton({ message }: { message: string }) {
  const announce = useAnnounce();
  return <Button onClick={() => announce(message)}>Save</Button>;
}

describe("LiveRegion", () => {
  it("is in the page, empty, before anything is announced, and announces by changing its text", async () => {
    const user = userEvent.setup();
    mount(
      <LiveRegion>
        <SaveButton message="Changes saved." />
      </LiveRegion>,
    );
    const region = screen.getByRole("status");
    assertEquals(region.textContent, "");

    await user.click(screen.getByRole("button", { name: "Save" }));

    assert(
      screen.getByRole("status") === region,
      "a region mounted together with its text is not reliably announced; the same element must change",
    );
    assertEquals(region.textContent, "Changes saved.");
  });

  it("changes its text for the same message twice, so the second is read out too", async () => {
    const user = userEvent.setup();
    mount(
      <LiveRegion>
        <SaveButton message="Changes saved." />
      </LiveRegion>,
    );
    const region = screen.getByRole("status");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const first = region.textContent;

    await user.click(screen.getByRole("button", { name: "Save" }));

    assert(region.textContent !== first, "an unchanged text is not re-read");
    assertEquals(region.textContent?.trim(), "Changes saved.");
  });

  it("refuses to announce outside a LiveRegion rather than dropping the message", () => {
    mounted.push(
      render(
        <Caught>
          <SaveButton message="Changes saved." />
        </Caught>,
        { onCaughtError: () => {} },
      ),
    );

    assertStringIncludes(screen.getByRole("alert").textContent!, "LiveRegion");
  });
});

function RevisionForm() {
  const [notice, setNotice] = useNotice();
  return (
    <>
      <Button onClick={() => setNotice("Saved.")}>Save</Button>
      <Button onClick={() => setNotice(null)}>Dismiss</Button>
      {notice ? <Alert>{notice}</Alert> : null}
    </>
  );
}

function shownNotices(text: string): number {
  return screen.queryAllByText(text, { ignore: '[role="status"]' }).length;
}

describe("useNotice", () => {
  it("shows an outcome and announces it, and announces the same outcome again when it repeats", async () => {
    const user = userEvent.setup();
    mount(
      <LiveRegion>
        <RevisionForm />
      </LiveRegion>,
    );
    const region = screen.getByRole("status");

    await user.click(screen.getByRole("button", { name: "Save" }));
    const first = region.textContent;
    await user.click(screen.getByRole("button", { name: "Save" }));

    assertEquals(first, "Saved.");
    assert(
      region.textContent !== first,
      "a second save that says the same thing must still be read out",
    );
    assertEquals(region.textContent?.trim(), "Saved.");
    assertEquals(shownNotices("Saved."), 1);
  });

  it("clears the notice without announcing anything", async () => {
    const user = userEvent.setup();
    mount(
      <LiveRegion>
        <RevisionForm />
      </LiveRegion>,
    );
    const region = screen.getByRole("status");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    assertEquals(region.textContent, "Saved.");
    assertEquals(shownNotices("Saved."), 0);
  });
});

describe("Alert", () => {
  it("is static: it carries no live role, so it never repeats what useAnnounce reads out", () => {
    mount(<Alert variant="danger">That did not save.</Alert>);

    const alert = screen.getByText("That did not save.");
    assertFalse(alert.hasAttribute("role"));
    assertFalse(alert.hasAttribute("aria-live"));
  });
});

describe("tone text", () => {
  it("draws a link inside any alert in the alert's own ink, the pairing the contrast check measures", () => {
    mount(
      <MemoryRouter>
        <Alert>
          Saved. <Link href="/a">Open it</Link>
        </Alert>
        <Alert variant="ok">
          Sent. <Link href="/b">View it</Link>
        </Alert>
        <Alert variant="danger">
          Refused. <Link href="/c">Try again</Link>
        </Alert>
      </MemoryRouter>,
    );

    for (const name of ["Open it", "View it", "Try again"]) {
      const alert = screen.getByRole("link", { name }).parentElement;
      assert(alert, `${name} sits in an alert`);
      assert(
        alert.classList.contains("[&_a]:text-current"),
        `the alert around ${name} must hand its ink to the link`,
      );
    }
  });

  it("draws badge and alert text in the tone's ink token, the pairing the contrast check measures", () => {
    mount(
      <>
        <Badge variant="ok">Active</Badge>
        <Badge variant="danger">Suspended</Badge>
        <Alert variant="ok">Saved.</Alert>
        <Alert variant="danger">Refused.</Alert>
      </>,
    );

    for (
      const [text, token] of [
        ["Active", "text-ok-ink"],
        ["Suspended", "text-danger-ink"],
        ["Saved.", "text-ok-ink"],
        ["Refused.", "text-danger-ink"],
      ]
    ) {
      assert(
        screen.getByText(text).classList.contains(token),
        `${text} must use ${token}`,
      );
    }
  });
});

describe("reduced motion", () => {
  it("stops the transitions of buttons, switches, links and tabs when the reader prefers reduced motion", () => {
    mount(
      <MemoryRouter initialEntries={["/settings"]}>
        <Button>Save</Button>
        <Switch label="Weekly summary" />
        <Link href="/help">Help</Link>
        <Tabs
          label="Settings"
          items={[
            { href: "/settings", label: "Organization" },
            { href: "/settings/members", label: "Members" },
          ]}
        />
      </MemoryRouter>,
    );

    const moving = [...document.body.querySelectorAll("[class]")].filter((
      element,
    ) =>
      [...element.classList].some((name) =>
        /(?:^|:)transition(?:-|$)/.test(name) &&
        !name.startsWith("motion-")
      )
    );
    assert(moving.length >= 3, "the button, track and thumb transition");
    const unstoppable = moving
      .filter((element) =>
        !element.classList.contains("motion-reduce:transition-none")
      )
      .map((element) => element.outerHTML.slice(0, 80));
    assertEquals(unstoppable, []);
  });
});

describe("Switch", () => {
  it("is a checkbox with the switch role, named by its label, that toggles", async () => {
    const user = userEvent.setup();
    mount(<Switch label="Email me about new invitations" />);
    const control = screen.getByRole("switch", {
      name: "Email me about new invitations",
    });
    assertFalse((control as HTMLInputElement).checked);

    await user.click(screen.getByText("Email me about new invitations"));

    assert((control as HTMLInputElement).checked);
  });

  it("draws its off track in the control-border colour, the pairing the contrast check measures", () => {
    mount(<Switch label="Weekly summary" />);

    assert(
      screen.getByRole("switch", { name: "Weekly summary" }).classList.contains(
        "bg-border-control",
      ),
    );
  });
});

describe("Tabs", () => {
  it("marks only the tab for the current path with aria-current", () => {
    mount(
      <MemoryRouter initialEntries={["/settings/members"]}>
        <Tabs
          label="Settings"
          items={[
            { href: "/settings", label: "Organization" },
            { href: "/settings/members", label: "Members" },
          ]}
        />
      </MemoryRouter>,
    );

    const members = screen.getByRole("link", { name: "Members" });
    const organization = screen.getByRole("link", { name: "Organization" });
    assertEquals(members.getAttribute("aria-current"), "page");
    assertFalse(
      organization.hasAttribute("aria-current"),
      "a parent path must not read as current on its child's page",
    );
  });
});

describe("Breadcrumb", () => {
  it("links every level above the current page and marks the page itself as current", () => {
    mount(
      <MemoryRouter>
        <Breadcrumb
          items={[
            { label: "Projects", href: "/projects" },
            { label: "Apollo rebrand" },
          ]}
        />
      </MemoryRouter>,
    );

    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    assertEquals(
      screen.getByRole("link", { name: "Projects" }).getAttribute("href"),
      "/projects",
    );
    assertEquals(screen.queryAllByRole("link").length, 1);
    const current = trail.querySelector('[aria-current="page"]');
    assertEquals(current?.textContent, "Apollo rebrand");
  });
});

describe("Avatar", () => {
  it("shows up to two initials, and a placeholder for a blank name", () => {
    mount(
      <>
        <Avatar name="Ada Lovelace" />
        <Avatar name="grace" />
        <Avatar name="  " />
      </>,
    );

    assertEquals(screen.getAllByText("AL").length, 1);
    assertEquals(screen.getAllByText("G").length, 1);
    assertEquals(screen.getAllByText("?").length, 1);
  });
});

type Rgb = [number, number, number];

function oklchToSrgb(lightness: number, chroma: number, hue: number): Rgb {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((value) => {
    const clamped = Math.min(1, Math.max(0, value));
    return clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * clamped ** (1 / 2.4) - 0.055;
  }) as Rgb;
}

function parseColor(value: string): Rgb {
  const oklch = value.match(/^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (oklch) {
    return oklchToSrgb(
      Number(oklch[1]) / 100,
      Number(oklch[2]),
      Number(oklch[3]),
    );
  }
  const hex = value.match(/^#([\da-f]{6})$/i);
  if (hex) {
    return [0, 2, 4].map((at) =>
      parseInt(hex[1].slice(at, at + 2), 16) / 255
    ) as Rgb;
  }
  throw new Error(
    `the contrast check reads oklch(L% C H) or #rrggbb colors; extend parseColor for ${value}`,
  );
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: Rgb, other: Rgb): number {
  const [lighter, darker] = [luminance(one), luminance(other)].sort((x, y) =>
    y - x
  );
  return (lighter + 0.05) / (darker + 0.05);
}

function tint(color: Rgb, alpha: number, over: Rgb): Rgb {
  return color.map((channel, index) =>
    channel * alpha + over[index] * (1 - alpha)
  ) as Rgb;
}

const css = await Deno.readTextFile(new URL("../main.css", import.meta.url));

function block(opening: string): string {
  const start = css.indexOf(opening);
  assert(start >= 0, `main.css must contain ${opening}`);
  const body = css.indexOf("{", start) + 1;
  return css.slice(body, css.indexOf("}", body));
}

function colorTokens(text: string): Map<string, string> {
  return new Map(
    [...text.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map((
      [, name, value],
    ) => [name, value.trim()]),
  );
}

const lightTokens = colorTokens(block("@theme {"));
const darkOverride = colorTokens(block(".dark {"));
const systemDark = colorTokens(block(":root:not(.light) {"));
const themes: [string, Map<string, string>][] = [
  ["light", lightTokens],
  ["dark", new Map([...lightTokens, ...darkOverride])],
];

function palette(tokens: Map<string, string>): (name: string) => Rgb {
  return (name) => {
    const value = tokens.get(name);
    assert(value, `main.css must define --color-${name}`);
    return parseColor(value);
  };
}

function defaultAlertTint(): number {
  mount(<Alert>Tinted</Alert>);
  const alpha = screen.getByText("Tinted").className.match(
    /(?:^|\s)bg-border\/(\d+)(?=\s|$)/,
  )?.[1];
  assert(alpha, "the default alert must paint a bg-border/<alpha> tint");
  return Number(alpha) / 100;
}

describe("main.css contrast (WCAG 2.2 AA)", () => {
  it("gives the system dark theme exactly the tokens of the .dark override", () => {
    assertEquals(
      [...systemDark].sort(),
      [...darkOverride].sort(),
      "the prefers-color-scheme block and .dark must stay identical, or the pinned and followed dark themes differ",
    );
  });

  for (const [theme, tokens] of themes) {
    const color = palette(tokens);
    const backgrounds = ["surface", "surface-raised"];

    it(`keeps text at 4.5:1 or more in the ${theme} theme (1.4.3)`, () => {
      const pairs: [string, Rgb, Rgb][] = [
        ["accent-ink on accent", color("accent-ink"), color("accent")],
        ["accent-ink on danger", color("accent-ink"), color("danger")],
      ];
      const alertTint = defaultAlertTint();
      for (const background of backgrounds) {
        const under = color(background);
        for (const ink of ["ink", "ink-muted", "accent", "danger-ink"]) {
          pairs.push([`${ink} on ${background}`, color(ink), under]);
        }
        pairs.push([
          `ink on the default alert over ${background}`,
          color("ink"),
          tint(color("border"), alertTint, under),
        ]);
        for (const tone of ["ok", "danger"]) {
          for (const alpha of [0.15, 0.1]) {
            pairs.push([
              `${tone}-ink on ${tone}/${alpha * 100} over ${background}`,
              color(`${tone}-ink`),
              tint(color(tone), alpha, under),
            ]);
          }
        }
      }
      const failing = pairs
        .map(([pair, ink, under]) => [pair, contrast(ink, under)] as const)
        .filter(([, ratio]) => ratio < 4.5)
        .map(([pair, ratio]) => `${pair}: ${ratio.toFixed(2)}:1`);
      assertEquals(failing, []);
    });

    it(`keeps filled-button hover text at 4.5:1 in the ${theme} theme`, () => {
      for (const variant of ["default", "destructive"] as const) {
        mount(<Button variant={variant}>{variant}</Button>);
        const button = screen.getByRole("button", { name: variant });
        const opacity = Number(
          button.className.match(/(?:^|\s)hover:opacity-(\d+)(?=\s|$)/)?.[1] ??
            100,
        ) / 100;
        const brightness = Number(
          button.className.match(/(?:^|\s)hover:brightness-(\d+)(?=\s|$)/)
            ?.[1] ?? 100,
        ) / 100;
        const fill = variant === "default" ? "accent" : "danger";
        for (const background of backgrounds) {
          const under = color(background);
          const painted = (name: string): Rgb =>
            tint(
              color(name).map((channel) =>
                Math.min(1, channel * brightness)
              ) as Rgb,
              opacity,
              under,
            );
          const ratio = contrast(painted("accent-ink"), painted(fill));
          assert(
            ratio >= 4.5,
            `${variant} hover over ${background}: ${ratio.toFixed(2)}:1`,
          );
        }
      }
    });
    it(`keeps control boundaries and focus at 3:1 or more in the ${theme} theme (1.4.11)`, () => {
      const pairs: [string, Rgb, Rgb][] = [
        [
          "switch thumb on its off track",
          color("surface-raised"),
          color("border-control"),
        ],
        [
          "switch thumb on its on track",
          color("surface-raised"),
          color("accent"),
        ],
      ];
      for (const background of backgrounds) {
        const under = color(background);
        pairs.push([
          `border-control on ${background}`,
          color("border-control"),
          under,
        ]);
        pairs.push([`accent on ${background}`, color("accent"), under]);
      }
      const failing = pairs
        .map(([pair, one, other]) => [pair, contrast(one, other)] as const)
        .filter(([, ratio]) => ratio < 3)
        .map(([pair, ratio]) => `${pair}: ${ratio.toFixed(2)}:1`);
      assertEquals(failing, []);
    });
  }
});
