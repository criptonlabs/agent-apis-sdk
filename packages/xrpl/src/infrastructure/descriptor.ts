import type { NetworkDescriptor } from "@criptonlabs/agent-apis-core";
import pkg from "../../package.json" with { type: "json" };

/** The XRPL network descriptor handed to the core ApiClient. */
export const XRPL_DESCRIPTOR: NetworkDescriptor = {
  network: "xrpl",
  productToken: `agent-apis-xrpl/${pkg.version}`,
  // The payment verify can take 10 s: the API searches the full ledger history.
  routeTimeoutsMs: { paths: 30000, "payment/verify": 15000 },
};

/** Timeout of the multi-hop path finding route. */
export const PATHS_TIMEOUT_MS = 30000;
