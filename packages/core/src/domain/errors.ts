import type { FreeQuota } from "./free-quota.js";
import type { PaymentOptionSummary } from "./payment-option.js";
import type { PrepaidOffer } from "./prepaid-offer.js";

/** One entry of a problem's `errors` member: which input field failed and why. */
export interface ProblemFieldError {
  field: string;
  message: string;
}

/**
 * Signals of an API answer: the problem's `error` member, the prepaid offer, the field errors, the
 * spent free quota and, for a payment error, the seconds to wait.
 */
export interface PrepaidSignals {
  reason?: string;
  prepaidOffer?: PrepaidOffer;
  errors?: readonly ProblemFieldError[];
  free?: FreeQuota;
  retryAfterSeconds?: number;
}

/**
 * The settlement members of an ambiguous paid answer: the API's event id and the provisional
 * credit token that becomes valid only if the payment is reconciled later.
 */
export interface SettlementSignals {
  eventId?: string;
  pendingToken?: string;
}

export type KitErrorJson = {
  code: string;
  message: string;
  status?: number;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
};

/** Drops members whose value is undefined, so the JSON never carries empty keys. */
function defined(members: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined));
}

export abstract class CriptonKitError extends Error {
  abstract readonly code: string;

  /** Members serialized under `details`; each subclass exposes its own. */
  protected detailMembers(): Record<string, unknown> {
    return {};
  }

  /** Top-level JSON members besides `code` and `message`. */
  protected topMembers(): Record<string, unknown> {
    return {};
  }

  toJSON(): KitErrorJson {
    const json: KitErrorJson = {
      code: this.code,
      message: this.message,
      ...(defined(this.topMembers()) as Pick<KitErrorJson, "status" | "retryAfterSeconds">),
    };
    const details = defined(this.detailMembers());
    if (Object.keys(details).length > 0) json.details = details;
    return json;
  }
}

export class CriptonValidationError extends CriptonKitError {
  readonly code = "invalid-input";
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }

  protected override detailMembers(): Record<string, unknown> {
    return { field: this.field };
  }
}

export class CriptonResponseError extends CriptonKitError {
  readonly code = "invalid-response";
}

/** The problem's message: its detail, else its title, else its code. */
function problemMessage(code: string, title?: string, detail?: string): string {
  return detail ?? title ?? code;
}

/** Defines the provisional token as a non-enumerable property, so no serializer lists it. */
function hidePendingToken(error: CriptonProblemError, pendingToken: string | undefined): void {
  if (pendingToken === undefined) return;
  Object.defineProperty(error, "pendingToken", { value: pendingToken, enumerable: false });
}

export class CriptonProblemError extends CriptonKitError {
  readonly reason?: string;
  readonly prepaidOffer?: PrepaidOffer;
  readonly errors?: readonly ProblemFieldError[];
  /** The spent daily free quota, when the API says so. */
  declare readonly free?: FreeQuota;
  readonly eventId?: string;
  /** The provisional credit token: non-enumerable and never serialized. */
  declare readonly pendingToken?: string;

  constructor(
    readonly code: string,
    readonly status: number,
    readonly title?: string,
    readonly detail?: string,
    readonly instance?: string,
    readonly retryAfterSeconds?: number,
    signals: PrepaidSignals = {},
    settlement: SettlementSignals = {},
  ) {
    super(problemMessage(code, title, detail));
    if (signals.reason !== undefined) this.reason = signals.reason;
    if (signals.prepaidOffer !== undefined) this.prepaidOffer = signals.prepaidOffer;
    if (signals.errors !== undefined) this.errors = signals.errors;
    if (signals.free !== undefined) this.free = signals.free;
    if (settlement.eventId !== undefined) this.eventId = settlement.eventId;
    hidePendingToken(this, settlement.pendingToken);
  }

  protected override topMembers(): Record<string, unknown> {
    return { status: this.status, retryAfterSeconds: this.retryAfterSeconds };
  }

  protected override detailMembers(): Record<string, unknown> {
    return {
      instance: this.instance,
      reason: this.reason,
      prepaidOffer: this.prepaidOffer,
      errors: this.errors,
      free: this.free,
      eventId: this.eventId,
    };
  }
}

export class CriptonNetworkError extends CriptonKitError {
  constructor(
    readonly code: "timeout" | "network-error",
    message: string,
  ) {
    super(message);
  }
}

export class CriptonPaymentError extends CriptonKitError {
  readonly reason?: string;
  readonly prepaidOffer?: PrepaidOffer;
  /** The spent daily free quota: present when this 402 took the place of a free answer. */
  declare readonly free?: FreeQuota;
  /** The seconds of the 402's `Retry-After`; with `free`, calls are free again after them. */
  declare readonly retryAfterSeconds?: number;

  constructor(
    readonly code:
      | "credits-required"
      | "payment-outcome-unknown"
      | "payment-disabled"
      | "no-supported-payment-option"
      | "payment-over-cap"
      | "payment-budget-exhausted"
      | "payment-busy"
      | "siwx-challenge-mismatch"
      | "fee-over-cap",
    readonly options: readonly PaymentOptionSummary[],
    signals: PrepaidSignals = {},
  ) {
    super(code);
    if (signals.reason !== undefined) this.reason = signals.reason;
    if (signals.prepaidOffer !== undefined) this.prepaidOffer = signals.prepaidOffer;
    if (signals.free !== undefined) this.free = signals.free;
    if (signals.retryAfterSeconds !== undefined) this.retryAfterSeconds = signals.retryAfterSeconds;
  }

  protected override topMembers(): Record<string, unknown> {
    return { retryAfterSeconds: this.retryAfterSeconds };
  }

  protected override detailMembers(): Record<string, unknown> {
    return {
      options: this.options,
      reason: this.reason,
      prepaidOffer: this.prepaidOffer,
      free: this.free,
    };
  }
}

/**
 * An external signer refused, failed or returned a signature the kit's guard rejects.
 * The message is kit text only: it never carries the signer's own error text, and no `cause` is set.
 */
export class CriptonSigningError extends CriptonKitError {
  readonly code = "signing-refused";
  constructor(
    readonly address: string,
    message: string,
  ) {
    super(message);
  }

  protected override detailMembers(): Record<string, unknown> {
    return { address: this.address };
  }
}

export abstract class CriptonRefusalError extends CriptonKitError {
  protected override detailMembers(): Record<string, unknown> {
    const data = this as unknown as Record<string, unknown>;
    return {
      reasons: data.reasons,
      warnings: data.warnings,
      checksFailed: data.checksFailed,
      quote: data.quote,
    };
  }
}

export class MissingPeerDependencyError extends CriptonKitError {
  readonly code = "missing-peer-dependency";
  constructor(readonly packageName: string) {
    super(`Missing optional peer dependency: ${packageName}`);
  }

  protected override detailMembers(): Record<string, unknown> {
    return { packageName: this.packageName };
  }
}
