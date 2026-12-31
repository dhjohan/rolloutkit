import { describe, expect, it, vi } from "vitest";
import { createRolloutClient } from "../src/index.js";

const SDK_KEY = "secret-sdk-key-do-not-leak";

function validSnapshot() {
  return {
    version: 1,
    revision: "rev-1",
    generatedAt: "2026-12-31T00:00:00.000Z",
    flags: [
      {
        key: "flag-bool",
        type: "boolean",
        salt: "s1",
        enabled: true,
        defaultValue: true,
        offValue: false,
        rules: [],
      },
      {
        key: "flag-str",
        type: "string",
        salt: "s2",
        enabled: true,
        defaultValue: "green",
        offValue: "off",
        rules: [],
      },
      {
        key: "flag-num",
        type: "number",
        salt: "s3",
        enabled: true,
        defaultValue: 42,
        offValue: 0,
        rules: [],
      },
    ],
  };
}

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

function sseResponse(chunks: string[], onCancel?: () => void): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];
      if (chunk === undefined) {
        controller.close();
        return;
      }
      index += 1;
      controller.enqueue(encoder.encode(chunk));
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("createRolloutClient validation", () => {
  it("rejects invalid URLs, timeoutMs, and initialSnapshot", () => {
    expect(() => createRolloutClient({ endpoint: "ftp://example.com" })).toThrow(/protocol/);
    expect(() => createRolloutClient({ endpoint: "javascript:alert(1)" })).toThrow(/protocol/);
    expect(() => createRolloutClient({ endpoint: "not a url" })).toThrow(/valid URL/);
    expect(() => createRolloutClient({ endpoint: "https://e.com", timeoutMs: 0 })).toThrow(
      /timeoutMs/,
    );
    expect(() =>
      createRolloutClient({
        endpoint: "https://e.com",
        initialSnapshot: { version: 1, revision: "", generatedAt: "g", flags: [] },
      }),
    ).toThrow(/Invalid initialSnapshot/);
  });
});

describe("createRolloutClient HTTP snapshot", () => {
  it("sends Authorization and If-None-Match, and keeps snapshot on 304", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(validSnapshot(), { headers: { etag: "v1" } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createRolloutClient({
      endpoint: "https://flags.example.com/snapshot",
      sdkKey: SDK_KEY,
      fetch: fetchMock,
    });

    const first = await client.refresh();
    expect(first?.revision).toBe("rev-1");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: `Bearer ${SDK_KEY}`,
    });

    const second = await client.refresh();
    expect(second?.revision).toBe("rev-1");
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      Authorization: `Bearer ${SDK_KEY}`,
      "If-None-Match": "v1",
    });
    client.close();
  });

  it("never includes sdkKey in error messages on HTTP failures", async () => {
    for (const status of [401, 500]) {
      const fetchMock = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response(null, { status }));
      const client = createRolloutClient({
        endpoint: "https://flags.example.com/snapshot",
        sdkKey: SDK_KEY,
        fetch: fetchMock,
      });
      await expect(client.refresh()).rejects.toThrow(new RegExp(`HTTP ${status}`));
      try {
        await client.refresh();
      } catch (err) {
        expect(err instanceof Error && err.message.includes(SDK_KEY)).toBe(false);
      }
      client.close();
    }
  });

  it("does not clobber last-known-good snapshot or ETag on invalid payloads", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(validSnapshot(), { headers: { etag: "v1" } }))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }))
      .mockResolvedValueOnce(jsonResponse({ version: 99 }, { status: 200 }));
    const client = createRolloutClient({
      endpoint: "https://flags.example.com/snapshot",
      fetch: fetchMock,
    });

    await client.refresh();
    await expect(client.refresh()).rejects.toThrow(/parse flag snapshot JSON/);
    await expect(client.refresh()).rejects.toThrow(/Invalid flag snapshot/);
    expect(client.getSnapshot()?.revision).toBe("rev-1");
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toMatchObject({ "If-None-Match": "v1" });
    client.close();
  });

  it("returns fallback and reason for unknown keys and type mismatches", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(jsonResponse(validSnapshot()));
    const client = createRolloutClient({
      endpoint: "https://flags.example.com/snapshot",
      fetch: fetchMock,
    });
    await client.refresh();

    expect(client.getBoolean("missing", false)).toBe(false);
    expect(client.evaluate("missing", false).reason).toBe("FLAG_NOT_FOUND");
    expect(client.getBoolean("flag-str", false)).toBe(false);
    expect(client.evaluate("flag-str", false).reason).toBe("TYPE_MISMATCH");
    expect(client.getBoolean("flag-bool", false)).toBe(true);
    expect(client.getString("flag-str", "fallback")).toBe("green");
    expect(client.getNumber("flag-num", 0)).toBe(42);
    expect(client.evaluate("flag-bool", false)).toMatchObject({
      flagKey: "flag-bool",
      value: true,
      reason: "DEFAULT",
    });
    client.close();
  });

  it("notifies subscribers and honors unsubscribe", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse(validSnapshot())));
    const client = createRolloutClient({
      endpoint: "https://flags.example.com/snapshot",
      fetch: fetchMock,
    });
    const listener = vi.fn();
    const unsubscribe = client.subscribe(listener);
    await client.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await client.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
    client.close();
  });
});

describe("createRolloutClient SSE stream", () => {
  it("applies snapshot events, ignores pings, sends Last-Event-ID on reconnect, and closes cleanly", async () => {
    const nextSnapshot = {
      ...validSnapshot(),
      revision: "rev-2",
      flags: [
        {
          key: "flag-bool",
          type: "boolean",
          salt: "s1",
          enabled: true,
          defaultValue: false,
          offValue: false,
          rules: [],
        },
      ],
    };
    const streamOne = `event: ping\ndata: ignore\n\nevent: snapshot\nid: sse-1\ndata: ${JSON.stringify(nextSnapshot)}\n\n`;
    const seenHeaders: Array<HeadersInit | undefined> = [];

    let sseCalls = 0;
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation((url, init) => {
      if (String(url) !== "https://flags.example.com/stream") {
        return Promise.resolve(jsonResponse(validSnapshot()));
      }
      seenHeaders.push(init?.headers);
      sseCalls += 1;
      if (sseCalls === 1) {
        return Promise.resolve(sseResponse([streamOne]));
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    });

    const onError = vi.fn();
    const client = createRolloutClient({
      endpoint: "https://flags.example.com/snapshot",
      streamUrl: "https://flags.example.com/stream",
      sdkKey: SDK_KEY,
      fetch: fetchMock,
      reconnect: { initialDelayMs: 5, maxDelayMs: 10 },
      onError,
    });

    await client.start();
    await vi.waitFor(() => expect(client.getSnapshot()?.revision).toBe("rev-2"));
    expect(client.getBoolean("flag-bool", true)).toBe(false);
    expect(seenHeaders[0]).toMatchObject({ Authorization: `Bearer ${SDK_KEY}` });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(seenHeaders[1]).toMatchObject({
      Authorization: `Bearer ${SDK_KEY}`,
      "Last-Event-ID": "sse-1",
    });

    client.close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();
  });
});
