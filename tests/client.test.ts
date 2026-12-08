import { test } from "node:test";
import assert from "node:assert/strict";
import { GraphClient } from "../src/graph/client.ts";

test("GraphClient retries 429 responses honoring Retry-After, then succeeds", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls <= 2) {
      return new Response("throttled", {
        status: 429,
        statusText: "Too Many Requests",
        headers: { "retry-after": "0" },
      });
    }
    return new Response(JSON.stringify({ value: [{ id: "nb-1", displayName: "Work" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", { retryBaseMs: 1 });
    const notebooks = await client.listNotebooks();
    assert.deepEqual(notebooks, [{ id: "nb-1", displayName: "Work" }]);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("onRetry is called with the wait time", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  const retries: number[] = [];
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) {
      return new Response("throttled", {
        status: 429,
        headers: { "retry-after": "5" }, // Retry-After wins over backoff
      });
    }
    return new Response(JSON.stringify({ value: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", {
      retryBaseMs: 1,
      onRetry: (info) => retries.push(info.waitMs),
    });
    await client.listNotebooks();
    assert.deepEqual(retries, [5000]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("listNotebooks is cached per client instance (one Graph roundtrip)", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ value: [{ id: "nb-1", displayName: "Work" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", { retryBaseMs: 1 });
    const a = await client.listNotebooks();
    const b = await client.listNotebooks();
    assert.deepEqual(a, b);
    assert.equal(calls, 1, "second call served from cache");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("GraphClient gives up after the retry budget and throws", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response("throttled", { status: 429, statusText: "Too Many Requests" })) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", { retryBaseMs: 1 });
    await assert.rejects(client.listNotebooks(), /429 Too Many Requests/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("section groups and group sections use the group endpoints; pages select timestamps", async () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    calls.push(u);
    const body = u.includes("/sectionGroups/") && u.includes("/sections")
      ? { value: [{ id: "s-g", displayName: "Grouped" }] }
      : u.includes("/sectionGroups/") && u.includes("/sectionGroups")
        ? { value: [{ id: "g-child", displayName: "Child" }] }
        : u.includes("/sectionGroups")
          ? { value: [{ id: "g-1", displayName: "Archive" }] }
          : u.includes("/sections/") && u.includes("$filter=level ge 1")
            ? { value: [] }
            : u.includes("/pages")
              ? {
                  value: [
                    {
                      id: "p-1",
                      title: "A",
                      createdDateTime: "2020-01-01T00:00:00Z",
                      lastModifiedDateTime: "2020-06-01T00:00:00Z",
                      links: {
                        oneNoteClientUrl: {
                          href: "onenote:#A&page-id={9E5FB65A-4920-4945-AFB1-AF58C8AFF650}&end",
                        },
                      },
                    },
                  ],
                }
              : { value: [] };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", { retryBaseMs: 1 });
    assert.deepEqual(await client.listSectionGroups("nb-1"), [{ id: "g-1", displayName: "Archive" }]);
    assert.deepEqual(await client.listChildSectionGroups("g-1"), [{ id: "g-child", displayName: "Child" }]);
    assert.deepEqual(await client.listSectionsInGroup("g-1"), [{ id: "s-g", displayName: "Grouped" }]);
    const pages = await client.listPages("s-1");
    assert.deepEqual(pages, [
      {
        id: "p-1",
        title: "A",
        createdDateTime: "2020-01-01T00:00:00Z",
        lastModifiedDateTime: "2020-06-01T00:00:00Z",
        oneNoteClientUrl: "onenote:#A&page-id={9E5FB65A-4920-4945-AFB1-AF58C8AFF650}&end",
      },
    ]);
    assert.ok(calls.some((u) => u.includes("/notebooks/nb-1/sectionGroups?$select=id,displayName")));
    assert.ok(calls.some((u) => u.includes("/sectionGroups/g-1/sectionGroups?$select=id,displayName")));
    assert.ok(calls.some((u) => u.includes("/sectionGroups/g-1/sections?$select=id,displayName")));
    assert.ok(
      calls.some((u) => u.includes("$select=id,title,createdDateTime,lastModifiedDateTime,links")),
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("GraphClient passes the AbortSignal to fetch", async () => {
  const realFetch = globalThis.fetch;
  const seen: (AbortSignal | null)[] = [];
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    seen.push(init?.signal ?? null);
    return new Response(JSON.stringify({ value: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const ac = new AbortController();
    const client = new GraphClient(async () => "token", { retryBaseMs: 1, signal: ac.signal });
    await client.listNotebooks();
    assert.deepEqual(seen, [ac.signal]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("listPages fills level via server-side $filter probes", async () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("$filter=level ge 1")) {
      return new Response(JSON.stringify({ value: [{ id: "p-2" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.includes("$filter=level eq 1")) {
      return new Response(JSON.stringify({ value: [{ id: "p-2" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.includes("$filter=level eq 2")) {
      return new Response(JSON.stringify({ value: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ value: [{ id: "p-1", title: "A" }, { id: "p-2", title: "B" }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    const client = new GraphClient(async () => "token", { retryBaseMs: 1 });
    const pages = await client.listPages("s-1");
    assert.deepEqual(pages, [
      { id: "p-1", title: "A" },
      { id: "p-2", title: "B", level: 1 },
    ]);
    assert.ok(calls.some((u) => u.includes("$filter=level ge 1"))); // subpage check first
    assert.ok(calls.some((u) => u.includes("$filter=level eq 1")));
    assert.ok(calls.some((u) => u.includes("$filter=level eq 2"))); // probe stops at first empty level
    assert.ok(!calls.some((u) => u.includes("$filter=level eq 3")));
  } finally {
    globalThis.fetch = realFetch;
  }
});
