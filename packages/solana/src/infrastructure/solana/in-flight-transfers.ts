import type { InFlightTransfersPort } from "../../application/ports.js";
import { sameTransfer, type InFlightTransfer } from "../../domain/submission.js";

/** The Solana submissions of this process between their blockhash and their outcome (8.1 F2). */
const inFlight = new Set<InFlightTransfer>();

/**
 * The process-wide registry of submissions in flight, shared by every kit of the process as the
 * XRPL account lines are; distinct transfers never wait on it.
 */
export const IN_FLIGHT_TRANSFERS: InFlightTransfersPort = {
  claim: (transfer) => {
    for (const other of inFlight) {
      if (sameTransfer(other, transfer)) return false;
    }
    inFlight.add(transfer);
    return true;
  },
  clear: (transfer) => {
    inFlight.delete(transfer);
  },
};
