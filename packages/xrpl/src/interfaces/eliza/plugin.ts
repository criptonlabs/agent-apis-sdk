import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  extractElizaFields,
  toElizaResult,
  type ElizaActionLike,
  type ElizaPluginLike,
  type ElizaProviderLike,
} from "@criptonlabs/agent-apis-core/eliza";
import type { z } from "zod";
import type { XrplAgentKit, XrplKitConfig } from "../../index.js";
import { isKit, resolveKit } from "../tools/kit.js";
import { createXrplTools } from "../tools/registry.js";

const ACTIONS = [
  {
    name: "PREPARE_XRPL_PAYMENT",
    tool: "xrpl_prepare_payment",
    similes: ["PREPARE_XRP_PAYMENT", "BUILD_XRPL_PAYMENT"],
    description:
      "Prepare an unsigned XRPL payment (readiness check, path, fee). Never signs or submits.",
  },
  {
    name: "QUOTE_XRPL_DEX",
    tool: "xrpl_dex_quote",
    similes: ["XRPL_DEX_QUOTE", "XRPL_SLIPPAGE_QUOTE"],
    description:
      "Quote buying an asset on the XRPL DEX: filled amount, price, slippage, best venue.",
  },
  {
    name: "CHECK_XRPL_PAYMENT_READINESS",
    tool: "xrpl_payment_readiness",
    similes: ["XRPL_PAYMENT_READINESS", "CAN_I_PAY_ON_XRPL"],
    description: "Check whether an XRPL payment between two accounts can succeed.",
  },
] as const;

/** Listed only when the plugin's kit or config has a wallet and both send limits (design D12). */
const SUBMIT_ACTION = {
  name: "SUBMIT_XRPL_PAYMENT",
  tool: "xrpl_submit_payment",
  similes: [],
  description:
    "Sign and submit an XRPL payment from the configured wallet within the send limits. Every outcome (confirmed, failed, expired, rejected, pending) is a result; pending: do not submit it again.",
} as const;

type ActionDef = { name: string; tool: string; similes: readonly string[]; description: string };

function contentOf(message: unknown): Record<string, unknown> {
  const content = (message as { content?: unknown } | null)?.content;
  return typeof content === "object" && content !== null
    ? (content as Record<string, unknown>)
    : {};
}

function pickFields(source: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]));
}

async function extract(
  runtime: unknown,
  message: unknown,
  keys: string[],
  description: string,
): Promise<Record<string, unknown>> {
  const content = contentOf(message);
  const structured = pickFields(content, keys);
  if (Object.keys(structured).length > 0) return structured;
  const text = typeof content.text === "string" ? content.text : "";
  return extractElizaFields(runtime, { description, keys, text });
}

function validate(schema: z.ZodType, input: Record<string, unknown>): unknown {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = String(issue?.path[0] ?? "input");
  throw new CriptonValidationError(field, `${field}: ${issue?.message ?? "invalid input"}`);
}

function build(getKit: () => XrplAgentKit, submit: boolean): ElizaPluginLike {
  const tools = () => new Map(createXrplTools(getKit()).map((t) => [t.name, t]));
  const defs: readonly ActionDef[] = submit ? [...ACTIONS, SUBMIT_ACTION] : ACTIONS;
  const actions: ElizaActionLike[] = defs.map((def) => ({
    name: def.name,
    similes: [...def.similes],
    description: def.description,
    validate: async () => true,
    async handler(runtime, message) {
      try {
        const tool = tools().get(def.tool);
        if (tool === undefined) throw new Error(`missing tool ${def.tool}`);
        const keys = Object.keys((tool.inputSchema as unknown as z.ZodObject).shape);
        const input = await extract(runtime, message, keys, def.description);
        const value = await tool.run(validate(tool.inputSchema, input));
        return toElizaResult({ ok: true, value });
      } catch (error) {
        return toElizaResult({ ok: false, error });
      }
    },
  }));
  const provider: ElizaProviderLike = {
    name: "XRPL_FEE_STATUS",
    description: "Current XRPL fee tiers and congestion band.",
    async get() {
      try {
        const fee = (await getKit().data.fee()).data;
        return { text: `XRPL fee status: ${JSON.stringify(fee)}`, data: { fee } };
      } catch (error) {
        return { text: toElizaResult({ ok: false, error }).text };
      }
    },
  };
  return {
    name: "criptonlabs-xrpl",
    description:
      "XRP Ledger data, payment preparation and DEX quotes by Criptonlabs, and opt-in payment submission from the configured wallet within its send limits.",
    actions,
    providers: [provider],
  };
}

function lazy(make: () => XrplAgentKit): () => XrplAgentKit {
  let kit: XrplAgentKit | undefined;
  return () => (kit ??= make());
}

/** Both send variables and the wallet seed are present (non-empty) in the environment. */
function sendReadyInEnv(env: NodeJS.ProcessEnv): boolean {
  return [
    env.CRIPTON_XRPL_PAYER_SEED,
    env.CRIPTON_XRPL_SEND_MAX,
    env.CRIPTON_XRPL_SEND_BUDGET,
  ].every((value) => value !== undefined && value !== "");
}

/** Whether the kit or config has a wallet and both send limits; the environment when absent. */
function sendReady(kitOrConfig: XrplAgentKit | XrplKitConfig | undefined): boolean {
  if (kitOrConfig === undefined) return sendReadyInEnv(process.env);
  if (isKit(kitOrConfig)) return kitOrConfig.send.ready();
  const { wallet, send } = kitOrConfig;
  return wallet !== undefined && send?.max !== undefined && send.budget !== undefined;
}

export function createCriptonXrplPlugin(
  kitOrConfig?: XrplAgentKit | XrplKitConfig,
): ElizaPluginLike {
  return build(
    lazy(() => resolveKit(kitOrConfig)),
    sendReady(kitOrConfig),
  );
}

/** The default plugin decides the submit action from the environment at module load (Open Question 14). */
export const criptonXrplPlugin: ElizaPluginLike = build(
  lazy(() => resolveKit()),
  sendReadyInEnv(process.env),
);
