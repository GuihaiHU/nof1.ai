import "dotenv/config";
import { describe, expect, it, jest } from "@jest/globals";
import { createLighterClient } from "../src/services/lighterClient";

const REQUIRED_ENV = ["LIGHTER_PRIVATE_KEY", "LIGHTER_API_KEY_INDEX", "LIGHTER_ACCOUNT_INDEX"] as const;
const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key]);
const describeCase = missingEnv.length > 0 ? describe.skip : describe;

const symbol = (process.env.LIGHTER_E2E_SYMBOL || "BTC").toUpperCase();
const contract = `${symbol}`;

jest.setTimeout(Number(process.env.LIGHTER_E2E_TIMEOUT || 90_000));

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describeCase("Lighter client", () => {
  it("performs end-to-end order lifecycle", async () => {
    const side = (process.env.LIGHTER_E2E_SIDE || "buy").toLowerCase() === "sell" ? "sell" : "buy";
    const waitMs = Number.parseInt(process.env.LIGHTER_E2E_WAIT_MS || "3000", 10);
    const priceOffset = Number.parseFloat(process.env.LIGHTER_E2E_PRICE_OFFSET || "0.05");

    const client = createLighterClient();

    const account = await client.getFuturesAccount();
    console.log(`Lighter account: ${JSON.stringify(account)}`);
    expect(account).toBeTruthy();

    const positions = await client.getPositions();
    console.log(`Lighter positions: ${JSON.stringify(positions)}`);
    expect(Array.isArray(positions)).toBe(true);

    const ticker = await client.getFuturesTicker(contract);
    console.log(`Lighter ticker: ${JSON.stringify(ticker)}`);
    expect(Number.parseFloat(ticker.last || "0")).toBeGreaterThan(0);

    const candles = await client.getFuturesCandles(contract, "5m", 20);
    console.log(`Lighter candles: ${JSON.stringify(candles)}`);
    expect(candles.length).toBeGreaterThan(0);

    const funding = await client.getFundingRate(contract);
    console.log(`Lighter funding: ${JSON.stringify(funding)}`);
    expect(funding).toHaveProperty("r");

    const contractInfo = await client.getContractInfo(contract);
    console.log(`Lighter contract info: ${JSON.stringify(contractInfo)}`)
    const minSize = Number(contractInfo.orderSizeMin || 0.001);
    const desiredSize = Number.parseFloat(process.env.LIGHTER_E2E_SIZE || "") || minSize;

    const lastPrice = Number.parseFloat(ticker.last || "0");
    expect(lastPrice).toBeGreaterThan(0);
    const limitPrice = side === "buy" ? lastPrice * (1 - priceOffset) : lastPrice * (1 + priceOffset);

    const order = await client.placeOrder({
      contract,
      size: side === "buy" ? desiredSize : -desiredSize,
      price: limitPrice,
    });
    console.log(`Lighter order: ${JSON.stringify(order)}`);
    expect(order).toHaveProperty("id");

    await sleep(waitMs);
    await client.cancelOrder(order.id);

    const openOrders = await client.getOpenOrders(contract);
    const stillOpen = openOrders.find((o: any) => o.id === order.id || o.clientOrderId?.toString() === order.clientOrderId?.toString());
    expect(stillOpen).toBeUndefined();
  });
});
