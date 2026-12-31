import {
  type EvaluationContext,
  type EvaluationResult,
  evaluateFlag,
  type FlagDefinition,
  type FlagSnapshot,
  type FlagValue,
  validateSnapshot,
} from "@rolloutkit/evaluator";
import { createSseParser } from "./sse.js";

export interface ReconnectOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  multiplier?: number;
  maxBufferBytes?: number;
}

export interface RolloutClientOptions {
  endpoint: string;
  streamUrl?: string;
  sdkKey?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  pollIntervalMs?: number;
  reconnect?: ReconnectOptions;
  initialSnapshot?: FlagSnapshot;
  onUpdate?: (snapshot: FlagSnapshot) => void;
  onError?: (error: Error) => void;
}

export interface RolloutClient {
  start(): Promise<void>;
  refresh(): Promise<FlagSnapshot | undefined>;
  getFlag(key: string, context?: EvaluationContext): EvaluationResult | undefined;
  getBoolean(key: string, fallback: boolean, context?: EvaluationContext): boolean;
  getString(key: string, fallback: string, context?: EvaluationContext): string;
  getNumber(key: string, fallback: number, context?: EvaluationContext): number;
  evaluate<T extends FlagValue>(
    key: string,
    fallback: T,
    context?: EvaluationContext,
  ): EvaluationResult<T>;
  getSnapshot(): FlagSnapshot | undefined;
  subscribe(listener: (snapshot: FlagSnapshot) => void): () => void;
  close(): void;
}

function parseHttpUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${label}: protocol must be http: or https:`);
  }
  return parsed.toString();
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label}: must be a finite positive number`);
  }
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function createLinkedAbortController(
  parent: AbortSignal,
  timeoutMs?: number,
): { signal: AbortSignal; clearTimeoutOnly: () => void; cleanup: () => void } {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parent.reason);

  if (parent.aborted) {
    controller.abort(parent.reason);
    return {
      signal: controller.signal,
      clearTimeoutOnly: () => undefined,
      cleanup: () => undefined,
    };
  }

  parent.addEventListener("abort", onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearTimeoutOnly = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  if (timeoutMs !== undefined) {
    timer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    clearTimeoutOnly,
    cleanup: () => {
      parent.removeEventListener("abort", onParentAbort);
      clearTimeoutOnly();
    },
  };
}

function isBoolean(v: FlagValue): v is boolean {
  return typeof v === "boolean";
}
function isString(v: FlagValue): v is string {
  return typeof v === "string";
}
function isNumber(v: FlagValue): v is number {
  return typeof v === "number";
}

function guardFor<T extends FlagValue>(fallback: T): (v: FlagValue) => v is T {
  const expectedType = typeof fallback;
  return (v: FlagValue): v is T => typeof v === expectedType;
}

export function createRolloutClient(options: RolloutClientOptions): RolloutClient {
  const endpoint = parseHttpUrl(options.endpoint, "endpoint");
  const streamUrl =
    options.streamUrl !== undefined ? parseHttpUrl(options.streamUrl, "streamUrl") : undefined;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("No fetch implementation available; provide options.fetch");
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  assertPositiveFinite(timeoutMs, "timeoutMs");

  const pollIntervalMs = options.pollIntervalMs;
  if (pollIntervalMs !== undefined && (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 0)) {
    throw new Error("Invalid pollIntervalMs: must be a non-negative finite number");
  }

  const initialDelayMs = options.reconnect?.initialDelayMs ?? 1_000;
  const maxDelayMs = options.reconnect?.maxDelayMs ?? 30_000;
  const multiplier = options.reconnect?.multiplier ?? 2;
  const maxBufferBytes = options.reconnect?.maxBufferBytes ?? 1_048_576;
  assertPositiveFinite(initialDelayMs, "reconnect.initialDelayMs");
  assertPositiveFinite(maxDelayMs, "reconnect.maxDelayMs");
  assertPositiveFinite(multiplier, "reconnect.multiplier");
  assertPositiveFinite(maxBufferBytes, "reconnect.maxBufferBytes");

  const snapshotMap = new Map<string, FlagDefinition>();
  let currentSnapshot: FlagSnapshot | undefined;
  let etag: string | undefined;
  let lastEventId: string | undefined;
  let started = false;
  let closed = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const lifecycleController = new AbortController();
  const listeners = new Set<(snapshot: FlagSnapshot) => void>();

  function applySnapshot(snapshot: FlagSnapshot, notify: boolean): void {
    snapshotMap.clear();
    for (const flag of snapshot.flags) {
      snapshotMap.set(flag.key, flag);
    }
    currentSnapshot = snapshot;
    if (!notify) return;

    options.onUpdate?.(snapshot);
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  if (options.initialSnapshot !== undefined) {
    const validated = validateSnapshot(options.initialSnapshot);
    if (!validated.ok) {
      throw new Error(`Invalid initialSnapshot: ${validated.error}`);
    }
    applySnapshot(validated.value, false);
  }

  function buildAuthHeaders(extra: Record<string, string>): Record<string, string> {
    if (options.sdkKey !== undefined && options.sdkKey.length > 0) {
      return { ...extra, Authorization: `Bearer ${options.sdkKey}` };
    }
    return extra;
  }

  function reportError(err: unknown): void {
    if (closed) return;
    options.onError?.(toError(err));
  }

  function clearTimers(): void {
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
  }

  function schedulePoll(): void {
    if (closed || !pollIntervalMs || pollIntervalMs <= 0) return;
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      if (closed) return;
      refresh()
        .catch(reportError)
        .finally(() => {
          schedulePoll();
        });
    }, pollIntervalMs);
  }

  function waitForReconnect(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      const onAbort = () => {
        if (reconnectTimer !== undefined) {
          clearTimeout(reconnectTimer);
          reconnectTimer = undefined;
        }
        resolve();
      };
      lifecycleController.signal.addEventListener("abort", onAbort, { once: true });
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        lifecycleController.signal.removeEventListener("abort", onAbort);
        resolve();
      }, delayMs);
    });
  }

  async function runStreamLoop(targetUrl: string): Promise<void> {
    let attempt = 0;

    while (!closed) {
      let receivedValidSnapshot = false;
      let serverRetryMs: number | undefined;
      const linked = createLinkedAbortController(lifecycleController.signal, timeoutMs);

      try {
        const headers = buildAuthHeaders({
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
          ...(lastEventId !== undefined ? { "Last-Event-ID": lastEventId } : {}),
        });

        const response = await fetchImpl(targetUrl, {
          method: "GET",
          headers,
          signal: linked.signal,
        });
        // Headers arrived; clear the handshake timeout so idle streams stay open.
        linked.clearTimeoutOnly();

        if (!response.ok) {
          throw new Error(`SSE connection failed: HTTP ${response.status}`);
        }
        if (!response.body) {
          throw new Error("SSE connection failed: response body is missing");
        }

        const parser = createSseParser(maxBufferBytes);
        const reader = response.body.getReader();

        try {
          while (!closed) {
            const { done, value } = await reader.read();
            if (done || closed) break;

            const events = parser.feed(value);
            const nextId = parser.getLastEventId();
            if (nextId !== undefined) lastEventId = nextId;
            const nextRetry = parser.getRetryMs();
            if (nextRetry !== undefined) serverRetryMs = nextRetry;

            for (const event of events) {
              if (event.event !== "snapshot" && event.event !== "message") continue;
              let raw: unknown;
              try {
                raw = JSON.parse(event.data);
              } catch {
                reportError(new Error("Invalid SSE snapshot payload: malformed JSON"));
                continue;
              }
              const validated = validateSnapshot(raw);
              if (!validated.ok) {
                reportError(new Error(`Invalid SSE snapshot payload: ${validated.error}`));
                continue;
              }
              if (closed) break;
              receivedValidSnapshot = true;
              applySnapshot(validated.value, true);
            }
          }
        } finally {
          await reader.cancel().catch((err: unknown) => {
            if (!closed) reportError(err);
          });
        }
      } catch (err) {
        if (!closed) {
          reportError(err);
        }
      } finally {
        linked.cleanup();
      }

      if (closed) break;

      if (receivedValidSnapshot) {
        attempt = 0;
      }
      const computedDelay = Math.min(maxDelayMs, initialDelayMs * multiplier ** attempt);
      const delay =
        serverRetryMs !== undefined
          ? Math.min(maxDelayMs, Math.max(100, serverRetryMs))
          : computedDelay;
      attempt += 1;

      await waitForReconnect(delay);
    }
  }

  async function refresh(): Promise<FlagSnapshot | undefined> {
    if (closed) return currentSnapshot;

    const linked = createLinkedAbortController(lifecycleController.signal, timeoutMs);
    try {
      const headers = buildAuthHeaders({
        Accept: "application/json",
        ...(etag !== undefined ? { "If-None-Match": etag } : {}),
      });

      const response = await fetchImpl(endpoint, {
        method: "GET",
        headers,
        signal: linked.signal,
      });

      if (response.status === 304) {
        return currentSnapshot;
      }
      if (!response.ok) {
        throw new Error(`Failed to fetch flag snapshot: HTTP ${response.status}`);
      }

      let raw: unknown;
      try {
        raw = await response.json();
      } catch {
        throw new Error("Failed to parse flag snapshot JSON");
      }

      const validated = validateSnapshot(raw);
      if (!validated.ok) {
        throw new Error(`Invalid flag snapshot: ${validated.error}`);
      }
      if (closed) return currentSnapshot;

      const nextEtag = response.headers.get("etag");
      if (nextEtag !== null && nextEtag.length > 0) {
        etag = nextEtag;
      }
      applySnapshot(validated.value, true);
      return currentSnapshot;
    } finally {
      linked.cleanup();
    }
  }

  function evaluateTyped<T extends FlagValue>(
    key: string,
    fallback: T,
    guard: (v: FlagValue) => v is T,
    context?: EvaluationContext,
  ): EvaluationResult<T> {
    const flag = snapshotMap.get(key);
    if (!flag) {
      return { flagKey: key, value: fallback, reason: "FLAG_NOT_FOUND" };
    }
    const result = evaluateFlag(flag, context);
    if (!guard(result.value)) {
      return { flagKey: key, value: fallback, reason: "TYPE_MISMATCH" };
    }
    return {
      flagKey: result.flagKey,
      value: result.value,
      reason: result.reason,
      ...(result.ruleId !== undefined ? { ruleId: result.ruleId } : {}),
    };
  }

  return {
    async start(): Promise<void> {
      if (closed || started) return;
      started = true;

      try {
        await refresh();
      } catch (err) {
        reportError(err);
      }

      if (closed) return;

      if (streamUrl !== undefined) {
        void runStreamLoop(streamUrl);
      } else {
        schedulePoll();
      }
    },

    refresh,

    getFlag(key: string, context?: EvaluationContext): EvaluationResult | undefined {
      const flag = snapshotMap.get(key);
      if (!flag) return undefined;
      return evaluateFlag(flag, context);
    },

    getBoolean(key: string, fallback: boolean, context?: EvaluationContext): boolean {
      return evaluateTyped(key, fallback, isBoolean, context).value;
    },

    getString(key: string, fallback: string, context?: EvaluationContext): string {
      return evaluateTyped(key, fallback, isString, context).value;
    },

    getNumber(key: string, fallback: number, context?: EvaluationContext): number {
      return evaluateTyped(key, fallback, isNumber, context).value;
    },

    evaluate<T extends FlagValue>(
      key: string,
      fallback: T,
      context?: EvaluationContext,
    ): EvaluationResult<T> {
      return evaluateTyped(key, fallback, guardFor(fallback), context);
    },

    getSnapshot(): FlagSnapshot | undefined {
      return currentSnapshot;
    },

    subscribe(listener: (snapshot: FlagSnapshot) => void): () => void {
      if (closed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    close(): void {
      if (closed) return;
      closed = true;
      clearTimers();
      lifecycleController.abort();
      listeners.clear();
    },
  };
}
