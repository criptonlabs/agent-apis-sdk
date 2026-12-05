import { describe, expect, it, vi } from "vite-plus/test";
import * as elizaEntry from "../../../src/eliza.js";

const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const DESCRIPTION = "Check whether an XRPL payment between two accounts can succeed.";

interface ExtractionRequest {
  description: string;
  keys: readonly string[];
  text: string;
}

type Extract = (runtime: unknown, request: ExtractionRequest) => Promise<Record<string, unknown>>;

// The entry is read through its namespace, so that this file compiles and a scenario fails on the
// assertion that `extractElizaFields` exists while it does not yet, never on a TypeError.
function extractor(): Extract {
  const candidate: unknown = Reflect.get(elizaEntry, "extractElizaFields");
  expect(typeof candidate, "extractElizaFields is a function").toBe("function");
  return candidate as Extract;
}

/** "object": the registry has an OBJECT_SMALL handler; "text": it has none; "none": no registry. */
type Registry = "object" | "text" | "none";

function registryFor(registry: Registry): { getModel?: (type: string) => unknown } {
  if (registry === "none") return {};
  const handler = async () => ({});
  return {
    getModel: (type: string) =>
      registry === "object" && type === "OBJECT_SMALL" ? handler : undefined,
  };
}

// Fake ElizaOS runtime (design "Test Double Boundary"): records the model calls, answers a scripted
// value, and counts state compositions and the provider calls a real composition would run.
function fakeRuntime(answer: unknown, registry: Registry) {
  const providerGet = vi.fn<() => Promise<{ text: string }>>(async () => ({
    text: "provider ran",
  }));
  const composeState = vi.fn<() => Promise<object>>(async () => {
    await providerGet();
    return { values: {}, data: {}, text: "" };
  });
  const useModel = vi.fn<(type: string, params: object) => Promise<unknown>>(async () => answer);
  const runtime = {
    useModel,
    composeState,
    providers: [{ name: "COUNTED_PROVIDER", get: providerGet }],
    ...registryFor(registry),
  };
  return { runtime, useModel, composeState, providerGet };
}

/** `{ fields }` when the extraction resolves, `{ error }` when it rejects. */
function settle(run: () => Promise<unknown>): Promise<{ fields: unknown } | { error: unknown }> {
  return run().then(
    (fields: unknown) => ({ fields }),
    (error: unknown) => ({ error }),
  );
}

describe("extractElizaFields", () => {
  it("Object model when the runtime registers one", async () => {
    const extract = extractor();
    const fake = fakeRuntime({ destination: DESTINATION, memo: "x" }, "object");
    const fields = await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["destination", "amount"],
      text: `pay ${DESTINATION}`,
    });
    expect(fake.useModel).toHaveBeenCalledTimes(1);
    expect(fake.useModel).toHaveBeenCalledWith("OBJECT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(fields).toStrictEqual({ destination: DESTINATION });
  });

  it("Small text model when no object model is registered", async () => {
    const extract = extractor();
    const fake = fakeRuntime(`{"destination":"${DESTINATION}","amount":"10"}`, "text");
    const fields = await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["destination", "amount"],
      text: `send 10 XRP to ${DESTINATION}`,
    });
    expect(fake.useModel).toHaveBeenCalledTimes(1);
    expect(fake.useModel).toHaveBeenCalledWith("TEXT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(fields).toStrictEqual({ destination: DESTINATION, amount: "10" });
  });

  it("Runtime without a model registry", async () => {
    const extract = extractor();
    const fake = fakeRuntime(`{"amount":"10"}`, "none");
    expect(Reflect.has(fake.runtime, "getModel")).toBe(false);
    const fields = await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["amount"],
      text: "send 10 XRP",
    });
    expect(fake.useModel).toHaveBeenCalledTimes(1);
    expect(fake.useModel.mock.calls[0]?.[0]).toBe("TEXT_SMALL");
    expect(fields).toStrictEqual({ amount: "10" });
  });

  it("JSON object inside a code fence", async () => {
    const extract = extractor();
    const fake = fakeRuntime('```json\n{"amount":"10"}\n```', "text");
    const fields = await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["amount"],
      text: "send 10 XRP",
    });
    expect(fields).toStrictEqual({ amount: "10" });
  });

  it("JSON object inside a code fence surrounded by newlines", async () => {
    const extract = extractor();
    const fake = fakeRuntime('\n```json\n{"amount":"10"}\n```\n', "text");
    const fields = await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["amount"],
      text: "send 10 XRP",
    });
    expect(fields).toStrictEqual({ amount: "10" });
  });

  it("Answer that is not a JSON object", async () => {
    const extract = extractor();
    for (const answer of ["send it there", "[1,2]", "null", "{", 7]) {
      const fake = fakeRuntime(answer, "text");
      const request = { description: DESCRIPTION, keys: ["amount"], text: "send it" };
      const outcome = await settle(() => extract(fake.runtime, request));
      expect(outcome, `answer ${JSON.stringify(answer)}`).toStrictEqual({ fields: {} });
    }
  });

  it("Prompt holds the action, the fields and the message text", async () => {
    const extract = extractor();
    const fake = fakeRuntime({}, "text");
    await extract(fake.runtime, {
      description: DESCRIPTION,
      keys: ["source", "destination"],
      text: "can r1 pay r2?",
    });
    const params = fake.useModel.mock.calls[0]?.[1] as { prompt?: unknown } | undefined;
    const prompt = String(params?.prompt);
    expect(prompt).toContain(DESCRIPTION);
    expect(prompt).toContain("Fields: source, destination.");
    expect(prompt).toContain("can r1 pay r2?");
    // Design D2: byte-identical to the prompt the 1.x plugins send today.
    expect(prompt).toBe(
      `Extract the parameters for this request: ${DESCRIPTION}\nFields: source, destination.\nAnswer with a JSON object holding only the fields found in the message.\n\nMessage:\ncan r1 pay r2?`,
    );
  });

  it("Extraction composes no state", async () => {
    const extract = extractor();
    const objectModel = fakeRuntime({ amount: "10" }, "object");
    const textModel = fakeRuntime(`{"amount":"10"}`, "text");
    for (const fake of [objectModel, textModel]) {
      await extract(fake.runtime, { description: DESCRIPTION, keys: ["amount"], text: "send 10" });
      expect(fake.useModel).toHaveBeenCalledTimes(1);
      expect(fake.composeState).not.toHaveBeenCalled();
      expect(fake.providerGet).not.toHaveBeenCalled();
    }
    expect(objectModel.useModel.mock.calls[0]?.[0]).toBe("OBJECT_SMALL");
    expect(textModel.useModel.mock.calls[0]?.[0]).toBe("TEXT_SMALL");
  });
});
