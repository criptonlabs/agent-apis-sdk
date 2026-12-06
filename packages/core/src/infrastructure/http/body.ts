import { CriptonResponseError } from "../../domain/errors.js";

/** The largest API response body the client reads: 1 MiB. */
export const MAX_RESPONSE_BYTES = 1_048_576;

function tooLarge(): CriptonResponseError {
  return new CriptonResponseError("Response body exceeds 1 MiB");
}

function declaredTooLarge(response: Response): boolean {
  const declared = response.headers.get("content-length");
  return declared !== null && Number(declared) > MAX_RESPONSE_BYTES;
}

/** Reads the stream to its end, counting bytes; cancels it and raises once past the limit. */
async function readBounded(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let total = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    total += chunk.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    parts.push(decoder.decode(chunk.value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join("");
}

/**
 * The body of a response as text, at most `MAX_RESPONSE_BYTES`: a larger declared
 * `Content-Length` is refused without reading, and a body that grows past the limit is cancelled.
 * Both raise `CriptonResponseError`. A response without a body reads as `""`.
 */
export async function readBodyText(response: Response): Promise<string> {
  const { body } = response;
  if (declaredTooLarge(response)) {
    await body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (body === null) return "";
  return readBounded(body.getReader());
}
