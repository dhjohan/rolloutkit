import { describe, expect, it } from "vitest";
import { createSseParser } from "../src/index.js";

const enc = (text: string) => new TextEncoder().encode(text);

function feedAll(parser: ReturnType<typeof createSseParser>, text: string) {
  return parser.feed(enc(text));
}

describe("createSseParser", () => {
  it("parses LF, CRLF, and CR line endings", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      const parser = createSseParser();
      const events = feedAll(parser, `event: snapshot${eol}data: {"ok":true}${eol}${eol}`);
      expect(events).toEqual([{ event: "snapshot", data: '{"ok":true}' }]);
    }
  });

  it("handles chunks split mid-line and mid-CRLF", () => {
    const parser = createSseParser();
    const full = enc("event: snapshot\r\ndata: hello\r\n\r\n");
    const splitAt = 24; // inside "\r\n"
    expect(parser.feed(full.slice(0, splitAt))).toEqual([]);
    expect(parser.feed(full.slice(splitAt))).toEqual([{ event: "snapshot", data: "hello" }]);
  });

  it("handles multi-byte UTF-8 characters split across chunks", () => {
    const parser = createSseParser();
    const full = enc("data: hi 😀\n\n");
    const splitAt = full.indexOf(0xf0) + 1; // inside the 4-byte emoji
    expect(parser.feed(full.slice(0, splitAt))).toEqual([]);
    expect(parser.feed(full.slice(splitAt))).toEqual([{ event: "message", data: "hi 😀" }]);
  });

  it("joins multi-line data with newlines and emits empty data events", () => {
    const parser = createSseParser();
    const events = feedAll(parser, "data: one\ndata: two\n\ndata:\n\n");
    expect(events).toEqual([
      { event: "message", data: "one\ntwo" },
      { event: "message", data: "" },
    ]);
  });

  it("ignores comment-only heartbeat blocks", () => {
    const parser = createSseParser(64);
    expect(feedAll(parser, ":heartbeat\n:ping\n")).toEqual([]);
    for (let i = 0; i < 20; i++) {
      expect(feedAll(parser, ":heartbeat\n")).toEqual([]);
    }
  });

  it("persists id across events and ignores ids containing NUL", () => {
    const parser = createSseParser();
    const events = feedAll(parser, "id: 7\ndata: a\n\ndata: b\n\nid: bad\0id\ndata: c\n\n");
    expect(events.map((e) => e.id)).toEqual(["7", "7", "7"]);
    expect(parser.getLastEventId()).toBe("7");
  });

  it("parses numeric retry and ignores non-numeric retry", () => {
    const parser = createSseParser();
    feedAll(parser, "retry: 250\ndata: a\n\nretry: abc\ndata: b\n\n");
    expect(parser.getRetryMs()).toBe(250);
  });

  it("enforces maxBufferBytes for oversized unterminated events", () => {
    const parser = createSseParser(32);
    expect(() => feedAll(parser, `data: ${"a".repeat(100)}`)).toThrow(/maxBufferBytes/);
  });
});
