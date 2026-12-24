import {
  assertSecureUrl,
  CriptonValidationError,
  divPow10,
  type PaymentOption,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import {
  createKeyPairSignerFromBytes,
  getAddressDecoder,
  type KeyPairSigner,
  type MessagePartialSigner,
  type TransactionPartialSigner,
} from "@solana/kit";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { Network, PaymentRequired } from "@x402/core/types";
import { toClientSvmSigner } from "@x402/svm";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import {
  PAY_ASSET_DECIMALS,
  SOLANA_CAIP2,
  type SolanaNetworkName,
  type SolanaPayAsset,
} from "../../domain/solana-assets.js";
import { selectSolanaOption } from "../../domain/solana-option.js";
import {
  assertOneWalletSource,
  checkedPartialSigner,
  checkedTransactionVersions,
  DEFAULT_TRANSACTION_VERSIONS,
  guardedTransactionSigner,
  type TransactionVersion,
} from "../signer/external-solana-signer.js";
import { parsePayerKey } from "./payer-key.js";

/** The wallet settings shared by the key and signer forms. */
export interface SolanaWalletCommon {
  network?: SolanaNetworkName;
  asset?: SolanaPayAsset;
  rpcUrl?: string;
}

/**
 * An external Solana Kit partial transaction signer, optionally also a partial message
 * signer. Modifying and sending signers are refused.
 */
export type SolanaExternalSigner =
  | TransactionPartialSigner
  | (TransactionPartialSigner & MessagePartialSigner);

/**
 * A 64-byte secret `key` or an external `signer`, never both; only the signer form may
 * restrict the transaction versions it signs.
 */
export type SolanaPayerConfig = SolanaWalletCommon &
  (
    | { key: string; signer?: never; transactionVersions?: never }
    | {
        signer: SolanaExternalSigner;
        key?: never;
        transactionVersions?: readonly TransactionVersion[];
      }
  );

/** Where the public key starts in a 64-byte Solana secret key. */
const PUBLIC_KEY_OFFSET = 32;

/** The payment signer, derived when first used, its address and the transaction versions it signs. */
interface PaymentSigner {
  address: string;
  signer: () => Promise<TransactionPartialSigner>;
  versions: readonly TransactionVersion[];
}

interface PaymentClients {
  client: x402Client;
  http: x402HTTPClient;
}

async function signerFrom(bytes: Uint8Array): Promise<KeyPairSigner> {
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw new CriptonValidationError("key", "key is not a valid Solana secret key");
  }
}

/**
 * The payment signer: the external signer behind its guard with its checked versions, or the key
 * pair derived when first used with `[0, 1]`. The signer, the key and the
 * versions are checked here, when the payer is created; a key wallet takes no versions.
 */
function paymentSignerOf(cfg: SolanaPayerConfig): PaymentSigner {
  assertOneWalletSource(cfg);
  if (cfg.signer !== undefined) {
    const checked = checkedPartialSigner("wallet.signer", cfg.signer);
    const versions = checkedTransactionVersions(cfg.transactionVersions);
    const guarded = guardedTransactionSigner(checked);
    return { address: checked.address, signer: () => Promise.resolve(guarded), versions };
  }
  const bytes = parsePayerKey(cfg.key, "key");
  return {
    // Read from the public half; `signerFrom` refuses a key whose halves do not match.
    address: getAddressDecoder().decode(bytes, PUBLIC_KEY_OFFSET),
    signer: () => signerFrom(bytes),
    versions: DEFAULT_TRANSACTION_VERSIONS,
  };
}

async function createClients(
  paymentSigner: PaymentSigner,
  caip2: Network,
  rpcUrl: string | undefined,
): Promise<PaymentClients> {
  const signer = await paymentSigner.signer();
  // Explicit client versions, not the library default: the scheme builds the highest version
  // common to the entry's extra.transactionVersions ([0] when absent) and the wallet's versions,
  // and refuses an entry with none in common before signing (x402 exact SVM scheme §1.5; the API's
  // OpenAPI `extra.transactionVersions`).
  const scheme = new ExactSvmScheme(toClientSvmSigner(signer), {
    transactionVersions: paymentSigner.versions,
    ...(rpcUrl !== undefined ? { rpcUrl } : {}),
  });
  // Spend limits belong to the kit core (maxPerCall, sessionBudget): x402Client's own
  // default cap and asset allow-list are disabled so they cannot alter the selected option.
  const client = new x402Client().register(caip2, scheme).setSpendControls(false);
  return { client, http: new x402HTTPClient(client) };
}

/**
 * Signs x402 Solana payments with the wallet key or the guarded external signer; the facilitator
 * submits them, this never sends. `selectOption` holds the option checks (asset, splits, fee
 * payer): `createPaymentHeaders` signs the option it is given.
 */
export function createSolanaPayer(cfg: SolanaPayerConfig): X402Payer {
  const paymentSigner = paymentSignerOf(cfg);
  // An `https:` RPC, or `http:` for a local host only, checked whenever given (so `""` is refused)
  // before anything uses it.
  if (cfg.rpcUrl !== undefined) assertSecureUrl("wallet.rpcUrl", cfg.rpcUrl, "https:");
  const network = cfg.network ?? "mainnet";
  const asset = cfg.asset ?? "USDC";
  let clients: Promise<PaymentClients> | undefined;
  const getClients = () => {
    clients ??= createClients(paymentSigner, SOLANA_CAIP2[network] as Network, cfg.rpcUrl);
    return clients;
  };
  return {
    selectOption: (accepts) => selectSolanaOption(accepts, network, asset, paymentSigner.address),
    decimalAmount: (option) => divPow10(option.amount, PAY_ASSET_DECIMALS[asset]),
    async createPaymentHeaders(paymentRequired: unknown, option: PaymentOption) {
      const { client, http } = await getClients();
      const required = paymentRequired as PaymentRequired;
      const payload = await client.createPaymentPayload({
        ...required,
        accepts: [option as unknown as PaymentRequired["accepts"][number]],
      });
      return http.encodePaymentSignatureHeader(payload);
    },
  };
}
