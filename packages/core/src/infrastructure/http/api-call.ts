import type { ApiCallCost, KitConfig, PaymentReceipt } from "../../application/ports.js";
import { parseCreditBalance } from "../../domain/credit-balance.js";
import type { SiwxSend } from "../credits/siwx-flow.js";
import type { PaymentTracker } from "../x402/x402-flow.js";

const NONE: ApiCallCost = { kind: "none" };
const UNKNOWN: ApiCallCost = { kind: "unknown" };

/** What the answer to a request with a credit credential proves about its cost. */
function creditCost(response: Response): ApiCallCost {
  const clientError = response.status >= 400 && response.status < 500;
  // The balance of a 5xx is the one before its refund, so it proves nothing.
  if (!response.ok && !clientError) return UNKNOWN;
  const header = response.headers.get("x-credits-remaining");
  if (header === null) return clientError ? NONE : UNKNOWN;
  const remaining = parseCreditBalance(header);
  return remaining === null ? UNKNOWN : { kind: "credits", remaining };
}

/** The cost of one data request: what its signed payment cost, else what its credentials cost. */
export class CallCost implements PaymentTracker {
  #credits: ApiCallCost = NONE;
  #payment: ApiCallCost | undefined;

  get value(): ApiCallCost {
    return this.#payment ?? this.#credits;
  }

  /**
   * Wraps the sender of the call's unpaid requests. A send without headers carries no credential
   * and leaves the cost as it is; with one, the cost is `unknown` until its answer decides it.
   */
  tracking(send: SiwxSend): SiwxSend {
    return async (headers) => {
      if (Object.keys(headers).length === 0) return send(headers);
      this.#credits = UNKNOWN;
      const response = await send(headers);
      this.#credits = creditCost(response);
      return response;
    };
  }

  sent(): void {
    this.#payment = UNKNOWN;
  }

  refused(): void {
    this.#payment = undefined;
  }

  paid(receipt: PaymentReceipt | null): void {
    this.#payment = receipt === null ? UNKNOWN : { kind: "payment", receipt };
  }
}

/** A frozen copy, so that an observer cannot reach the caller's receipt. */
function frozen(cost: ApiCallCost): ApiCallCost {
  if (cost.kind !== "payment") return Object.freeze({ ...cost });
  return Object.freeze({ ...cost, receipt: Object.freeze({ ...cost.receipt }) });
}

type Observer = NonNullable<KitConfig["onApiCall"]>;

/** Its promise always resolves: a throw and a rejection of the observer end here. */
async function report(
  observer: Observer,
  url: string,
  ok: boolean,
  cost: ApiCallCost,
): Promise<void> {
  try {
    const { pathname: path } = new URL(url);
    // An `async` observer is assignable to the type, so its result may be a promise.
    const result: unknown = observer(Object.freeze({ path, ok, cost: frozen(cost) }));
    await result;
  } catch {
    // An observer's failure must not change the request.
  }
}

/** Calls the observer at once without waiting for it; never throws and never rejects. */
export function notify(
  observer: KitConfig["onApiCall"],
  url: string,
  ok: boolean,
  cost: ApiCallCost,
): void {
  if (observer !== undefined) void report(observer, url, ok, cost);
}
