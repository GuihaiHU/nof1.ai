import { createLogger } from "../utils/loggerUtils";
import type { ExchangeClient } from "./exchangeTypes";
import { createGateClient } from "./gateClient";
import { createBinanceClient } from "./binanceClient";
import { createLighterClient } from "./lighterClient";

type SupportedExchange = "gate" | "binance" | "lighter";

const logger = createLogger({
  name: "exchange-factory",
  level: "info",
});

let exchangeClientInstance: ExchangeClient | null = null;
let activeExchange: SupportedExchange | null = null;

function resolveExchange(): SupportedExchange {
  const value = (process.env.TRADING_EXCHANGE || "gate").toLowerCase();
  if (value === "binance") return "binance";
  if (value === "lighter") return "lighter";
  return "gate";
}

export function createExchangeClient(): ExchangeClient {
  if (exchangeClientInstance) {
    return exchangeClientInstance;
  }

  activeExchange = resolveExchange();
  if (activeExchange === "binance") {
    exchangeClientInstance = createBinanceClient();
  } else if (activeExchange === "lighter") {
    exchangeClientInstance = createLighterClient();
  } else {
    exchangeClientInstance = createGateClient();
  }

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
