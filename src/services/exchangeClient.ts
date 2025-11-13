import { createLogger } from "../utils/loggerUtils";
import type { ExchangeClient } from "./exchangeTypes";
import { createGateClient } from "./gateClient";
import { createBinanceClient } from "./binanceClient";

type SupportedExchange = "gate" | "binance";

const logger = createLogger({
  name: "exchange-factory",
  level: "info",
});

let exchangeClientInstance: ExchangeClient | null = null;
let activeExchange: SupportedExchange | null = null;

function resolveExchange(): SupportedExchange {
  const value = (process.env.TRADING_EXCHANGE || "gate").toLowerCase();
  if (value === "binance") {
    return "binance";
  }
  return "gate";
}

export function createExchangeClient(): ExchangeClient {
  if (exchangeClientInstance) {
    return exchangeClientInstance;
  }

  activeExchange = resolveExchange();
  exchangeClientInstance = activeExchange === "binance"
    ? createBinanceClient()
    : createGateClient();

  logger.info(`Exchange client ready: ${activeExchange}`);
  return exchangeClientInstance;
}

export function getActiveExchange(): SupportedExchange {
  if (!activeExchange) {
    activeExchange = resolveExchange();
  }
  return activeExchange;
}

export function resetExchangeClient() {
  exchangeClientInstance = null;
}
