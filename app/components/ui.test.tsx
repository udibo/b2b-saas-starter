import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Form,
  Link,
  Outlet,
  createRoutesStub,
  data,
  useActionData,
  useLoaderData,
  useRouteError,
} from "react-router";
import type { HydrationState } from "react-router";
import { describe, expect, it } from "vitest";

import { LoadError } from "./load-error.tsx";
import {
  ConfirmAction,
  FocusOnNavigate,
  LiveRegion,
  Notice,
  PageHeader,
  SkipLink,
  SubmitButton,
  TextField,
  useAnnounce,
  useFocusFirstInvalid,
} from "./ui.tsx";

function PageErrorBoundary(): React.ReactNode {
  return (
    <main id="main">
      <LoadError error={useRouteError()} />
    </main>
  );
}

function Archive(): React.ReactNode {
  return (
    <ConfirmAction
      id="archive"
      label="Archive project"
      title="Archive Roadmap?"
      description="Your team can still read it."
      confirmLabel="Archive"
      fields={{ intent: "archive", projectId: "p1" }}
    />
  );
}

describe("ConfirmAction", () => {
  it("opens from its trigger, focuses Cancel first, and posts its fields only once confirmed", async () => {
    const posted: Record<string, string>[] = [];
    const Stub = createRoutesStub([
      {
        path: "/project",
        Component: Archive,
        action: async ({ request }) => {
          posted.push(
            Object.fromEntries((await request.formData()).entries()) as Record<string, string>,
          );
          return null;
        },
      },
    ]);
    render(<Stub initialEntries={["/project"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Archive project" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive Roadmap?" });
    expect(dialog).toHaveAccessibleDescription("Your team can still read it.");
    await waitFor(() => expect(screen.getByRole("link", { name: "Cancel" })).toHaveFocus());
    expect(posted).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(posted).toEqual([{ intent: "archive", projectId: "p1" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps a confirmation's accessible name and description when its query value contains whitespace", async () => {
    const Stub = createRoutesStub([
      {
        path: "/sessions",
        Component: () => (
          <ConfirmAction
            id="revoke-s 2"
            label="Revoke access"
            title="Revoke this session?"
            description="The user will need to sign in again."
            confirmLabel="Revoke"
            fields={{ sessionId: "s 2" }}
          />
        ),
      },
    ]);
    render(<Stub initialEntries={["/sessions"]} />);
    const trigger = screen.getByRole("link", { name: "Revoke access" });
    expect(
      new URL(trigger.getAttribute("href") ?? "", "http://localhost").searchParams.get("confirm"),
    ).toBe("revoke-s 2");
    await userEvent.setup().click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName("Revoke this session?");
    expect(dialog).toHaveAccessibleDescription("The user will need to sign in again.");
  });

  it("closes on Cancel, returning focus to its trigger, and posts nothing", async () => {
    const posted: unknown[] = [];
    const Stub = createRoutesStub([
      {
        path: "/project",
        Component: Archive,
        action: () => {
          posted.push(true);
          return null;
        },
      },
    ]);
    render(<Stub initialEntries={["/project?confirm=archive&tab=x"]} />);
    const user = userEvent.setup();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/project?tab=x");
    await user.click(screen.getByRole("link", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Archive project" })).toHaveFocus(),
    );
    expect(posted).toEqual([]);
  });

  function listedPeople(
    initial: string[],
    layout: { sectionHeading: boolean } = { sectionHeading: true },
  ): { Stub: ReturnType<typeof createRoutesStub>; hydrationData: HydrationState } {
    let people = [...initial];
    const Stub = createRoutesStub([
      {
        id: "people",
        path: "/people",
        loader: () => ({ people }),
        action: async ({ request }) => {
          const removed = (await request.formData()).get("name");
          people = people.filter((name) => name !== removed);
          return null;
        },
        HydrateFallback: () => null,
        Component: function People() {
          const { people: listed } = useLoaderData<{ people: string[] }>();
          return (
            <main id="main">
              <PageHeader title="Team" />
              <section aria-label="People">
                {layout.sectionHeading ? <h2>People</h2> : null}
                <ul>
                  {listed.map((name) => (
                    <li key={name}>
                      {layout.sectionHeading ? name : <h3>{name}</h3>}
                      {name === "Me" ? null : (
                        <ConfirmAction
                          id={`remove-${name}`}
                          label={`Remove ${name}`}
                          title={`Remove ${name}?`}
                          description="They lose access."
                          confirmLabel="Remove"
                          fields={{ name }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </main>
          );
        },
      },
    ]);
    return { Stub, hydrationData: { loaderData: { people: { people } } } };
  }

  it("moves focus to the same control on the next row when the confirmed action removed its row", async () => {
    const { Stub, hydrationData } = listedPeople(["Ada", "Me", "Grace", "Linus"]);
    render(<Stub initialEntries={["/people?confirm=remove-Ada"]} hydrationData={hydrationData} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Remove Ada" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getByRole("link", { name: "Remove Grace" })).toHaveFocus());
  });

  it("moves focus to the list's heading when no row with that control follows the removed one", async () => {
    const { Stub, hydrationData } = listedPeople(["Grace", "Linus", "Me"]);
    render(
      <Stub initialEntries={["/people?confirm=remove-Linus"]} hydrationData={hydrationData} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Remove Linus" })).not.toBeInTheDocument(),
    );
    const heading = screen.getByRole("heading", { name: "People" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute("tabindex", "-1");
  });

  it("never takes a heading inside the list for the list's heading, falling back to the page heading", async () => {
    const { Stub, hydrationData } = listedPeople(["Grace", "Linus", "Me"], {
      sectionHeading: false,
    });
    render(
      <Stub initialEntries={["/people?confirm=remove-Linus"]} hydrationData={hydrationData} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Remove Linus" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "Team" })).toHaveFocus());
    expect(screen.getByRole("heading", { name: "Grace" })).not.toHaveAttribute("tabindex");
  });

  it("moves focus to the page heading when the confirmed action removed a trigger in no list", async () => {
    let people = ["Ada", "Grace"];
    const Stub = createRoutesStub([
      {
        id: "people",
        path: "/people",
        loader: () => ({ people }),
        action: async ({ request }) => {
          const removed = (await request.formData()).get("name");
          people = people.filter((name) => name !== removed);
          return null;
        },
        HydrateFallback: () => null,
        Component: function People() {
          const { people: listed } = useLoaderData<{ people: string[] }>();
          return (
            <main id="main">
              <PageHeader title="People" />
              {listed.map((name) => (
                <ConfirmAction
                  key={name}
                  id={`remove-${name}`}
                  label={`Remove ${name}`}
                  title={`Remove ${name}?`}
                  description="They lose access."
                  confirmLabel="Remove"
                  fields={{ name }}
                />
              ))}
            </main>
          );
        },
      },
    ]);
    render(
      <Stub
        initialEntries={["/people?confirm=remove-Ada"]}
        hydrationData={{ loaderData: { people: { people } } }}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Remove Ada" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "People" })).toHaveFocus());
  });

  it("stays open while its submission is in flight: Cancel and Escape do nothing until it settles", async () => {
    let release: () => void = () => undefined;
    const Stub = createRoutesStub([
      {
        path: "/project",
        Component: Archive,
        action: async () => {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return null;
        },
      },
    ]);
    render(<Stub initialEntries={["/project?confirm=archive"]} />);
    const user = userEvent.setup();
    const confirm = screen.getByRole("button", { name: "Archive" });
    await user.click(confirm);
    await waitFor(() => expect(confirm).toHaveTextContent("Working…"));
    const cancel = screen.getByRole("link", { name: "Cancel" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    await user.click(cancel);
    const dialog = screen.getByRole("dialog", { name: "Archive Roadmap?" });
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("dialog", { name: "Archive Roadmap?" })).toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("closes on Escape", async () => {
    const Stub = createRoutesStub([{ path: "/project", Component: Archive }]);
    render(<Stub initialEntries={["/project?confirm=archive"]} />);
    const dialog = screen.getByRole("dialog");
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("SubmitButton", () => {
  it("sends a form once however fast it is pressed twice", async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <Form method="post">
            <SubmitButton name="intent" value="save">
              Save
            </SubmitButton>
          </Form>
        ),
        action: async () => {
          calls += 1;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return null;
        },
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Save" });
    await user.click(button);
    await waitFor(() => expect(button).toHaveTextContent("Working…"));
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    release();
    await waitFor(() => expect(button).toHaveTextContent("Save"));
    expect(calls).toBe(1);
  });
});

describe("accessibility helpers", () => {
  it("skips to the main content", () => {
    render(<SkipLink />);
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
  });

  it("announces a notice through the page's live region, the same message twice included", async () => {
    function Announcer(): React.ReactNode {
      const announce = useAnnounce();
      return (
        <button type="button" onClick={() => announce("Saved.")}>
          Announce
        </button>
      );
    }
    const { container } = render(
      <LiveRegion>
        <Notice tone="ok">Invitation sent.</Notice>
        <Announcer />
      </LiveRegion>,
    );
    const region = container.querySelector("[aria-live=polite]");
    await waitFor(() => expect(region).toHaveTextContent("Invitation sent."));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Announce" }));
    expect(region?.textContent).toBe("Saved.");
    await user.click(screen.getByRole("button", { name: "Announce" }));
    expect(region?.textContent).toBe("Saved. ");
  });

  it("reads a notice out once, through the live region, with no alert or status role of its own", async () => {
    const { container } = render(
      <LiveRegion>
        <Notice tone="danger">Only an owner can do that.</Notice>
        <Notice tone="ok">Organization saved.</Notice>
        <Notice>This project is archived.</Notice>
        <Notice announce={false}>Editing is disabled.</Notice>
      </LiveRegion>,
    );
    const region = container.querySelector("[aria-live=polite]");
    await waitFor(() => expect(region).toHaveTextContent("This project is archived."));
    expect(screen.getByText("Editing is disabled.")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(container.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(screen.getByText("Only an owner can do that.")).toBeVisible();
  });

  it("ties a field's error to it and moves focus to the first invalid field once the action answers", async () => {
    function Signup(): React.ReactNode {
      const result = useActionData<{ errors: Record<string, string> }>();
      const form = useFocusFirstInvalid(result);
      return (
        <Form method="post" ref={form}>
          <TextField label="Name" name="name" error={result?.errors.name} />
          <TextField label="Email" name="email" error={result?.errors.email} />
          <TextField label="Handle" name="handle" error={result?.errors.handle} />
          <SubmitButton>Save</SubmitButton>
        </Form>
      );
    }
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: Signup,
        action: () => ({ errors: { email: "Enter a valid email address.", handle: "Taken." } }),
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const email = screen.getByRole("textbox", { name: "Email" });
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    expect(screen.getByRole("textbox", { name: "Handle" })).toHaveAccessibleDescription("Taken.");
    expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveAttribute("aria-invalid");
  });

  it("moves focus to the new page's heading after a navigation, and not on the first page", async () => {
    function Page({ title }: { title: string }): React.ReactNode {
      return (
        <main id="main">
          <PageHeader title={title} />
          <Link to="/next">Next</Link>
        </main>
      );
    }
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <>
            <FocusOnNavigate />
            <Outlet />
          </>
        ),
        children: [
          { index: true, Component: () => <Page title="First" /> },
          { path: "next", Component: () => <Page title="Second" /> },
        ],
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    expect(screen.getByRole("heading", { name: "First" })).not.toHaveFocus();
    await userEvent.setup().click(screen.getByRole("link", { name: "Next" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Second" })).toHaveFocus());
  });

  it("moves focus to the heading of a page that failed to load, and gives it a skip target", async () => {
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <>
            <FocusOnNavigate />
            <Outlet />
          </>
        ),
        children: [
          {
            index: true,
            Component: () => (
              <main id="main">
                <PageHeader title="First" />
                <Link to="/app">Broken</Link>
              </main>
            ),
          },
          {
            path: "app",
            loader: () => {
              throw data(null, { status: 404 });
            },
            Component: () => null,
            ErrorBoundary: PageErrorBoundary,
          },
        ],
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    await userEvent.setup().click(screen.getByRole("link", { name: "Broken" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Page not found" })).toHaveFocus(),
    );
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});
