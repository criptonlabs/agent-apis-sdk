import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createXrplAgentKit } from "../../../src/index.js";

/** The credit summary read, after asserting that `credits.summary` is a function. */
function summaryOf(credits: object): () => Promise<unknown> {
  const method: unknown = Reflect.get(credits, "summary");
  expect(typeof method, "credits.summary is a function").toBe("function");
  return () => (method as () => Promise<unknown>).call(credits);
}

async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error;
  }
}

describe("XRPL credit summary", () => {
  it("XRPL summary without a token", async () => {
    const fake = new FakeTransport();
    const kit = createXrplAgentKit({ transport: fake.transport });
    const error = await outcome(summaryOf(kit.credits));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "credentials" });
    expect(fake.requests).toHaveLength(0);
  });
});
