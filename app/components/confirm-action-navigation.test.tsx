import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Link,
  RouterProvider,
  createMemoryRouter,
  createRoutesStub,
  useLoaderData,
} from "react-router";
import type { HydrationState } from "react-router";
import { expect, it, vi } from "vitest";

import { ConfirmAction, PageHeader } from "./ui.tsx";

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

function listedPeople(
  initial: string[],
  layout: {
    sectionHeading: boolean;
    labelledList?: boolean;
    section?: boolean;
    pageHeading?: boolean;
  } = {
    sectionHeading: true,
  },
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
        const Group = layout.section === false ? "div" : "section";
        return (
          <main id="main">
            {layout.pageHeading !== false ? <PageHeader title="Team" /> : null}
            {listed.length === 0 ? <p>No members left.</p> : null}
            <Group aria-label="People">
              {layout.sectionHeading ? <h2>People</h2> : null}
              {layout.labelledList ? (
                <h3>
                  <a href="#members" id="people-list-name" tabIndex={0}>
                    Member list
                  </a>
                </h3>
              ) : null}
              <ul
                id="members"
                aria-labelledby={layout.labelledList ? "people-list-name" : undefined}
              >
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
            </Group>
          </main>
        );
      },
    },
  ]);
  return { Stub, hydrationData: { loaderData: { people: { people } } } };
}

it("gives an idle Cancel link its ordinary destination and appearance", () => {
  const Stub = createRoutesStub([{ path: "/project", Component: Archive }]);
  render(<Stub initialEntries={["/project?confirm=archive"]} />);
  const link = screen.getByRole("link", { name: "Cancel" });
  expect(link).toHaveAttribute("href", "/project");
  expect(link).not.toHaveAttribute("aria-disabled");
  expect(link).not.toHaveClass("opacity-70");
});

it("returns focus to the link naming the list without changing its existing tab stop", async () => {
  const { Stub, hydrationData } = listedPeople(["Ada"], {
    sectionHeading: true,
    labelledList: true,
  });
  render(<Stub initialEntries={["/people?confirm=remove-Ada"]} hydrationData={hydrationData} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Remove" }));
  const label = screen.getByRole("link", { name: "Member list" });
  await waitFor(() => expect(label).toHaveFocus());
  expect(label).toHaveAttribute("tabindex", "0");
});

it("uses the page heading after removing the last row of a list outside a section", async () => {
  const { Stub, hydrationData } = listedPeople(["Ada"], {
    sectionHeading: false,
    section: false,
  });
  render(<Stub initialEntries={["/people?confirm=remove-Ada"]} hydrationData={hydrationData} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Team" })).toHaveFocus());
});

it("confirms a form whose action needs no fields", async () => {
  const posted = vi.fn<(entries: [string, FormDataEntryValue][]) => void>();
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <ConfirmAction
          id="reset"
          label="Reset"
          title="Reset the view?"
          description="Restore the default view."
          confirmLabel="Restore"
          fields={{}}
        />
      ),
      action: async ({ request }) => {
        posted([...(await request.formData())]);
        return null;
      },
    },
  ]);
  render(<Stub initialEntries={["/?confirm=reset"]} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(posted).toHaveBeenCalledWith([]));
});

it("completes removal when the page no longer has a focus target", async () => {
  const { Stub, hydrationData } = listedPeople(["Ada"], {
    sectionHeading: false,
    section: false,
    pageHeading: false,
  });
  render(<Stub initialEntries={["/people?confirm=remove-Ada"]} hydrationData={hydrationData} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("No members left.")).toBeVisible();
});

it("marks Cancel as busy and prevents native cancellation while the form submits", async () => {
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
  expect(cancel).toHaveClass("opacity-70");
  await user.click(cancel);
  const dialog = screen.getByRole("dialog", { name: "Archive Roadmap?" });
  act(() => {
    expect(dialog.dispatchEvent(new Event("cancel", { cancelable: true }))).toBe(false);
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole("dialog", { name: "Archive Roadmap?" })).toBeInTheDocument();
  release();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("opens the native modal and closes it when its route unmounts", async () => {
  const events: string[] = [];
  const create = document.createElement.bind(document);
  // jsdom has the dialog element but does not implement its modal methods.
  using factory = vi.spyOn(document, "createElement").mockImplementation((tag, options) => {
    const element = create(tag, options);
    if (element instanceof HTMLDialogElement) {
      element.close = () => {
        events.push("close");
        element.open = false;
      };
      element.showModal = () => {
        if (element.open) throw Error("Close the nonmodal dialog first.");
        events.push("showModal");
        element.open = true;
      };
    }
    return element;
  });
  const Stub = createRoutesStub([{ path: "/project", Component: Archive }]);
  const page = render(<Stub initialEntries={["/project?confirm=archive"]} />);
  expect(screen.getByRole("dialog")).toHaveAttribute("open");
  expect(events).toEqual(["close", "showModal"]);
  page.unmount();
  expect(events).toEqual(["close", "showModal", "close"]);
  expect(factory).toHaveBeenCalled();
});

it("closes on Escape without adding a history entry or resetting scroll", async () => {
  const router = createMemoryRouter([{ path: "/project", Component: Archive }], {
    initialEntries: ["/project?confirm=archive"],
  });
  render(<RouterProvider router={router} />);
  const dialog = screen.getByRole("dialog");
  act(() => {
    expect(dialog.dispatchEvent(new Event("cancel", { cancelable: true }))).toBe(false);
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(router.state.historyAction).toBe("REPLACE");
  expect(router.state.location.search).toBe("");
  expect(router.state.preventScrollReset).toBe(true);
});

it("keeps Cancel available during an ordinary link navigation", async () => {
  const loading = Promise.withResolvers<null>();
  const Stub = createRoutesStub([
    {
      path: "/project",
      Component: () => (
        <>
          <Archive />
          <Link to="/next">Next project</Link>
        </>
      ),
    },
    { path: "/next", loader: () => loading.promise, Component: () => <h1>Next project</h1> },
  ]);
  render(<Stub initialEntries={["/project?confirm=archive"]} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("link", { name: "Next project" }));
  expect(screen.getByRole("link", { name: "Cancel" })).not.toHaveAttribute("aria-disabled");
  loading.resolve(null);
  expect(await screen.findByRole("heading", { name: "Next project" })).toBeVisible();
});
