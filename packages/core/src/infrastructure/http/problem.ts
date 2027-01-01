import {
  CriptonProblemError,
  type PrepaidSignals,
  type ProblemFieldError,
  type SettlementSignals,
} from "../../domain/errors.js";
import type { FreeQuota } from "../../domain/free-quota.js";
import { readPrepaidOffer } from "../x402/prepaid-offer.js";
import { readBodyText } from "./body.js";

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function slugOf(type: string): string | undefined {
  let path = type;
  try {
    path = new URL(type).pathname;
  } catch {
    // not an absolute URI: use the raw text
  }
  const last = path.split("/").filter(Boolean).pop();
  if (last === undefined) return undefined;
  const slug = last.replace(/\.md$/, "");
  return slug === "" ? undefined : slug;
}

/** The seconds of `Retry-After`, or `undefined` when it is absent, not digits or not a safe integer. */
export function retryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (raw === null || !/^\d+$/.test(raw.trim())) return undefined;
  const seconds = Number(raw.trim());
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

function fieldErrorOf(entry: unknown): ProblemFieldError | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { field, message } = entry as Record<string, unknown>;
  if (typeof field !== "string" || typeof message !== "string") return undefined;
  return { field, message };
}

/** The valid entries of a problem's `errors` member, or `undefined` when none remain. */
function fieldErrorsOf(value: unknown): ProblemFieldError[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const errors = value
    .map(fieldErrorOf)
    .filter((entry): entry is ProblemFieldError => entry !== undefined);
  return errors.length > 0 ? errors : undefined;
}

/** The problem's `free` member, or `undefined` unless every part of it has its announced type. */
function freeQuotaOf(value: unknown): FreeQuota | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { requests, per, resets_at: resetsAt } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(requests) || (requests as number) <= 0) return undefined;
  if (typeof per !== "string" || typeof resetsAt !== "string") return undefined;
  return { requests: requests as number, per, resetsAt };
}

/** The problem's `error`, `errors` and `free` members and its prepaid offer, when valid. */
export function signalsOf(body: unknown): PrepaidSignals {
  const record =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : undefined;
  if (record === undefined) return {};
  const reason = str(record.error);
  const prepaidOffer = readPrepaidOffer(record.extensions);
  const errors = fieldErrorsOf(record.errors);
  const free = freeQuotaOf(record.free);
  return {
    ...(reason !== undefined ? { reason } : {}),
    ...(prepaidOffer !== undefined ? { prepaidOffer } : {}),
    ...(errors !== undefined ? { errors } : {}),
    ...(free !== undefined ? { free } : {}),
  };
}

/** The `event_id` and `pending_token` members of an ambiguous settlement problem, when present. */
function settlementOf(record: Record<string, unknown>): SettlementSignals {
  const eventId = str(record.event_id);
  const pendingToken = str(record.pending_token);
  return {
    ...(eventId !== undefined ? { eventId } : {}),
    ...(pendingToken !== undefined ? { pendingToken } : {}),
  };
}

/** Body of a response as JSON, or `undefined` when it is not JSON or exceeds 1 MiB. */
export async function readJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await readBodyText(response));
  } catch {
    return undefined;
  }
}

/** Maps a non-2xx response to a CriptonProblemError (RFC 9457 body, else `unexpected-status`). */
export async function parseProblem(response: Response): Promise<CriptonProblemError> {
  const retryAfterSeconds = retryAfter(response);
  const body = await readJson(response);
  const record =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : undefined;
  const type = record ? str(record.type) : undefined;
  const slug = type !== undefined ? slugOf(type) : undefined;
  if (record === undefined || slug === undefined) {
    return new CriptonProblemError(
      "unexpected-status",
      response.status,
      undefined,
      undefined,
      undefined,
      retryAfterSeconds,
    );
  }
  return new CriptonProblemError(
    slug,
    response.status,
    str(record.title),
    str(record.detail),
    str(record.instance),
    retryAfterSeconds,
    signalsOf(record),
    settlementOf(record),
  );
}
