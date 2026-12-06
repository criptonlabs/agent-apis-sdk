import { boundedApiText, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  extractElizaFields,
  toElizaResult,
  type ElizaActionLike,
  type ElizaPluginLike,
  type ElizaProviderLike,
} from "@criptonlabs/agent-apis-core/eliza";
import type { z } from "zod";
import type { SolanaAgentKit, SolanaKitConfig } from "../../index.js";
import { isKit, resolveKit } from "../tools/kit.js";
import { createSolanaTools } from "../tools/registry.js";

const ACTIONS = [
  {
    name: "PREPARE_SOLANA_TRANSFER",
    tool: "solana_prepare_transfer",
    similes: ["PREPARE_SOL_TRANSFER", "BUILD_SOLANA_TRANSFER"],
    description:
      "Prepare an unsigned Solana transfer description (readiness check, instructions). Never signs or sends.",
  },
  {
    name: "CHECK_SOLANA_TRANSFER_READINESS",
    tool: "solana_transfer_readiness",
    similes: ["SOLANA_TRANSFER_READINESS", "CAN_I_SEND_ON_SOLANA"],
    description: "Check whether a SOL or SPL token transfer between two wallets can succeed.",
  },
] as const;

/**
 * Listed only when the plugin's kit or config has a wallet with a key, both send limits and send
 * destinations.
 */
const SUBMIT_ACTION = {
  name: "SUBMIT_SOLANA_TRANSFER",
  tool: "solana_submit_transfer",
  similes: [],
  description:
    "Sign and send a SOL or SPL token transfer from the configured wallet within the send limits. Every outcome (confirmed, failed, expired, rejected, pending) is a result; pending: do not submit it again unless solana_transaction_expiry, asked with its signature, blockhash and lastValidBlockHeight, answers re_sign.",
} as const;

/** The most characters of a provider's text, its prefix included. */
const PROVIDER_TEXT_MAX = 2000;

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
  if (Object.keys(structured).length === keys.length) return structured;
  const text = typeof content.text === "string" ? content.text : "";
  const fromModel = await extractElizaFields(runtime, { description, keys, text });
  return { ...fromModel, ...structured };
}

function validate(schema: z.ZodType, input: Record<string, unknown>): unknown {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = String(issue?.path[0] ?? "input");
  throw new CriptonValidationError(field, `${field}: ${issue?.message ?? "invalid input"}`);
}

function build(getKit: () => SolanaAgentKit, submit: boolean): ElizaPluginLike {
  const tools = () => new Map(createSolanaTools(getKit()).map((t) => [t.name, t]));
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
    name: "SOLANA_NETWORK_STATUS",
    description: "Latest Solana slot and network health status.",
    async get() {
      try {
        const kit = getKit();
        const [slot, health] = await Promise.all([kit.data.latestSlot(), kit.data.health()]);
        const status = { slot: slot.data.slot, health: health.data.status };
        return {
          text: boundedApiText(
            `Solana network status: ${JSON.stringify(status)}`,
            PROVIDER_TEXT_MAX,
          ),
          data: { slot: slot.data, health: health.data },
        };
      } catch (error) {
        return { text: toElizaResult({ ok: false, error }).text };
      }
    },
  };
  return {
    name: "criptonlabs-solana",
    description:
      "Solana network data, token data and unsigned transfer preparation by Criptonlabs, and opt-in transfer submission from the configured wallet within its send limits.",
    actions,
    providers: [provider],
  };
}

function lazy(make: () => SolanaAgentKit): () => SolanaAgentKit {
  let kit: SolanaAgentKit | undefined;
  return () => (kit ??= make());
}

/** The payer key, both send variables and the send destinations are present (non-empty) in the environment. */
function sendReadyInEnv(env: NodeJS.ProcessEnv): boolean {
  return [
    env.CRIPTON_SOLANA_PAYER_KEY,
    env.CRIPTON_SOLANA_SEND_MAX,
    env.CRIPTON_SOLANA_SEND_BUDGET,
    env.CRIPTON_SOLANA_SEND_DESTINATIONS,
  ].every((value) => value !== undefined && value !== "");
}

/** A kit's readiness: its send limits and a non-empty send destination list. */
function kitSendReady(kit: SolanaAgentKit): boolean {
  return kit.send.ready() && kit.send.destinations().length > 0;
}

/**
 * A configuration's readiness: a wallet with a key (an external signer never submits),
 * both send limits and a non-empty send destination list.
 */
function configSendReady({ wallet, send }: SolanaKitConfig): boolean {
  if (wallet?.key === undefined || send === undefined) return false;
  const limits = send.max !== undefined && send.budget !== undefined;
  return limits && (send.destinations?.length ?? 0) > 0;
}

/** Whether the plugin lists the submit action, from the kit, the config or the environment when absent. */
function sendReady(kitOrConfig: SolanaAgentKit | SolanaKitConfig | undefined): boolean {
  if (kitOrConfig === undefined) return sendReadyInEnv(process.env);
  if (isKit(kitOrConfig)) return kitSendReady(kitOrConfig);
  return configSendReady(kitOrConfig);
}

export function createCriptonSolanaPlugin(
  kitOrConfig?: SolanaAgentKit | SolanaKitConfig,
): ElizaPluginLike {
  return build(
    lazy(() => resolveKit(kitOrConfig)),
    sendReady(kitOrConfig),
  );
}

/** The default plugin decides the submit action from the environment at module load. */
export const criptonSolanaPlugin: ElizaPluginLike = build(
  lazy(() => resolveKit()),
  sendReadyInEnv(process.env),
);
