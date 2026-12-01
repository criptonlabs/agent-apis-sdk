import { afterEach, describe, expect, it } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createMastraSolanaTools } from "../../../src/interfaces/mastra/tools.js";
import { TOOL_NAMES, kitOver, stopSubmitKits, submitKit } from "../../support/interface-kit.js";

afterEach(stopSubmitKits);

describe("Solana Mastra tools", () => {
  it("exposes exactly the 13 Solana tool names", async () => {
    const map = await createMastraSolanaTools(kitOver(new FakeTransport()));
    expect(Object.keys(map).sort()).toEqual(TOOL_NAMES);
  });

  it("exposes the submit tool under send limits", async () => {
    const map = await createMastraSolanaTools((await submitKit()).kit);
    expect(Object.keys(map).sort()).toEqual([...TOOL_NAMES, "solana_submit_transfer"].sort());
  });
});
