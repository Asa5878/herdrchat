import { test, expect } from "@playwright/test";

for (const colorScheme of ["light", "dark"] as const) {
  test(`tablet navigation preserves conversation and draft in ${colorScheme} mode`, async ({
    page,
  }, info) => {
    page.on("pageerror", (error) => console.error(error));
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    const sidebar = page.locator("aside");
    const input = page.getByRole("textbox", { name: "Message" });
    await expect(page.locator("main")).toHaveAttribute("data-theme", colorScheme);
    await page.getByRole("searchbox").fill("notes");
    await expect(page.getByText("Folder picker read errors")).toHaveCount(0);
    await sidebar.getByText("Release notes summary").click();
    await expect(page.getByText("Beginning of conversation")).toBeAttached();
    await page.getByRole("searchbox").clear();
    await input.fill("Unsent tablet draft");
    for (const [width, side] of [
      [1024, 320],
      [768, 320],
      [767, 280],
      [640, 280],
      [639, 0],
      [390, 0],
      [1024, 320],
    ] as const) {
      await page.setViewportSize({ width, height: 768 });
      await expect(input).toHaveValue("Unsent tablet draft");
      await expect
        .poll(() => sidebar.evaluate((el) => el.getBoundingClientRect().width))
        .toBe(side);
      await expect(page.getByRole("button", { name: "Back to chats" })).toHaveCount(side ? 0 : 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.screenshot({ path: info.outputPath(`tablet-${colorScheme}.png`) });
    await page.getByRole("button", { name: "Computers" }).click();
    await page.getByRole("button", { name: "Chats", exact: true }).click();
    await page.locator("header").getByRole("button", { name: "Terminal", exact: true }).click();
    await expect(page.locator(".xterm")).toBeVisible();
    await expect(page.getByRole("button", { name: /^(esc|tab|←|↑|↓|→|home|end)$/i })).toHaveCount(0);
    await page.keyboard.type("hello");
    await expect(page.locator(".xterm-rows")).toContainText("hello");
    await page.screenshot({ path: info.outputPath(`terminal-${colorScheme}.png`) });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(input).toHaveValue("Unsent tablet draft");
    await input.press("Shift+Enter");
    await expect(input).toHaveValue("Unsent tablet draft\n");
    await page.locator("input[type=file]").setInputFiles("../assets/favicon.png");
    await expect(page.getByRole("button", { name: "Remove image" })).toBeVisible();
    await input.fill("验证消息 👋");
    await input.press("Enter");
    await expect(input).toHaveValue("");
    await expect(page.locator(".messages")).toContainText("You said “验证消息 👋”");
  });
}

test("agent tables render as tables, not one pipe-separated paragraph", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.locator("aside").getByText("Release notes summary").click();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("compare the options");
  await input.press("Enter");
  const table = page.locator(".messages table");
  await expect(table).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveText([
    "Option",
    "Setup",
    "Latency (ms)",
    "Notes",
  ]);
  await expect(table.locator("tr")).toHaveCount(4);
  await expect(table.locator("tbody tr").last()).toContainText(
    "Push only, never chat: watcher | relay | APNs."
  );
  // GFM's right-aligned column keeps its alignment.
  await expect(table.getByRole("columnheader", { name: "Latency (ms)" })).toHaveCSS(
    "text-align",
    "right"
  );
  // The app's table tokens, not a document table: footnote type, a fill behind
  // the whole table, no shaded header, and cells that wrap at 220 rather than
  // stretching the table past the window.
  await expect(table).toHaveCSS("font-size", "13px");
  await expect(table.locator("th").first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const notes = table.locator("tbody tr").first().locator("td").last();
  expect(await notes.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(221);
  await expect(page.locator(".messages h2")).toHaveCSS("font-size", "17px");
  await page.screenshot({ path: info.outputPath("table.png") });
  await page.setViewportSize({ width: 640, height: 768 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(640);
  await page.screenshot({ path: info.outputPath("table-narrow.png") });
});

test("dragging the sidebar edge resizes it, and the width survives a reload", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.setViewportSize({ width: 1024, height: 768 });
  const aside = page.locator("aside");
  const width = () => aside.evaluate((el) => el.getBoundingClientRect().width);
  await expect.poll(width).toBe(320);

  const grip = page.getByRole("separator", { name: "Resize sidebar" });
  const box = (await grip.boundingBox())!;
  const handle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(handle.x, handle.y);
  await expect(grip).toHaveCSS("opacity", "1");
  await page.screenshot({ path: info.outputPath("sidebar-handle.png") });
  await page.mouse.down();
  await page.mouse.move(440, handle.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(440);

  await page.reload();
  await expect.poll(width).toBe(440);
  await page.screenshot({ path: info.outputPath("sidebar-440.png") });

  // The chat keeps its room: the width stops at the cap, and a narrower window
  // caps it again on the way out.
  const edge = (await grip.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(1000, edge.y + edge.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(520);
  await page.setViewportSize({ width: 800, height: 768 });
  await expect.poll(width).toBe(420);
});

test("agents view uses the shared Working and Recently sections", async ({ page }) => {
  await page.goto("/");
  await page.locator("aside h1 button").click();
  await expect(page.getByRole("button", { name: /^needs you/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /^working/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /^recently/i })).toBeVisible();
  await expect(page.getByText("Save button wrap")).toBeVisible();
  await expect(page.getByText("Release notes summary")).toBeVisible();
});

test("message links and sent files open through the host", async ({ page }, info) => {
  await page.addInitScript(() => {
    const opens: { target: string; cwd: string | null }[] = [];
    const pane = {
      pane_id: "w1:p1",
      workspace_id: "w1",
      terminal_id: "t1",
      agent: "claude",
      title: "Test chat",
      cwd: "/Users/me/repo",
    };
    const message = (id: string, role: string, segments: unknown[]) => ({
      id,
      role,
      segments,
      timestamp: Date.parse("2026-01-01T00:00:00Z"),
      agentLabel: null,
      isSidechain: false,
    });
    Object.assign(window, {
      __opens: opens,
      isTauri: true,
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          if (cmd === "open_external") {
            opens.push({ target: String(args.target), cwd: (args.cwd as string) ?? null });
            return;
          }
          if (cmd === "load_state")
            return { settings: {}, prefs: [], reads: [], activity: [], prompts: [] };
          if (cmd === "save_state" || cmd === "history_commit") return cmd === "save_state" ? undefined : true;
          if (cmd === "previews") return {};
          if (cmd === "cache_size") return 1024;
          if (cmd === "snapshot")
            return {
              panes: [pane],
              agents: [{ ...pane, agent_session: { kind: "id", value: "s1" } }],
              workspaces: [{ workspace_id: "w1", label: "repo", number: 1 }],
            };
          if (cmd === "history_seed")
            return {
              messages: [
                message("m1", "assistant", [
                  {
                    kind: "text",
                    text: "Read [the guide](https://herdr.dev/docs/keys) or [notes](notes.md). Report at /tmp/report.pdf and `src/main.rs:12`.",
                  },
                ]),
                message("m2", "user", [{ kind: "image", path: "/home/me/shot.png" }]),
              ],
              cursor: null,
              startByte: 0,
              path: "/tmp/s1.jsonl",
              epoch: 0,
            };
          if (cmd === "history_sync")
            return {
              kind: "unchanged",
              stamp: "s1",
              startByte: null,
              cursor: null,
              path: "/tmp/s1.jsonl",
              epoch: 0,
            };
          throw new Error(cmd);
        },
      },
    });
  });
  await page.goto("/");
  await page.locator("aside").getByText("Test chat").click();
  await expect(page.getByRole("link", { name: "the guide" })).toBeVisible();
  await expect(page.getByRole("button", { name: "/home/me/shot.png" })).toBeVisible();
  // On a tinted bubble the path must keep the bubble's ink, not the link tint.
  expect(
    await page.evaluate(() => {
      const button = document.querySelector(".fileLink");
      const bubble = button?.closest("article");
      return (
        !!button &&
        !!bubble &&
        getComputedStyle(button).color === getComputedStyle(bubble).color
      );
    })
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("message-links.png") });
  await page.getByRole("link", { name: "the guide" }).click();
  await page.getByRole("link", { name: "notes" }).click();
  await page.getByRole("link", { name: "/tmp/report.pdf" }).click();
  await page.getByRole("link", { name: "src/main.rs:12" }).click();
  await page.getByRole("button", { name: "/home/me/shot.png" }).click();
  expect(await page.evaluate(() => (window as unknown as { __opens: unknown[] }).__opens)).toEqual([
    { target: "https://herdr.dev/docs/keys", cwd: "/Users/me/repo" },
    { target: "notes.md", cwd: "/Users/me/repo" },
    { target: "/tmp/report.pdf", cwd: "/Users/me/repo" },
    { target: "src/main.rs", cwd: "/Users/me/repo" },
    { target: "/home/me/shot.png", cwd: "/Users/me/repo" },
  ]);
});

test("recycled pane clears history and never submits an old draft", async ({ page }) => {
  await page.addInitScript(() => {
    let id = "first";
    const pane = {
      pane_id: "w1:p1",
      workspace_id: "w1",
      terminal_id: "t1",
      agent: "claude",
      title: "Test chat",
    };
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string) => {
          if (cmd === "load_state")
            return { settings: {}, prefs: [], reads: [], activity: [], prompts: [] };
          if (cmd === "save_state") return;
          if (cmd === "previews") return {};
          if (cmd === "cache_size") return 1024;
          if (cmd === "snapshot")
            return {
              panes: [pane],
              agents: [{ ...pane, agent_session: { kind: "id", value: id } }],
              workspaces: [{ workspace_id: "w1", label: "w1", number: 1 }],
            };
          if (cmd === "history_seed")
            return { messages: [], cursor: null, path: null, epoch: 0, startByte: 0 };
          if (cmd === "history_sync")
            return {
              kind: "window",
              stamp: id,
              contents: "",
              truncated: false,
              startByte: 0,
              endByte: 0,
              path: id,
              epoch: 0,
            };
          if (cmd === "history_commit") return true;
          if (cmd === "prompt") throw new Error("The session changed");
          throw new Error(cmd);
        },
      },
      changeSession: () => {
        id = "second";
      },
    });
  });
  await page.goto("/");
  const card = page.locator("aside").getByText("Test chat");
  await card.click();
  const input = page.getByPlaceholder("Message");
  await input.fill("old draft");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("session changed");
  await expect(input).toHaveValue("old draft");
  await page.evaluate("window.changeSession()");
  await expect(page.getByRole("heading", { name: "Session changed" })).toBeVisible();
  await card.click();
  await expect(input).toHaveValue("");
  await input.fill("keep this draft");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Clear cached messages").click();
  await page.getByText("Confirm clear").click();
  await expect(page.getByText("Clear cached messages")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Select a conversation")).toBeVisible();
  await card.click();
  await expect(input).toHaveValue("keep this draft");
});
