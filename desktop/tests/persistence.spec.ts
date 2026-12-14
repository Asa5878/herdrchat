import { expect, test } from "@playwright/test";

test("reads, pins, mute, group folding and preferences survive reopening", async ({ page }) => {
  await page.goto("/");
  const card = page.locator(".card").filter({ hasText: "Release notes summary" });
  await expect(card.locator("small")).not.toHaveText("Idle");
  await expect(card.locator("time")).toBeVisible();
  const unread = card.locator("[aria-label=Unread]");
  await expect(unread).toBeVisible();
  await card.click({ button: "right" });
  await page.getByRole("button", { name: "Mute", exact: true }).click();
  await expect(unread).toHaveCount(0);
  await card.click({ button: "right" });
  await page.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(unread).toBeVisible();
  await card.click();
  await expect(unread).toHaveCount(0);
  await card.click({ button: "right" });
  await page.getByRole("button", { name: "Pin", exact: true }).click();
  await card.press("Shift+F10");
  await page.getByRole("button", { name: "Mute", exact: true }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("combobox", { name: "Appearance" }).selectOption("dark");
  await page.getByLabel("Working · hours").fill("6");
  await page.getByLabel("Recently · chats").fill("3");
  await page.getByRole("combobox", { name: "Terminal theme" }).selectOption("light");
  await page.getByLabel("Close", { exact: true }).click();
  await page.locator("aside h1 button").click();
  const working = page.getByRole("button", { name: /^working \d/i });
  await working.click();
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("aside h1 button")).toHaveText("Agents");
  await expect(working).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: /^pinned 1/i })).toBeVisible();
  await expect(card.first().locator("[aria-label=Muted]")).toBeVisible();
  await expect(unread).toHaveCount(0);
  await card.first().click({ button: "right" });
  await page.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(unread).toHaveCount(0);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Working · hours")).toHaveValue("6");
  await expect(page.getByLabel("Recently · chats")).toHaveValue("3");
  await page.keyboard.press("Escape");
  await card.first().click();
  await page.locator("header [aria-label=Terminal]").click();
  await expect(page.locator(".pane.terminal")).toHaveAttribute("data-light", "true");
});

test("layout opens the real pane and closing a workspace requires confirmation", async ({
  page,
}) => {
  await page.goto("/");
  const space = page.locator("button.card").filter({ hasText: "2 agents" });
  await space.click();
  await page.getByRole("dialog").getByText("Save button wrap").click();
  await expect(page.locator(".threadHead")).toContainText("Save button wrap");
  await space.click({ button: "right" });
  await page.getByText("Rename workspace").click();
  await page.getByLabel("Workspace name").fill("Renamed demo");
  await page.getByText("Save name").click();
  await expect(space).toContainText("Renamed demo");
  await space.click({ button: "right" });
  await page.getByText("Close workspace…").click();
  await expect(page.getByRole("dialog")).toContainText("4 panes");
  await page.keyboard.press("Escape");
  await expect(space).toHaveCount(1);
  await space.click({ button: "right" });
  await page.getByText("Close workspace…").click();
  await page.getByRole("button", { name: "Close workspace", exact: true }).click();
  await expect(space).toHaveCount(0);
  await expect(page.getByText("Select a conversation")).toBeVisible();
});

test("100 local previews use one batch, never open an unverified session", async ({ page }) => {
  await page.addInitScript(() => {
    const agents = Array.from({ length: 101 }, (_, i) => ({
      workspace_id: `w${i}`,
      pane_id: `p${i}`,
      terminal_id: `t${i}`,
      agent: "claude",
      agent_status: "idle",
      title: `Session ${i}`,
      agent_session: i === 100 ? null : { kind: "id", value: `id-${i}` },
    }));
    const batches: number[] = [];
    Object.assign(window, {
      isTauri: true,
      batches,
      __TAURI_INTERNALS__: {
        invoke: async (
          cmd: string,
          args: { requests: { target: { paneId: string; session: string } }[] }
        ) => {
          if (cmd === "load_state")
            return { settings: {}, prefs: [], reads: [], activity: [], prompts: [] };
          if (cmd === "save_state") return;
          if (cmd === "snapshot")
            return {
              agents,
              panes: agents,
              workspaces: agents.map((a) => ({
                workspace_id: a.workspace_id,
                label: a.workspace_id,
                agent_status: "idle",
              })),
            };
          if (cmd === "previews") {
            batches.push(args.requests.length);
            return Object.fromEntries(
              args.requests.map(({ target }) => [
                target.paneId,
                {
                  stamp: "1",
                  contents: JSON.stringify({
                    type: "assistant",
                    uuid: target.session,
                    timestamp: "2026-12-01T00:00:00Z",
                    message: {
                      role: "assistant",
                      content: [{ type: "text", text: `Last line of ${target.session}` }],
                    },
                  }),
                },
              ])
            );
          }
          throw Error(cmd);
        },
      },
    });
  });
  await page.goto("/");
  await expect(page.locator("aside .card")).toHaveCount(101);
  await expect(page.getByText("Last line of id-99", { exact: true })).toBeAttached();
  expect(await page.evaluate("window.batches")).toEqual([100]);
  await page.getByRole("searchbox").fill("Session 100");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card")).not.toContainText("Last line of");
});

test("command return sends, prompt history survives a restart and clears separately", async ({
  page,
}) => {
  await page.goto("/");
  const settings = page.getByRole("button", { name: "Settings" });
  await settings.click();
  await page.getByLabel("Return sends").uncheck();
  await page.keyboard.press("Escape");
  const chat = page.locator("aside").getByText("Release notes summary");
  await chat.click();
  const input = page.getByPlaceholder("Message");
  await input.fill("Saved from the Demo");
  await input.press("Enter");
  await expect(input).toHaveValue("Saved from the Demo\n");
  await input.press("Control+Enter");
  await expect(input).toHaveValue("");
  await expect(page.locator(".messages")).toContainText("Saved from the Demo");
  await page.reload();
  await chat.click();
  const recent = page.getByRole("button", { name: "Recent messages" });
  await recent.click();
  await page.getByRole("option", { name: "Saved from the Demo" }).click();
  await expect(input).toHaveValue(/Saved from the Demo/);
  await settings.click();
  await page.getByText("Clear prompt history").click();
  await page.getByText("Confirm clear").click();
  await expect(page.getByText("Clear prompt history")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(recent).toBeDisabled();
  await expect(input).toHaveValue(/Saved from the Demo/);
});
