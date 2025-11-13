export const LIGHTER_RPC = {
  prod: {
    rest: "https://mainnet.zklighter.elliot.ai",
  },
  test: {
    rest: "https://testnet.zklighter.elliot.ai",
  },
} as const;

export const LIGHTER_DEFAULT_TIMEOUT = 30000;

export type LighterNetwork = "prod" | "test";

export function resolveLighterNetwork(useTestnet: boolean | string | undefined): LighterNetwork {
  if (useTestnet === true || String(useTestnet).toLowerCase() === "true") {
    return "test";
  }
  return "prod";
}

export function getLighterRestBase(useTestnet?: boolean | string) {
  const network = resolveLighterNetwork(useTestnet);
  return LIGHTER_RPC[network].rest;
}
