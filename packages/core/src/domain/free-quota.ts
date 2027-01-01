/** What the API says about the daily free quota when it is spent. */
export interface FreeQuota {
  /** Free requests per period. */
  requests: number;
  /** The period, for example `day`. */
  per: string;
  /** When the quota is renewed: the API's ISO 8601 text. */
  resetsAt: string;
}
