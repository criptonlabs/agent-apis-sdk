import type { Transport } from "../../src/application/ports.js";

export interface ScriptedResponse {
  status?: number;
  headers?: Record<string, string>;
  /** A string is sent as is; an object is sent as JSON. */
  body?: string | object;
  /** A streamed body; takes precedence over `body`. Records reads and cancellation. */
  stream?: RecordingStream;
}

/** Bytes of one chunk of a recording stream. */
const CHUNK_BYTES = 64 * 1024;

/**
 * A body streamed in chunks only when the reader asks (`highWaterMark` 0), recording how many
 * bytes were handed out and whether the reader cancelled it.
 */
export class RecordingStream {
  readonly stream: ReadableStream<Uint8Array>;
  readonly size: number;
  bytesSent = 0;
  cancelled = false;

  constructor(text: string) {
    const bytes = new TextEncoder().encode(text);
    this.size = bytes.length;
    this.stream = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (this.bytesSent >= bytes.length) {
            controller.close();
            return;
          }
          const chunk = bytes.subarray(this.bytesSent, this.bytesSent + CHUNK_BYTES);
          this.bytesSent += chunk.length;
          controller.enqueue(chunk);
        },
        cancel: () => {
          this.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
  }
}

/** A redirect answer (3xx) pointing at `location`. */
export function redirectTo(status: number, location: string): ScriptedResponse {
  return { status, headers: { Location: location } };
}

export interface RecordedRequest {
  url: string;
  method: string;
  /** Header names are lower-cased. */
  headers: Record<string, string>;
  /** The request's `init.redirect`, as the client passed it. */
  redirect: RequestInit["redirect"];
}

/** A scripted step whose response the test releases; the request stays pending until then. */
export interface DeferredResponse {
  /** Resolves with the request when the transport reaches this step. */
  readonly reached: Promise<RecordedRequest>;
  /** Answers the pending request with `response`. */
  release(response: ScriptedResponse): void;
}

type Step =
  | { kind: "response"; response: ScriptedResponse }
  | { kind: "hang" }
  | { kind: "reject"; error: unknown }
  | {
      kind: "deferred";
      reach: (request: RecordedRequest) => void;
      answer: Promise<ScriptedResponse>;
    };

function plainHeaders(
  headers: ConstructorParameters<typeof Headers>[0] | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function bodyOf(
  scripted: ScriptedResponse,
  headers: Headers,
): ConstructorParameters<typeof Response>[0] {
  if (scripted.stream !== undefined) return scripted.stream.stream;
  if (typeof scripted.body === "string") return scripted.body;
  if (scripted.body === undefined) return null;
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return JSON.stringify(scripted.body);
}

function toResponse(scripted: ScriptedResponse): Response {
  const headers = new Headers(scripted.headers);
  const body = bodyOf(scripted, headers);
  return new Response(body, { status: scripted.status ?? 200, headers });
}

/** Settles with `pending`, or rejects with the abort reason when `signal` aborts first. */
function untilAborted(
  signal: AbortSignal | null | undefined,
  pending?: Promise<Response>,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    pending?.then(resolve, reject);
    if (!signal) return;
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

function answer(step: Step, request: RecordedRequest, init: RequestInit): Promise<Response> {
  if (step.kind === "reject") return Promise.reject(step.error);
  if (step.kind === "response") return Promise.resolve(toResponse(step.response));
  if (step.kind === "hang") return untilAborted(init.signal);
  step.reach(request);
  return untilAborted(init.signal, step.answer.then(toResponse));
}

/** Scripted queue of responses; records every request. */
export class FakeTransport {
  readonly requests: RecordedRequest[] = [];
  private readonly steps: Step[] = [];
  private responder: ((request: RecordedRequest) => ScriptedResponse) | undefined;

  respond(response: ScriptedResponse): this {
    this.steps.push({ kind: "response", response });
    return this;
  }

  /** Never resolves; rejects with the abort reason when `init.signal` aborts. */
  hang(): this {
    this.steps.push({ kind: "hang" });
    return this;
  }

  reject(error: unknown): this {
    this.steps.push({ kind: "reject", error });
    return this;
  }

  /** Queues a step that stays pending until the test calls `release` on the returned handle. */
  defer(): DeferredResponse {
    let reach: (request: RecordedRequest) => void = () => undefined;
    let release: (response: ScriptedResponse) => void = () => undefined;
    const reached = new Promise<RecordedRequest>((resolve) => {
      reach = resolve;
    });
    const answer = new Promise<ScriptedResponse>((resolve) => {
      release = resolve;
    });
    this.steps.push({ kind: "deferred", reach, answer });
    return { reached, release };
  }

  /** Answers every request with the function result instead of the queue (order-independent scripts). */
  respondWith(fn: (request: RecordedRequest) => ScriptedResponse): this {
    this.responder = fn;
    return this;
  }

  readonly transport: Transport = (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init.method ?? "GET",
      headers: plainHeaders(init.headers),
      redirect: init.redirect,
    };
    this.requests.push(request);
    if (this.responder) return Promise.resolve(toResponse(this.responder(request)));
    const step = this.steps.shift();
    if (!step) return Promise.reject(new Error("fake-transport: no scripted response left"));
    return answer(step, request, init);
  };
}
