import {
  CriptonKitError,
  CriptonPaymentError,
  CriptonProblemError,
  CriptonRefusalError,
  type KitErrorJson,
  type ProblemFieldError,
} from "../../domain/errors.js";
import type { FreeQuota } from "../../domain/free-quota.js";
import type { PaymentOptionSummary } from "../../domain/payment-option.js";
import type { PrepaidBundle, PrepaidOffer } from "../../domain/prepaid-offer.js";

/** Bounds of the API text in tool error JSON. */
const MESSAGE_MAX = 300;
const REASON_MAX = 64;
const ERRORS_MAX = 10;
const FIELD_MAX = 64;
const FIELD_MESSAGE_MAX = 200;
const TRUNCATED = "[truncated]";

/** Bounds of the remaining API text in tool error JSON. */
const CODE_MAX = 64;
const INSTANCE_MAX = 256;
const EVENT_ID_MAX = 128;
const OPTIONS_MAX = 10;
const OPTION_FIELD_MAX = 64;
const QUOTA_TEXT_MAX = 64;
const OFFER_TEXT_MAX = 64;
const OFFER_URL_MAX = 256;
const OFFER_LIST_MAX = 10;

/**
 * Bounds of a refusal error's details in tool error JSON. Strings at 128, not 64: a
 * canonical asset `CURRENCY.issuer` with a 40-hex currency reaches 76 characters.
 */
const REFUSAL_TEXT_MAX = 128;
const REFUSAL_KEY_MAX = 64;
const REFUSAL_LIST_MAX = 10;
const REFUSAL_KEYS_MAX = 20;
const REFUSAL_DEPTH_MAX = 4;

/** U+0000 to U+001F and U+007F. */
function isControl(char: string): boolean {
  const code = char.charCodeAt(0);
  return code <= 0x1f || code === 0x7f;
}

/**
 * API text safe to show an agent: control characters become spaces, and a text
 * longer than `max` characters keeps its first `max` followed by `[truncated]`.
 */
export function boundedApiText(text: string, max: number): string {
  const chars = Array.from(text, (char) => (isControl(char) ? " " : char));
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, max).join("")}${TRUNCATED}`;
}

/** `{ [name]: bounded text }`, or nothing when the text is absent (no undefined-valued key). */
export function optionalText(
  name: string,
  text: string | undefined,
  max: number,
): Record<string, string> {
  return text === undefined ? {} : { [name]: boundedApiText(text, max) };
}

function boundedReason(reason: string | undefined): Record<string, string> {
  return optionalText("reason", reason, REASON_MAX);
}

/** The first options in the API's order, each field bounded. */
function boundedOptions(options: readonly PaymentOptionSummary[]): PaymentOptionSummary[] {
  return options.slice(0, OPTIONS_MAX).map(({ network, asset, amount, payTo }) => ({
    network: boundedApiText(network, OPTION_FIELD_MAX),
    asset: boundedApiText(asset, OPTION_FIELD_MAX),
    amount: boundedApiText(amount, OPTION_FIELD_MAX),
    payTo: boundedApiText(payTo, OPTION_FIELD_MAX),
  }));
}

function boundedBundle({ id, amount, creditedUnits, approxCalls }: PrepaidBundle): PrepaidBundle {
  return {
    id: boundedApiText(id, OFFER_TEXT_MAX),
    amount: boundedApiText(amount, OFFER_TEXT_MAX),
    creditedUnits: boundedApiText(creditedUnits, OFFER_TEXT_MAX),
    ...(approxCalls === undefined ? {} : { approxCalls }),
  };
}

type OfferAssets = NonNullable<PrepaidOffer["assets"]>;

/** The first denominations in the API's order, each key bounded with its first entries. */
function boundedAssets(assets: OfferAssets | undefined): { assets?: OfferAssets } {
  if (assets === undefined) return {};
  const denominations = Object.entries(assets)
    .slice(0, OFFER_LIST_MAX)
    .map(([key, entries]) => [
      boundedApiText(key, OFFER_TEXT_MAX),
      entries.slice(0, OFFER_LIST_MAX).map(({ asset, network }) => ({
        asset: boundedApiText(asset, OFFER_TEXT_MAX),
        network: boundedApiText(network, OFFER_TEXT_MAX),
      })),
    ]);
  return { assets: Object.fromEntries(denominations) as OfferAssets };
}

/** The prepaid offer with its API text bounded. */
function boundedOffer(offer: PrepaidOffer | undefined): { prepaidOffer?: PrepaidOffer } {
  if (offer === undefined) return {};
  return {
    prepaidOffer: {
      bundleVersion: boundedApiText(offer.bundleVersion, OFFER_TEXT_MAX),
      ...optionalText("topupUrl", offer.topupUrl, OFFER_URL_MAX),
      ...optionalText("requirementsUrl", offer.requirementsUrl, OFFER_URL_MAX),
      bundles: offer.bundles.slice(0, OFFER_LIST_MAX).map(boundedBundle),
      ...boundedAssets(offer.assets),
    },
  };
}

/** The spent free quota with its API text bounded. */
function boundedFree(free: FreeQuota | undefined): { free?: FreeQuota } {
  if (free === undefined) return {};
  return {
    free: {
      requests: free.requests,
      per: boundedApiText(free.per, QUOTA_TEXT_MAX),
      resetsAt: boundedApiText(free.resetsAt, QUOTA_TEXT_MAX),
    },
  };
}

function boundedErrors(
  errors: readonly ProblemFieldError[] | undefined,
): Record<string, ProblemFieldError[]> {
  if (errors === undefined) return {};
  return {
    errors: errors.slice(0, ERRORS_MAX).map(({ field, message }) => ({
      field: boundedApiText(field, FIELD_MAX),
      message: boundedApiText(message, FIELD_MESSAGE_MAX),
    })),
  };
}

/** A problem's JSON with its API text bounded, always marked as untrusted API text. */
function problemJson(error: CriptonProblemError): KitErrorJson {
  const json = error.toJSON();
  return {
    ...json,
    code: boundedApiText(json.code, CODE_MAX),
    message: boundedApiText(json.message, MESSAGE_MAX),
    details: {
      ...json.details,
      ...optionalText("instance", error.instance, INSTANCE_MAX),
      ...boundedReason(error.reason),
      ...boundedOffer(error.prepaidOffer),
      ...boundedErrors(error.errors),
      ...boundedFree(error.free),
      ...optionalText("eventId", error.eventId, EVENT_ID_MAX),
      untrustedApiText: true,
    },
  };
}

/** Whether a payment error carries API data: options, a reason, a prepaid offer or the free quota. */
function hasApiText({ options, reason, prepaidOffer, free }: CriptonPaymentError): boolean {
  return options.length > 0 || [reason, prepaidOffer, free].some((part) => part !== undefined);
}

/**
 * A payment error's JSON: one with API data (see `hasApiText`) has it bounded and is
 * marked; a kit refusal without any stays unmarked.
 */
function paymentJson(error: CriptonPaymentError): KitErrorJson {
  const json = error.toJSON();
  if (!hasApiText(error)) return json;
  return {
    ...json,
    details: {
      ...json.details,
      options: boundedOptions(error.options),
      ...boundedReason(error.reason),
      ...boundedOffer(error.prepaidOffer),
      ...boundedFree(error.free),
      untrustedApiText: true,
    },
  };
}

/** The first entries of an API list, each bounded at the next depth. */
function boundedApiList(list: readonly unknown[], depth: number): unknown[] {
  return list.slice(0, REFUSAL_LIST_MAX).map((entry) => boundedApiValue(entry, depth + 1));
}

/**
 * The first own keys of an API object in its order, each key bounded (the first of two colliding
 * bounded keys wins) and each value bounded at the next depth; undefined members stay absent.
 */
function boundedApiObject(object: object, depth: number): Record<string, unknown> {
  const members = new Map<string, unknown>();
  for (const [key, member] of Object.entries(object).slice(0, REFUSAL_KEYS_MAX)) {
    const boundedKey = boundedApiText(key, REFUSAL_KEY_MAX);
    if (member === undefined || members.has(boundedKey)) continue;
    members.set(boundedKey, boundedApiValue(member, depth + 1));
  }
  return Object.fromEntries(members);
}

/** Whether a value is kept as is: a number, a boolean or `null`. */
function isApiScalar(value: unknown): boolean {
  return value === null || typeof value === "number" || typeof value === "boolean";
}

/**
 * Any API value safe to show an agent: strings bounded, numbers, booleans and `null`
 * kept, lists and objects cut, and a value deeper than `REFUSAL_DEPTH_MAX` below `details` replaced
 * by `[truncated]`. It builds new lists and objects; the value given is never written.
 */
function boundedApiValue(value: unknown, depth: number): unknown {
  if (depth > REFUSAL_DEPTH_MAX) return TRUNCATED;
  if (typeof value === "string") return boundedApiText(value, REFUSAL_TEXT_MAX);
  if (isApiScalar(value)) return value;
  if (Array.isArray(value)) return boundedApiList(value, depth);
  if (typeof value === "object") return boundedApiObject(value as object, depth);
  return undefined;
}

/** A refusal error's JSON with every detail member bounded, always marked. */
function refusalJson(error: CriptonRefusalError): KitErrorJson {
  const json = error.toJSON();
  return {
    ...json,
    details: { ...boundedApiObject(json.details ?? {}, 0), untrustedApiText: true },
  };
}

/**
 * The JSON a tool, MCP, ElizaOS or CLI error shows. The error objects keep the full
 * text for programmatic callers; only this view is bounded.
 */
export function toErrorJson(error: unknown): KitErrorJson {
  if (error instanceof CriptonProblemError) return problemJson(error);
  if (error instanceof CriptonPaymentError) return paymentJson(error);
  if (error instanceof CriptonRefusalError) return refusalJson(error);
  if (error instanceof CriptonKitError) return error.toJSON();
  return { code: "internal-error", message: "Internal error" };
}

/**
 * The error an AI SDK or Mastra tool throws: its message is the bounded tool error
 * JSON, kept parsed in `json`. It has no `cause`, so the raw error never reaches the model.
 */
export class CriptonToolError extends Error {
  override readonly name = "CriptonToolError";
  readonly json: KitErrorJson;

  constructor(error: unknown) {
    const json = toErrorJson(error);
    super(JSON.stringify(json));
    this.json = json;
  }
}

/** Runs a tool and turns a rejection into a `CriptonToolError`. */
export async function runBounded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new CriptonToolError(error);
  }
}
