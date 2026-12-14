import { test, expect, type Page } from "@playwright/test";

/**
 * The thread cache's IPC contract, mocked at the Tauri boundary:
 * cache before host, append with a byte cursor, paging up, a chat switch that
 * keeps its place, and Demo never touching SQLite.
 */

interface Chat {
  paneId: string;
  workspaceId: string;
  terminalId: string;
  title: string;
  session: string;
  cwd: string;
}

interface MockSpec {
  chats: Chat[];
  /** `history_seed` answers by the cache's session signature. */
  seed?: Record<string, unknown>;
  /** `history_sync` answers per pane, in order; the last repeats. */
  sync?: Record<string, unknown[]>;
  /** `history_older` answers per pane, in order; the last repeats. */
  older?: Record<string, unknown[]>;
  /** Hold the first sync until `__release()`, so the seed can be observed alone. */
  gateFirstSync?: boolean;
}

const chats: Chat[] = [
  {
    paneId: "w1:p1",
    workspaceId: "w1",
    terminalId: "t1",
    title: "First chat",
    session: "s1",
    cwd: "/tmp/one",
  },
  {
    paneId: "w2:p1",
    workspaceId: "w2",
    terminalId: "t2",
    title: "Second chat",
    session: "s2",
    cwd: "/tmp/two",
  },
];

function userLine(id: string, text: string): string {
  return (
    JSON.stringify({
      type: "user",
      uuid: id,
      timestamp: "2026-01-01T00:00:00.000Z",
      message: { content: text },
    }) + "\n"
  );
}

function cached(id: string, text: string) {
  return {
    id,
    role: "user",
    segments: [{ kind: "text", text }],
    timestamp: Date.parse("2026-01-01T00:00:00Z"),
    agentLabel: null,
    isSidechain: false,
  };
}

async function mock(page: Page, spec: MockSpec): Promise<void> {
  await page.addInitScript((config: MockSpec) => {
    const log: string[] = [];
    const calls: { cmd: string; args: unknown }[] = [];
    const commits: Record<string, unknown>[] = [];
    let firstSync = true;
    const syncAt = new Map<string, number>();
    const olderAt = new Map<string, number>();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const snapshot = {
      panes: config.chats.map((chat) => ({
        pane_id: chat.paneId,
        workspace_id: chat.workspaceId,
        terminal_id: chat.terminalId,
        agent: "claude",
        title: chat.title,
        cwd: chat.cwd,
      })),
      agents: config.chats.map((chat) => ({
        pane_id: chat.paneId,
        workspace_id: chat.workspaceId,
        terminal_id: chat.terminalId,
        agent: "claude",
        title: chat.title,
        cwd: chat.cwd,
        agent_session: { kind: "id", value: chat.session },
      })),
      workspaces: config.chats.map((chat, index) => ({
        workspace_id: chat.workspaceId,
        label: chat.cwd.split("/").pop(),
        number: index + 1,
      })),
    };

    async function invoke(cmd: string, args: Record<string, unknown>) {
      log.push(cmd);
      calls.push({ cmd, args });
      const target = args.target as { paneId?: string } | undefined;
      switch (cmd) {
        case "snapshot":
          return snapshot;
        case "load_state":
          return {
            settings: { listMode: "spaces" },
            prefs: [],
            reads: [],
            prompts: [],
            activity: [],
          };
        case "save_state":
          return undefined;
        case "previews":
          return {};
        case "history_seed":
          return config.seed?.[String(args.sessionSig)] ?? null;
        case "history_sync": {
          const pane = target?.paneId ?? "";
          const queue = config.sync?.[pane] ?? [];
          const at = syncAt.get(pane) ?? 0;
          syncAt.set(pane, at + 1);
          if (config.gateFirstSync && firstSync) {
            firstSync = false;
            await gate;
          }
          return (
            queue[Math.min(at, Math.max(0, queue.length - 1))] ?? {
              kind: "unchanged",
              stamp: pane,
              startByte: null,
              cursor: null,
              path: "/tmp/empty.jsonl",
              epoch: 0,
            }
          );
        }
        case "history_older": {
          const pane = target?.paneId ?? "";
          const queue = config.older?.[pane] ?? [];
          const at = olderAt.get(pane) ?? 0;
          olderAt.set(pane, at + 1);
          return (
            queue[Math.min(at, Math.max(0, queue.length - 1))] ?? {
              contents: "",
              startByte: 0,
              reachedStart: true,
            }
          );
        }
        case "history_commit":
          commits.push(args);
          return true;
        default:
          throw new Error(cmd);
      }
    }

    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: { invoke },
      __history: { log, calls, commits },
      __release: release,
    });
  }, spec);
}

type Probe = {
  log: string[];
  commits: Record<string, unknown>[];
};

async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => (window as unknown as { __history: Probe }).__history);
}

test("the cache paints first, then the tail appends with its byte cursor", async ({ page }) => {
  await mock(page, {
    chats,
    gateFirstSync: true,
    seed: {
      "v2|s1": {
        messages: [cached("c1", "Cached message")],
        cursor: 100,
        startByte: 40,
        path: "/tmp/s1.jsonl",
        epoch: 0,
      },
    },
    sync: {
      "w1:p1": [
        {
          kind: "append",
          contents: userLine("u2", "Appended message"),
          startByte: 100,
          endByte: 160,
          stamp: "s1-stamp",
          path: "/tmp/s1.jsonl",
          epoch: 0,
        },
        {
          kind: "unchanged",
          stamp: "s1-stamp",
          startByte: 40,
          cursor: 160,
          path: "/tmp/s1.jsonl",
          epoch: 0,
        },
      ],
    },
  });
  await page.goto("/");
  await page.getByText("First chat", { exact: true }).click();

  // The gated sync has not answered; SQLite's rows are what the reader sees.
  await expect(page.getByText("Cached message")).toBeVisible();
  const before = await probe(page);
  expect(before.log.indexOf("history_seed")).toBeGreaterThanOrEqual(0);
  expect(before.log.indexOf("history_seed")).toBeLessThan(before.log.indexOf("history_sync"));

  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  await expect(page.getByText("Appended message")).toBeVisible();

  await page.getByRole("button", { name: "Reload" }).click();
  await expect
    .poll(async () => (await probe(page)).log.filter((cmd) => cmd === "history_sync").length)
    .toBeGreaterThan(1);
  await expect(page.getByText("Cached message")).toBeVisible();
  await expect(page.getByText("Appended message")).toBeVisible();
  const after = await probe(page);
  const committed = after.commits.at(-1) as {
    mode?: string;
    cursor?: number;
    startByte?: number;
    path?: string;
  };
  expect(committed).toMatchObject({
    mode: "append",
    cursor: 160,
    startByte: 40,
    path: "/tmp/s1.jsonl",
  });
});

test("a window shorter than the screen fills itself, and earlier messages are a click away", async ({
  page,
}) => {
  const tall = "Older auto " + "word ".repeat(400);
  await mock(page, {
    chats,
    sync: {
      "w1:p1": [
        {
          kind: "window",
          contents: userLine("n1", "Newest message"),
          startByte: 50,
          endByte: 80,
          truncated: true,
          stamp: "s1-window",
          path: "/tmp/s1.jsonl",
          epoch: 0,
        },
        {
          kind: "unchanged",
          stamp: "s1-window",
          startByte: 50,
          cursor: 80,
          path: "/tmp/s1.jsonl",
          epoch: 0,
        },
      ],
    },
    older: {
      "w1:p1": [
        { contents: userLine("o1", tall), startByte: 10, reachedStart: false },
        { contents: userLine("o2", "Oldest message"), startByte: 0, reachedStart: true },
      ],
    },
  });
  await page.goto("/");
  await page.getByText("First chat", { exact: true }).click();
  await expect(page.getByText("Newest message")).toBeVisible();

  // No scrollbar means no scroll event; the short window pulls its own page.
  await expect(page.getByText(/Older auto/)).toBeVisible();
  const button = page.getByRole("button", { name: "Load earlier messages" });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByText("Oldest message")).toBeVisible();

  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __history: { calls: { cmd: string; args: Record<string, unknown> }[] };
        }
      ).__history.calls
  );
  const older = calls.filter((call) => call.cmd === "history_older");
  expect(older.length).toBeGreaterThanOrEqual(2);
  expect(older[0]?.args).toMatchObject({ target: { paneId: "w1:p1" }, reader: "claude" });
  expect((older[0]?.args as { before?: number }).before).toBe(50);
});

test("switching away and back keeps the reading position and the mounted window", async ({
  page,
}) => {
  const tall = "Tall message\n".repeat(120);
  await mock(page, {
    chats,
    seed: {
      "v2|s1": {
        messages: [cached("c1", tall)],
        cursor: 100,
        startByte: 0,
        path: "/tmp/s1.jsonl",
        epoch: 0,
      },
      "v2|s2": {
        messages: [cached("c2", "Second message")],
        cursor: 10,
        startByte: 0,
        path: "/tmp/s2.jsonl",
        epoch: 0,
      },
    },
    sync: {
      "w1:p1": [
        {
          kind: "unchanged",
          stamp: "s1",
          startByte: 0,
          cursor: 100,
          path: "/tmp/s1.jsonl",
          epoch: 0,
        },
      ],
      "w2:p1": [
        {
          kind: "unchanged",
          stamp: "s2",
          startByte: 0,
          cursor: 10,
          path: "/tmp/s2.jsonl",
          epoch: 0,
        },
      ],
    },
  });
  await page.goto("/");
  await page.getByText("First chat", { exact: true }).click();
  await expect(page.getByText(/Tall message/)).toBeVisible();
  const scroller = page.locator(".scroller");
  await scroller.evaluate((element) => {
    element.scrollTop = 200;
    element.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(100);

  await page.getByText("Second chat", { exact: true }).click();
  await expect(page.getByText("Second message")).toBeVisible();
  await page.getByText("First chat", { exact: true }).click();
  await expect(page.getByText(/Tall message/)).toBeVisible();
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(200);
});

test("a Demo chat never reads or writes the SQLite cache", async ({ page }) => {
  await mock(page, { chats });
  await page.goto("/");
  await page.getByRole("button", { name: "Computers" }).click();
  await page.getByRole("button", { name: /Demo/ }).click();
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await page.getByText("Release notes summary").click();
  await expect(page.getByText("Beginning of conversation")).toBeAttached();

  const log = (await probe(page)).log;
  expect(log.filter((cmd) => cmd.startsWith("history_")).length).toBe(0);
});
