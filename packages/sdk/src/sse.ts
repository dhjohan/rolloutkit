/**
 * Minimal, isomorphic Server-Sent Events parser over raw UTF-8 byte chunks.
 *
 * Uses `TextDecoder` instead of global `EventSource` so the SDK works
 * identically in Node, browsers, and edge runtimes while supporting custom
 * headers (e.g. `Authorization: Bearer ...`).
 */

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
  retry?: number;
}

export interface SseParser {
  feed(chunk: Uint8Array): SseEvent[];
  getLastEventId(): string | undefined;
  getRetryMs(): number | undefined;
}

const DEFAULT_MAX_BUFFER_BYTES = 1_048_576; // 1 MiB
const DIGITS_ONLY = /^\d+$/;

export function createSseParser(maxBufferBytes = DEFAULT_MAX_BUFFER_BYTES): SseParser {
  const decoder = new TextDecoder("utf-8");
  let lineBuffer = "";
  let pendingCR = false;
  let eventName: string | undefined;
  let dataLines: string[] = [];
  let hasData = false;
  let lastEventId: string | undefined;
  let retryMs: number | undefined;
  let bufferedBytes = 0;

  function dispatch(): SseEvent | undefined {
    const emit = hasData;
    const event = eventName ?? "message";
    const data = dataLines.join("\n");

    eventName = undefined;
    dataLines = [];
    hasData = false;
    bufferedBytes = 0;

    if (!emit) return undefined;

    const out: SseEvent = { event, data };
    if (lastEventId !== undefined) out.id = lastEventId;
    if (retryMs !== undefined) out.retry = retryMs;
    return out;
  }

  function processLine(line: string): SseEvent | undefined {
    if (line.length === 0) {
      return dispatch();
    }
    if (line.startsWith(":")) {
      // Comment / heartbeat line. Reset counter only if not mid-event.
      if (!hasData && eventName === undefined) {
        bufferedBytes = 0;
      }
      return undefined;
    }

    const colonIndex = line.indexOf(":");
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }

    switch (field) {
      case "event":
        eventName = value;
        break;
      case "data":
        dataLines.push(value);
        hasData = true;
        break;
      case "id":
        // Per WHATWG SSE spec, ignore ids containing U+0000.
        if (!value.includes("\0")) {
          lastEventId = value;
        }
        break;
      case "retry":
        if (DIGITS_ONLY.test(value)) {
          const parsed = Number.parseInt(value, 10);
          if (Number.isSafeInteger(parsed)) {
            retryMs = parsed;
          }
        }
        break;
      default:
        // Unknown fields are ignored per the SSE spec.
        break;
    }
    return undefined;
  }

  return {
    feed(chunk: Uint8Array): SseEvent[] {
      if (chunk.byteLength === 0) return [];

      bufferedBytes += chunk.byteLength;
      const text = decoder.decode(chunk, { stream: true });
      const events: SseEvent[] = [];

      let i = 0;
      if (pendingCR) {
        pendingCR = false;
        if (text.startsWith("\n")) {
          i = 1;
        }
      }

      while (i < text.length) {
        const ch = text[i];
        if (ch === "\r" || ch === "\n") {
          const line = lineBuffer;
          lineBuffer = "";
          const emitted = processLine(line);
          if (emitted) events.push(emitted);

          if (ch === "\r") {
            if (i + 1 < text.length && text[i + 1] === "\n") {
              i += 2;
            } else if (i + 1 === text.length) {
              pendingCR = true;
              i += 1;
            } else {
              i += 1;
            }
          } else {
            i += 1;
          }
        } else {
          lineBuffer += ch ?? "";
          i += 1;
        }
      }

      if (bufferedBytes > maxBufferBytes) {
        throw new Error(`SSE buffer exceeded maxBufferBytes (${maxBufferBytes})`);
      }

      return events;
    },

    getLastEventId(): string | undefined {
      return lastEventId;
    },

    getRetryMs(): number | undefined {
      return retryMs;
    },
  };
}
