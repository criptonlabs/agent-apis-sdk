// Local structural types: @elizaos/core 1.7.2 ships extensionless relative re-exports in its
// .d.ts files that NodeNext cannot resolve, so its `Plugin` type is unreachable here.
import { CriptonValidationError, loadPeer } from "@criptonlabs/agent-apis-core";
import { toElizaResult } from "@criptonlabs/agent-apis-core/eliza";
import type { z } from "zod";
import type { SolanaAgentKit, SolanaKitConfig } from "../../index.js";
import { isKit, resolveKit } from "../tools/kit.js";
import { createSolanaTools } from "../tools/registry.js";

export interface ElizaActionResultLike {
  success: boolean;
  text?: string;
  data?: unknown;
}

export interface ElizaActionLike {
  name: string;
  similes?: string[];
  description: string;
  examples?: unknown[][];
  validate(runtime: unknown, message: unknown, state?: unknown): Promise<boolean>;
  handler(
    runtime: unknown,
    message: unknown,
    state?: unknown,
    options?: unknown,
    callback?: unknown,
  ): Promise<ElizaActionResultLike>;
}

export interface ElizaProviderLike {
  name: string;
  description?: string;
  get(
    runtime: unknown,
    message: unknown,
    state?: unknown,
  ): Promise<{ text?: string; values?: Record<string, unknown>; data?: Record<string, unknown> }>;
}

export interface ElizaPluginLike {
  name: string;
  description: string;
  actions: ElizaActionLike[];
  providers: ElizaProviderLike[];
}

interface ElizaRuntimeLike {
  useModel(type: string, params: { prompt: string }): Promise<unknown>;
  composeState(message: unknown): Promise<unknown>;
}

interface ElizaCoreModule {
  ModelType: { OBJECT_SMALL: string };
  composePromptFromState(args: { state: unknown; template: string }): string;
}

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

/** Listed only when the plugin's kit or config has a wallet and both send limits (design D12). */
const SUBMIT_ACTION = {
  name: "SUBMIT_SOLANA_TRANSFER",
  tool: "solana_submit_transfer",
  similes: [],
  description:
    "Sign and send a SOL or SPL token transfer from the configured wallet within the send limits. Every outcome (confirmed, failed, expired, rejected, pending) is a result; pending: do not submit it again unless solana_transaction_expiry, asked with its signature, blockhash and lastValidBlockHeight, answers re_sign.",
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
  runtime: ElizaRuntimeLike,
  message: unknown,
  keys: string[],
  description: string,
): Promise<Record<string, unknown>> {
  const content = contentOf(message);
  const structured = pickFields(content, keys);
  if (Object.keys(structured).length === keys.length) return structured;
  const eliza = await loadPeer<ElizaCoreModule>("@elizaos/core");
  const state = await runtime.composeState(message);
  const template = `Extract the parameters for this request: ${description}\nFields: ${keys.join(", ")}.\nAnswer with a JSON object holding only the fields found in the message.`;
  const text = typeof content.text === "string" ? content.text : "";
  const prompt = `${eliza.composePromptFromState({ state, template })}\n\nMessage:\n${text}`;
  const extracted = await runtime.useModel(eliza.ModelType.OBJECT_SMALL, { prompt });
  const fromModel =
    typeof extracted === "object" && extracted !== null
      ? pickFields(extracted as Record<string, unknown>, keys)
      : {};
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
        const input = await extract(runtime as ElizaRuntimeLike, message, keys, def.description);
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
          text: `Solana network status: ${JSON.stringify(status)}`,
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

/** The payer key and both send variables are present (non-empty) in the environment. */
function sendReadyInEnv(env: NodeJS.ProcessEnv): boolean {
  return [
    env.CRIPTON_SOLANA_PAYER_KEY,
    env.CRIPTON_SOLANA_SEND_MAX,
    env.CRIPTON_SOLANA_SEND_BUDGET,
  ].every((value) => value !== undefined && value !== "");
}

/** Whether the kit or config has a wallet and both send limits; the environment when absent. */
function sendReady(kitOrConfig: SolanaAgentKit | SolanaKitConfig | undefined): boolean {
  if (kitOrConfig === undefined) return sendReadyInEnv(process.env);
  if (isKit(kitOrConfig)) return kitOrConfig.send.ready();
  const { wallet, send } = kitOrConfig;
  return wallet !== undefined && send?.max !== undefined && send.budget !== undefined;
}

export function createCriptonSolanaPlugin(
  kitOrConfig?: SolanaAgentKit | SolanaKitConfig,
): ElizaPluginLike {
  return build(
    lazy(() => resolveKit(kitOrConfig)),
    sendReady(kitOrConfig),
  );
}

/** The default plugin decides the submit action from the environment at module load (Open Question 14). */
export const criptonSolanaPlugin: ElizaPluginLike = build(
  lazy(() => resolveKit()),
  sendReadyInEnv(process.env),
);
