import type * as core from "@criptonlabs/agent-apis-core";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type {
  PriceIndex,
  PriceIndexAsset,
  PriceIndexBundle,
  PriceIndexEntry,
  PriceIndexXrplAsset,
  PriceIndexXrplRail,
  createSolanaAgentKit,
} from "../../../src/index.js";

type Kit = ReturnType<typeof createSolanaAgentKit>;

describe("solana kit price index types", () => {
  it("Price index types from a kit", () => {
    expectTypeOf<PriceIndex>().toEqualTypeOf<core.PriceIndex>();
    expectTypeOf<PriceIndexEntry>().toEqualTypeOf<core.PriceIndexEntry>();
    expectTypeOf<PriceIndexAsset>().toEqualTypeOf<core.PriceIndexAsset>();
    expectTypeOf<PriceIndexXrplRail>().toEqualTypeOf<core.PriceIndexXrplRail>();
    expectTypeOf<PriceIndexXrplAsset>().toEqualTypeOf<core.PriceIndexXrplAsset>();
    expectTypeOf<PriceIndexBundle>().toEqualTypeOf<core.PriceIndexBundle>();
    expectTypeOf<Awaited<ReturnType<Kit["prices"]>>>().toEqualTypeOf<PriceIndex>();
  });
});
