import type { PriceIndex } from "../../application/ports.js";
import type { CliCommand } from "./runner.js";

export interface BundleListing {
  onSale: boolean;
  bundles: { id: string; denomination: string; paid: string; creditedUnits: string }[];
  /** Present only when `onSale` is false. */
  note?: string;
}

const NONE_ON_SALE_NOTE =
  "The API sells no prepaid top-ups right now; per-call payment is unchanged.";

/** Maps the price index to the listing: every bundle in the API's order, amounts copied as given. */
export function bundleListing(index: PriceIndex): BundleListing {
  const bundles = (index.bundles ?? []).map((bundle) => ({
    id: bundle.id,
    denomination: bundle.denomination,
    paid: bundle.paid,
    creditedUnits: bundle.creditedUnits,
  }));
  if (bundles.length === 0) return { onSale: false, bundles, note: NONE_ON_SALE_NOTE };
  return { onSale: true, bundles };
}

function bundlesHelp(binary: string): string {
  return `Usage: ${binary} bundles [--json]

Lists the prepaid credit bundles on sale, read from the API's free price index
at run time: id, denomination, paid (the top-up's amount in its denomination,
VAT included) and creditedUnits (consumption units, never money). Needs no
secret: no payer seed or key, no credit token and no spend opt-in. Sends one
request without credentials; never signs, pays or buys.

Buy one with: ${binary} topup <bundle> --max <amount> (topup --help says which
bundles the wallet pays). When the API sells no top-ups it prints onSale false
and a note, with exit code 0.
`;
}

/** The `bundles` command: one unauthenticated read of the price index; it never pays. */
export function bundlesCommand(
  binary: string,
  kitFactory: (env: NodeJS.ProcessEnv) => { prices(): Promise<PriceIndex> },
): CliCommand {
  return {
    name: "bundles",
    description: "List the prepaid credit bundles on sale (free, no secret)",
    help: bundlesHelp(binary),
    async run(_args, env) {
      return bundleListing(await kitFactory(env).prices());
    },
  };
}
