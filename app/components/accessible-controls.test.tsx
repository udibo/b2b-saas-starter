import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Form, Link, Outlet, createRoutesStub, useSubmit } from "react-router";
import { expect, it } from "vitest";

import {
  ButtonLink,
  FocusOnNavigate,
  LiveRegion,
  Notice,
  PageHeader,
  Panel,
  PendingIndicator,
  SkipLink,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "./ui.tsx";

it("keeps the named button's label when a JSON submission has no form fields", async () => {
  const sent = Promise.withResolvers<null>();
  function Actions(): React.ReactNode {
    const submit = useSubmit();
    return (
      <>
        <button
          type="button"
          onClick={() =>
            void submit({ draft: true }, { method: "post", encType: "application/json" })
          }
        >
          Save draft
        </button>
        <SubmitButton name="intent" value="publish">
          Publish
        </SubmitButton>
      </>
    );
  }
  const Stub = createRoutesStub([{ path: "/", Component: Actions, action: () => sent.promise }]);
  render(<Stub />);
  const publish = screen.getByRole("button", { name: "Publish" });
  expect(publish.classList.contains("false")).toBe(false);
  await userEvent.setup().click(screen.getByRole("button", { name: "Save draft" }));
  expect(publish).toHaveAttribute("aria-disabled", "true");
  expect(publish).toHaveTextContent("Publish");
  sent.resolve(null);
  await waitFor(() => expect(publish).toHaveAttribute("aria-disabled", "false"));
});

it("marks the pressed and unnamed buttons as working and preserves the other action label", async () => {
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
          <SubmitButton name="intent" value="publish">
            Publish
          </SubmitButton>
          <SubmitButton>Continue</SubmitButton>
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
  const publish = screen.getByRole("button", { name: "Publish" });
  const unnamed = screen.getByRole("button", { name: "Continue" });
  expect(button).toHaveClass("bg-accent", "focus-visible:outline-2");
  expect(button).not.toHaveClass("opacity-70");
  await user.click(button);
  await waitFor(() => expect(button).toHaveTextContent("Working…"));
  expect(button).toHaveClass("opacity-70");
  expect(publish).toHaveTextContent("Publish");
  expect(publish).toHaveAttribute("aria-disabled", "true");
  expect(unnamed).toHaveTextContent("Working…");
  expect(button).toHaveAttribute("aria-disabled", "true");
  await user.click(button);
  release();
  await waitFor(() => expect(button).toHaveTextContent("Save"));
  expect(calls).toBe(1);
});

it("labels its panel, keeps the heading out of the tab sequence and preserves the action's focus style", () => {
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <Panel label="Workspace">
          <PageHeader
            title="Documents"
            description="Shared with you"
            action={
              <ButtonLink to="/new" className="launch-action">
                Create
              </ButtonLink>
            }
          />
        </Panel>
      ),
    },
  ]);
  render(<Stub />);
  const panel = screen.getByRole("region", { name: "Workspace" });
  const heading = screen.getByRole("heading", { level: 1, name: "Documents" });
  expect(panel).toContainElement(heading);
  expect(heading).toHaveAttribute("tabindex", "-1");
  expect(panel).toContainElement(screen.getByText("Shared with you"));
  const link = screen.getByRole("link", { name: "Create" });
  expect(link).toHaveAttribute("href", "/new");
  expect(link).toHaveClass("launch-action", "bg-accent", "focus-visible:outline-2");
});

it("describes a field with each of its present hint and error, in reading order", () => {
  const { rerender } = render(<TextField label="Project" name="project" />);
  const field = screen.getByRole("textbox", { name: "Project" });
  expect(field).not.toHaveAttribute("aria-describedby");
  rerender(
    <TextField label="Project" name="project" hint="Use a short name." error="Already in use." />,
  );
  expect(field).toHaveAccessibleDescription("Use a short name. Already in use.");
  rerender(<TextField label="Project" name="project" hint="Use a short name." />);
  expect(field).toHaveAccessibleDescription("Use a short name.");
  expect(field.getAttribute("aria-describedby")).toBe(screen.getByText("Use a short name.").id);
});

it("shows a pending indicator only while the destination loads", async () => {
  const loaded = Promise.withResolvers<null>();
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <>
          <PendingIndicator />
          <Link to="/next">Next</Link>
          <Outlet />
        </>
      ),
      children: [
        { index: true, Component: () => <p>Start</p> },
        { path: "next", loader: () => loaded.promise, Component: () => <p>Arrived</p> },
      ],
    },
  ]);
  render(<Stub />);
  expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("link", { name: "Next" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Loading…");
  loaded.resolve(null);
  expect(await screen.findByText("Arrived")).toBeVisible();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("announces a changed text notice and leaves structured notices to their own content", async () => {
  const { container, rerender } = render(
    <LiveRegion>
      <Notice>
        <strong>Workspace</strong>
      </Notice>
    </LiveRegion>,
  );
  const region = container.querySelector("[aria-live]");
  expect(region).toBeEmptyDOMElement();
  expect(screen.getByText("Workspace").parentElement).toHaveClass(
    "rounded-md",
    "border",
    "bg-surface",
  );
  rerender(
    <LiveRegion>
      <Notice>Draft saved.</Notice>
    </LiveRegion>,
  );
  await waitFor(() => expect(region).toHaveTextContent("Draft saved."));
  rerender(
    <LiveRegion>
      <Notice>Published.</Notice>
    </LiveRegion>,
  );
  await waitFor(() => expect(region).toHaveTextContent("Published."));
  rerender(
    <LiveRegion>
      <Notice>
        <strong>Details</strong>
      </Notice>
    </LiveRegion>,
  );
  expect(region).toHaveTextContent("Published.");
});

it("skips to the main content", () => {
  render(<SkipLink />);
  const link = screen.getByRole("link", { name: "Skip to content" });
  expect(link).toHaveAttribute("href", "#main");
  expect(link).toHaveClass("sr-only", "focus:not-sr-only", "focus-visible:outline-2");
});

it("leaves focus alone on a form that has not received an action result", () => {
  function Draft(): React.ReactNode {
    const form = useFocusFirstInvalid(undefined);
    return (
      <form ref={form}>
        <TextField name="title" label="Title" error="Enter a title." />
      </form>
    );
  }
  render(<Draft />);
  expect(screen.getByRole("textbox", { name: "Title" })).not.toHaveFocus();
});

it("keeps the confirmation visible when a successful form has no invalid field or has closed", () => {
  function Saved({ editing }: { editing: boolean }): React.ReactNode {
    const ref = useFocusFirstInvalid({ saved: true });
    return (
      <>
        <p>Saved.</p>
        {editing ? (
          <form ref={ref}>
            <TextField name="title" label="Title" />
          </form>
        ) : null}
      </>
    );
  }
  const page = render(<Saved editing />);
  expect(screen.getByText("Saved.")).toBeVisible();
  page.rerender(<Saved editing={false} />);
  expect(screen.getByText("Saved.")).toBeVisible();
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
        {
          path: "next",
          Component: () => (
            <>
              <Page title="Second" />
              <Link to="/empty">Continue</Link>
            </>
          ),
        },
        { path: "empty", Component: () => <main id="main">No heading here.</main> },
      ],
    },
  ]);
  render(<Stub initialEntries={["/"]} />);
  expect(screen.getByRole("heading", { name: "First" })).not.toHaveFocus();
  await userEvent.setup().click(screen.getByRole("link", { name: "Next" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Second" })).toHaveFocus());
  await userEvent.setup().click(screen.getByRole("link", { name: "Continue" }));
  expect(await screen.findByText("No heading here.")).toBeVisible();
});
