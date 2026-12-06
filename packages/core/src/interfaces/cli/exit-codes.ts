import type { SubmissionStatus } from "../../application/submission.js";
import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonProblemError,
  CriptonRefusalError,
  CriptonResponseError,
  CriptonValidationError,
} from "../../domain/errors.js";

export function exitCodeFor(error: unknown): 1 | 2 | 3 | 4 | 5 {
  if (error instanceof CriptonValidationError) return 2;
  if (error instanceof CriptonPaymentError || error instanceof CriptonRefusalError) return 3;
  if (error instanceof CriptonProblemError || error instanceof CriptonResponseError) return 4;
  if (error instanceof CriptonNetworkError) return 5;
  return 1;
}

const SUBMISSION_EXIT_CODES: Readonly<Record<SubmissionStatus, 0 | 3 | 5>> = {
  confirmed: 0,
  failed: 3,
  expired: 3,
  rejected: 3,
  pending: 5,
};

/** 0 `confirmed`; 3 `failed`, `expired` and `rejected` (nothing delivered); 5 `pending` (unknown). */
export function submissionExitCode(status: SubmissionStatus): 0 | 3 | 5 {
  return SUBMISSION_EXIT_CODES[status];
}
