import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import type { XrplAgentKit } from "../../../src/index.js";
import { createXrplMcpServer } from "../../../src/interfaces/mcp/server.js";
import { createXrplTools } from "../../../src/interfaces/tools/registry.js";
import { DESTINATION, SOURCE, TOOL_NAMES, submitKit } from "../../support/interface-kit.js";

const UNKNOWN = "destination_tag";
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function connect(kit: XrplAgentKit): Promise<Client> {
  const server = await createXrplMcpServer(kit);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverSide);
  await client.connect(clientSide);
  closers.push(
    () => client.close(),
    () => server.close(),
  );
  return client;
}

/** The text of a tool call that fails, as a result with `isError` or as a protocol error. */
async function failureOf(client: Client, name: string, args: Record<string, unknown>) {
  try {
    const result = await client.callTool({ name, arguments: args });
    return result.isError === true ? JSON.stringify(result.content) : undefined;
  } catch (error) {
    return String(error);
  }
}

describe("Tools refuse unknown input fields", () => {
  it.each([...TOOL_NAMES, "xrpl_submit_payment"])("Every tool is strict: %s", (name) => {
    const tool = createXrplTools(submitKit().kit).find((entry) => entry.name === name);
    const parsed = tool?.inputSchema.safeParse({ [UNKNOWN]: 7 });
    const codes = parsed?.error?.issues.map((issue) =>
      issue.code === "unrecognized_keys" ? issue.keys : [],
    );

    expect(codes?.flat(), "the refusal names the field").toEqual([UNKNOWN]);
    expect(z.toJSONSchema(tool?.inputSchema as z.ZodType, { io: "input" })).toMatchObject({
      additionalProperties: false,
    });
  });

  it("Mistyped destination tag refused through MCP", async () => {
    const { kit, fake } = submitKit();
    const args = { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" };

    const failure = await failureOf(await connect(kit), "xrpl_prepare_payment", {
      ...args,
      [UNKNOWN]: 7,
    });

    expect(failure, "the call fails and names the field").toContain(UNKNOWN);
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Mistyped destination tag never signed", async () => {
    const { kit, fake, node, address } = submitKit();
    const args = { source: address, destination: DESTINATION, asset: "XRP", amount: "10" };
    const tool = createXrplTools(kit).find((entry) => entry.name === "xrpl_submit_payment");

    await expect(tool?.run({ ...args, [UNKNOWN]: 7 })).rejects.toThrow(UNKNOWN);
    const failure = await failureOf(await connect(kit), "xrpl_submit_payment", {
      ...args,
      [UNKNOWN]: 7,
    });

    expect(failure, "the call fails and names the field").toContain(UNKNOWN);
    expect(fake.requests, "no request is sent").toHaveLength(0);
    expect(node.blobs, "nothing is submitted").toHaveLength(0);
  });
});
