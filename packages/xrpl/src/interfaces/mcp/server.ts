import {
  createMcpServer,
  startMcpServer,
  type McpServerLike,
} from "@criptonlabs/agent-apis-core/mcp";
import type { XrplAgentKit, XrplKitConfig } from "../../index.js";
import { createXrplTools } from "../tools/registry.js";
import { resolveKit } from "../tools/kit.js";
import { XRPL_KIT_VERSION } from "../../infrastructure/config/version.js";

const INSTRUCTIONS =
  "Criptonlabs Agent APIs kit for the XRP Ledger. Tools return data from the hosted API: prices, fees, liquidity, slippage, verdicts and scores are estimates that may be inaccurate or stale (check meta.stale). Nothing returned is financial, investment, legal or tax advice, or a recommendation to buy, sell or hold any asset. Signing tools are designed to act only within the limits the operator configured; the user is responsible for every action taken. The kit is provided as is, without warranty (Apache-2.0). The hosted API's Terms of Use: https://api.criptonlabs.com/terms.";

function info(): { name: string; version: string; instructions: string } {
  return {
    name: "criptonlabs-agent-apis-xrpl",
    version: XRPL_KIT_VERSION,
    instructions: INSTRUCTIONS,
  };
}

export async function createXrplMcpServer(
  kit: XrplAgentKit,
  opts?: { importer?: (specifier: string) => Promise<unknown> },
): Promise<McpServerLike> {
  return createMcpServer(createXrplTools(kit), info(), opts);
}

export async function startXrplMcpServerWithKit(kit: XrplAgentKit): Promise<void> {
  await startMcpServer(createXrplTools(kit), info());
}

export async function startXrplMcpServer(config?: XrplKitConfig): Promise<void> {
  await startXrplMcpServerWithKit(resolveKit(config));
}
