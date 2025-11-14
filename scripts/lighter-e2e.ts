import "dotenv/config";
import { createLighterClient } from "../src/services/lighterClient";

const REQUIRED_ENV = ["LIGHTER_PRIVATE_KEY", "LIGHTER_API_KEY_INDEX", "LIGHTER_ACCOUNT_INDEX", "LIGHTER_PROXY_URL"] as const;

function assertEnv() {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log("🚀 Starting Lighter E2E script...")
  assertEnv();

  const symbol = (process.env.LIGHTER_E2E_SYMBOL || "BTC").toUpperCase();
  const contract = `${symbol}_USDT`;
  const side = (process.env.LIGHTER_E2E_SIDE || "buy").toLowerCase() === "sell" ? "sell" : "buy";
  const priceOffset = Number.parseFloat(process.env.LIGHTER_E2E_PRICE_OFFSET || "0.02");
  const waitMs = Number.parseInt(process.env.LIGHTER_E2E_WAIT_MS || "3000", 10);

  const client = createLighterClient();

  console.log(`\n🔐 Account index: ${process.env.LIGHTER_ACCOUNT_INDEX} (network=${process.env.LIGHTER_USE_TESTNET === "true" ? "testnet" : "mainnet"})`);
  const account = await client.getFuturesAccount();
  console.log("💰 Account:", account);

  const positions = await client.getPositions();
  console.log("📊 Positions:", positions);

  const ticker = await client.getFuturesTicker(contract);
  console.log("📈 Ticker:", ticker);

  const lastPrice = Number.parseFloat(ticker.last || "0");
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) {
    throw new Error(`Invalid last price for ${contract}: ${ticker.last}`);
  }

  const contractInfo = await client.getContractInfo(contract);
  const minSize = Number(contractInfo.orderSizeMin || 0.001);
  const size = Number.parseFloat(process.env.LIGHTER_E2E_SIZE || "") || minSize;

  const limitPrice = side === "buy" ? lastPrice * (1 - priceOffset) : lastPrice * (1 + priceOffset);
  console.log(`\n🧪 Placing ${side.toUpperCase()} order: ${size} ${symbol} @ ${limitPrice.toFixed(4)} (${(priceOffset * 100).toFixed(2)}% from last)`);

  const order = await client.placeOrder({
    contract,
    size: side === "buy" ? size : -size,
    price: limitPrice,
  });
  console.log("📝 Order response:", order);

  console.log(`⏳ Waiting ${waitMs}ms before cancel...`);
  await sleep(waitMs);

  console.log("🛑 Cancel order");
  await client.cancelOrder(order.id);

  const openOrders = await client.getOpenOrders(contract);
  const stillOpen = openOrders.find((o: any) => o.id === order.id || o.clientOrderId?.toString() === order.clientOrderId?.toString());
  console.log("📃 Open orders after cancel:", openOrders);

  if (stillOpen) {
    console.warn("⚠️ Order still open, please cancel manually.");
  } else {
    console.log("✅ Order successfully cancelled.");
  }
}

main().catch((error) => {
  console.error("❌ Lighter E2E script failed:", error);
  process.exit(1);
});
