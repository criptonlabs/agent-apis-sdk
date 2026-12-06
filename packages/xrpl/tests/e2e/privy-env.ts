// Environment of the gated Privy runners. Every value comes
// from `CRIPTON_E2E_PRIVY_*`; a missing variable is reported by name, never a value.

const APP_ID = "CRIPTON_E2E_PRIVY_APP_ID";
const APP_SECRET = "CRIPTON_E2E_PRIVY_APP_SECRET";
const AUTHORIZATION_KEY = "CRIPTON_E2E_PRIVY_AUTHORIZATION_KEY";
const XRPL_WALLET_ID = "CRIPTON_E2E_PRIVY_XRPL_WALLET_ID";

const REQUIRED = [APP_ID, APP_SECRET, XRPL_WALLET_ID] as const;

/** The Privy credentials of the XRPL suite; the authorization key is `undefined` when unset. */
export interface PrivyXrplEnv {
  appId: string;
  appSecret: string;
  walletId: string;
  authorizationKey: string | undefined;
}

export type PrivyXrplEnvResult =
  | { kind: "ready"; env: PrivyXrplEnv }
  | { kind: "skip"; reason: string };

function valueOf(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

/** The credentials, or one skip reason that names the missing variables (names only). */
export function readPrivyXrplEnv(): PrivyXrplEnvResult {
  const missing = REQUIRED.filter((name) => valueOf(name) === undefined);
  if (missing.length > 0) {
    return { kind: "skip", reason: `Privy cases skipped, missing ${missing.join(", ")}` };
  }
  return {
    kind: "ready",
    env: {
      appId: valueOf(APP_ID) as string,
      appSecret: valueOf(APP_SECRET) as string,
      walletId: valueOf(XRPL_WALLET_ID) as string,
      authorizationKey: valueOf(AUTHORIZATION_KEY),
    },
  };
}
