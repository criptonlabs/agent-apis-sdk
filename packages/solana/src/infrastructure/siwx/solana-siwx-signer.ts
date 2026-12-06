import {
  CriptonValidationError,
  loadPeer,
  type PeerImporter,
  type SiwxChallenge,
  type SiwxSigner,
} from "@criptonlabs/agent-apis-core";
import {
  createKeyPairSignerFromBytes,
  createSignableMessage,
  type MessagePartialSigner,
} from "@solana/kit";
import { SOLANA_CAIP2, type SolanaNetworkName } from "../../domain/solana-assets.js";
import { checkedMessageSigner, guardedMessageSigner } from "../signer/external-solana-signer.js";
import { parsePayerKey } from "../x402/payer-key.js";

/** The official x402 Sign-In-With-X client library (optional peer `@x402/extensions`). */
const SIWX_LIBRARY = "@x402/extensions/sign-in-with-x";

/**
 * Imports from this module, so the bare specifier resolves from the Solana package, which declares
 * the peer; the core does not, and a strict install would not let the core see it.
 */
const solanaImporter: PeerImporter = (specifier) => import(specifier);

/** The wallet `key` or an external partial message `signer`, never both. */
export type SolanaSiwxSignerConfig = {
  network?: SolanaNetworkName;
  /** Test seam for the optional peer. */
  importer?: PeerImporter;
} & ({ key: string; signer?: never } | { signer: MessagePartialSigner; key?: never });

/** One chain's challenge as the library signs it: the challenge info with the Solana `siws` scheme. */
interface SiwsInfo extends Omit<SiwxChallenge, "chainId" | "type" | "signatureScheme"> {
  chainId: string;
  type: "ed25519";
  signatureScheme: "siws";
}

/** The SIWX proof the library builds; only passed back to the library to encode it. */
type SiwxProof = object;

/** The signer shape `@x402/extensions` declares for Solana Kit signers. */
interface SiwxKitSigner {
  address: string;
  signMessages(
    messages: Array<{ content: Uint8Array; signatures: Record<string, unknown> }>,
  ): Promise<Array<Record<string, Uint8Array>>>;
}

/** The members of `@x402/extensions/sign-in-with-x` this signer uses. */
interface SiwxLibrary {
  createSIWxPayload(info: SiwsInfo, signer: SiwxKitSigner, requestUrl: string): Promise<SiwxProof>;
  encodeSIWxHeader(payload: SiwxProof): string;
}

/** The message signer, derived when first used. */
type MessageSigner = () => Promise<MessagePartialSigner>;

async function signerFrom(bytes: Uint8Array): Promise<MessagePartialSigner> {
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw new CriptonValidationError("key", "key is not a valid Solana secret key");
  }
}

/**
 * The external signer behind its guard, built from the signer and its address read
 * once, or the key pair derived when first used; the signer's address and the key are checked here,
 * when the SIWX signer is created.
 */
function siwxMessageSignerOf(config: SolanaSiwxSignerConfig): MessageSigner {
  if (config.signer !== undefined) {
    const guarded = guardedMessageSigner(checkedMessageSigner("wallet.signer", config.signer));
    return () => Promise.resolve(guarded);
  }
  const bytes = parsePayerKey(config.key, "key");
  return () => signerFrom(bytes);
}

/**
 * A Kit message signer in the shape the SIWX library declares; a partial signer returns only its
 * own signatures, so each message is passed as its content.
 */
function siwxKitSigner(signer: MessagePartialSigner): SiwxKitSigner {
  return {
    address: signer.address,
    async signMessages(messages) {
      const signable = messages.map((message) => createSignableMessage(message.content));
      return [...(await signer.signMessages(signable))];
    },
  };
}

/**
 * The wallet's SIWX signer: Ed25519 `siws` proofs for the chain of its network,
 * signed locally with the wallet key or by the guarded external signer. The SIWX library is loaded
 * on the first proof, never before, and the proof carries the wallet address and signature only,
 * never the key.
 */
export function createSolanaSiwxSigner(config: SolanaSiwxSignerConfig): SiwxSigner {
  const messageSigner = siwxMessageSignerOf(config);
  const chainId = SOLANA_CAIP2[config.network ?? "mainnet"];
  return {
    chainId,
    async proofHeader(challenge, requestUrl) {
      const library = await loadPeer<SiwxLibrary>(SIWX_LIBRARY, config.importer ?? solanaImporter);
      const signer = siwxKitSigner(await messageSigner());
      const info: SiwsInfo = {
        ...challenge,
        chainId,
        type: "ed25519",
        signatureScheme: "siws",
      };
      return library.encodeSIWxHeader(await library.createSIWxPayload(info, signer, requestUrl));
    },
  };
}
