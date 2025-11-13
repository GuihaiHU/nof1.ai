import Binance from "binance-api-node";
import { createLogger } from "../utils/loggerUtils";
import { RISK_PARAMS } from "../config/riskParams";
import type { ExchangeClient, PlaceOrderParams } from "./exchangeTypes";

type BinanceClientType = ReturnType<typeof Binance>;

interface SymbolInfoCache {
  symbol: string;
  contract: string;
  tickSize: number;
  stepSize: number;
  minQty: number;
  maxQty: number;
  pricePrecision: number;
  quantityPrecision: number;
  raw?: any;
}

const logger = createLogger({
  name: "binance-client",
  level: "info",
});

/**
 * Binance USDT-M Futures client adapter (duck-typed to Gate's surface).
 */
export class BinanceClient implements ExchangeClient {
  private readonly client: BinanceClientType;
  private readonly orderSymbolMap = new Map<string, string>();
  private symbolInfoCache = new Map<string, SymbolInfoCache>();
  private exchangeInfoLoaded = false;

  constructor(apiKey: string, apiSecret: string) {
    const useTestnet = process.env.BINANCE_USE_TESTNET === "true";
    this.client = Binance({
      apiKey,
      apiSecret,
      httpFutures: useTestnet ? "https://testnet.binancefuture.com" : undefined,
      wsFutures: useTestnet ? "wss://stream.binancefuture.com/ws" : undefined,
    });

    logger.info(`使用 Binance ${useTestnet ? "测试网" : "正式网"}`);
  }

  private contractToSymbol(contract: string): string {
    if (!contract) return "";
    return contract.replace("_", "");
  }

  private symbolToContract(symbol: string): string {
    if (!symbol) return "";
    return `${symbol.replace("USDT", "")}_USDT`;
  }

  private async ensureSymbolInfo(symbol: string): Promise<SymbolInfoCache> {
    if (this.symbolInfoCache.has(symbol)) {
      return this.symbolInfoCache.get(symbol)!;
    }

    if (!this.exchangeInfoLoaded) {
      const info = await this.client.futuresExchangeInfo();
      info.symbols.forEach((s: any) => {
        const normalized = this.normalizeSymbolInfo(s);
        this.symbolInfoCache.set(s.symbol, normalized);
      });
      this.exchangeInfoLoaded = true;
    }

    if (!this.symbolInfoCache.has(symbol)) {
      throw new Error(`未找到 ${symbol} 的交易对信息`);
    }

    return this.symbolInfoCache.get(symbol)!;
  }

  private normalizeSymbolInfo(symbolInfo: any): SymbolInfoCache {
    const lotFilter = symbolInfo.filters?.find((f: any) => f.filterType === "LOT_SIZE");
    const priceFilter = symbolInfo.filters?.find((f: any) => f.filterType === "PRICE_FILTER");
    const stepSize = Number.parseFloat(lotFilter?.stepSize || "0.001");
    const minQty = Number.parseFloat(lotFilter?.minQty || "0.001");
    const maxQty = Number.parseFloat(lotFilter?.maxQty || "1000000");
    const tickSize = Number.parseFloat(priceFilter?.tickSize || "0.01");

    const quantityPrecision = this.getPrecision(stepSize);
    const pricePrecision = this.getPrecision(tickSize);

    return {
      symbol: symbolInfo.symbol,
      contract: this.symbolToContract(symbolInfo.symbol),
      tickSize,
      stepSize,
      minQty,
      maxQty,
      pricePrecision,
      quantityPrecision,
      raw: symbolInfo,
    };
  }

  private getPrecision(step: number): number {
    if (!Number.isFinite(step)) {
      return 4;
    }
    const stepStr = step.toString();
    if (!stepStr.includes(".")) {
      return 0;
    }
    return stepStr.split(".")[1].length;
  }

  private toStepValue(value: number, step: number) {
    if (!Number.isFinite(value) || value <= 0) {
      return 0;
    }
    return Math.floor(value / step) * step;
  }

  private qtyToContracts(quantityStr: string, stepSize: number): number {
    const quantity = Number.parseFloat(quantityStr || "0");
    if (!Number.isFinite(quantity) || stepSize <= 0) {
      return 0;
    }
    const rawContracts = quantity / stepSize;
    const sign = Math.sign(rawContracts);
    return sign * Math.round(Math.abs(rawContracts));
  }

  private contractsToQty(contracts: number, stepSize: number): number {
    if (!Number.isFinite(contracts) || stepSize <= 0) {
      return 0;
    }
    return contracts * stepSize;
  }

  private cacheOrderSymbol(orderId: string, symbol: string) {
    if (orderId) {
      this.orderSymbolMap.set(orderId.toString(), symbol);
    }
  }

  private async resolveSymbolForOrder(orderId: string): Promise<string> {
    const cached = this.orderSymbolMap.get(orderId.toString());
    if (cached) {
      return cached;
    }

    const openOrders = await this.client.futuresOpenOrders({});
    const match = openOrders.find((o: any) => o.orderId?.toString() === orderId.toString());

    if (match) {
      this.cacheOrderSymbol(orderId, match.symbol);
      return match.symbol;
    }

    throw new Error(`无法根据订单ID ${orderId} 推断交易对，请提供 contract 信息`);
  }

  private async normalizeOrder(raw: any) {
    const info = await this.ensureSymbolInfo(raw.symbol);
    const totalContracts = this.qtyToContracts(raw.origQty, info.stepSize);
    const executedContracts = this.qtyToContracts(raw.executedQty, info.stepSize);
    const remainingContracts = Math.max(totalContracts - executedContracts, 0);

    return {
      id: raw.orderId,
      contract: info.contract,
      size: totalContracts.toString(),
      left: remainingContracts.toString(),
      price: raw.price,
      fill_price: raw.avgPrice || raw.price,
      status: raw.status?.toLowerCase(),
      reduce_only: raw.reduceOnly,
      type: raw.type,
      tif: raw.timeInForce,
      raw,
      leverage: raw.leverage,
    };
  }

  async getFuturesTicker(contract: string, retries: number = 2) {
    const symbol = this.contractToSymbol(contract);
    let lastError: any;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const [statsResult, markPrices] = await Promise.all([
          this.client.futuresDailyStats({ symbol }),
          this.client.futuresMarkPrice(),
        ]);

        const stats = Array.isArray(statsResult)
          ? statsResult.find((s) => s.symbol === symbol)
          : statsResult;
        const mark = Array.isArray(markPrices)
          ? markPrices.find((m) => m.symbol === symbol)
          : markPrices;

        return {
          contract,
          last: stats?.lastPrice,
          markPrice: mark?.markPrice || stats?.lastPrice,
          volume_24h: stats?.volume,
          change_percentage: stats?.priceChangePercent,
          funding_rate: mark?.lastFundingRate,
        };
      } catch (error) {
        lastError = error;
        if (attempt < retries) {
          logger.warn(`获取 ${contract} 价格失败，重试 ${attempt + 1}/${retries}...`);
          await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
    }

    logger.error(`获取 ${contract} ticker 失败:`, lastError);
    throw lastError;
  }

  async getFuturesCandles(contract: string, interval: string = "5m", limit: number = 100) {
    const symbol = this.contractToSymbol(contract);
    const candles = await this.client.futuresCandles({ symbol, interval: interval as any, limit });
    return candles.map((c: any) => ({
      t: c.openTime,
      v: c.volume,
      c: c.close,
      h: c.high,
      l: c.low,
      o: c.open,
      sum: c.quoteAssetVolume,
    }));
  }

  async getFuturesAccount() {
    const account = await this.client.futuresAccountInfo();
    return {
      ...account,
      total: account.totalWalletBalance,
      available: account.availableBalance,
      unrealisedPnl: account.totalUnrealizedProfit,
    };
  }

  async getPositions() {
    const positions = await this.client.futuresPositionRisk();
    const allowed = new Set(RISK_PARAMS.TRADING_SYMBOLS.map((s) => s.toUpperCase()));

    const normalized = await Promise.all(
      positions.map(async (p: any) => {
        const info = await this.ensureSymbolInfo(p.symbol);
        const contracts = this.qtyToContracts(p.positionAmt, info.stepSize);
        return {
          contract: info.contract,
          size: contracts.toString(),
          baseSize: p.positionAmt,
          entryPrice: p.entryPrice,
          markPrice: p.markPrice,
          leverage: p.leverage,
          unrealisedPnl: p.unRealizedProfit,
          realisedPnl: p.realizedPnL,
          riskLevel: p.marginType,
        };
      })
    );

    return normalized.filter((p: any) =>
      allowed.has(p.contract.replace("_USDT", "").toUpperCase())
    );
  }

  async placeOrder(params: PlaceOrderParams) {
    const symbol = this.contractToSymbol(params.contract);
    const symbolInfo = await this.ensureSymbolInfo(symbol);
    const isMarket = !params.price || params.price === 0;
    const side = params.size >= 0 ? "BUY" : "SELL";
    const absSize = Math.abs(params.size);
    const baseQty = this.contractsToQty(absSize, symbolInfo.stepSize);
    const quantityValue = this.toStepValue(baseQty, symbolInfo.stepSize);

    if (quantityValue <= 0) {
      throw new Error(`下单失败：数量 ${absSize} 小于 ${symbolInfo.stepSize}`);
    }

    const payload: any = {
      symbol,
      side,
      type: isMarket ? "MARKET" : "LIMIT",
      quantity: quantityValue.toFixed(symbolInfo.quantityPrecision),
    };

    if (!isMarket && params.price) {
      const priceValue = this.toStepValue(params.price, symbolInfo.tickSize);
      payload.price = priceValue.toFixed(symbolInfo.pricePrecision);
      payload.timeInForce = (params.tif || "GTC").toUpperCase();
    }

    if (params.reduceOnly !== undefined) {
      payload.reduceOnly = params.reduceOnly;
    }

    if (params.stopLoss || params.takeProfit) {
      logger.warn("当前 Binance 适配器暂不支持附带止损/止盈参数，将忽略 stopLoss/takeProfit");
    }

    const order = await this.client.futuresOrder(payload);
    this.cacheOrderSymbol(order.orderId.toString(), symbol);
    return this.normalizeOrder(order);
  }

  async getOrder(orderId: string) {
    const symbol = await this.resolveSymbolForOrder(orderId);
    const order = await this.client.futuresGetOrder({ symbol, orderId: Number(orderId) });
    return this.normalizeOrder(order);
  }

  async cancelOrder(orderId: string) {
    const symbol = await this.resolveSymbolForOrder(orderId);
    const order = await this.client.futuresCancelOrder({ symbol, orderId: Number(orderId) });
    return this.normalizeOrder(order);
  }

  async getOpenOrders(contract?: string) {
    const params = contract ? { symbol: this.contractToSymbol(contract) } : undefined;
    const orders = await this.client.futuresOpenOrders(params || {});
    return Promise.all(orders.map((o: any) => this.normalizeOrder(o)));
  }

  async setLeverage(contract: string, leverage: number) {
    const symbol = this.contractToSymbol(contract);
    try {
      return await this.client.futuresLeverage({ symbol, leverage });
    } catch (error: any) {
      logger.warn(`设置 ${contract} 杠杆失败: ${error.message}`);
      return null;
    }
  }

  async getFundingRate(contract: string) {
    const symbol = this.contractToSymbol(contract);
    const rates = await this.client.futuresFundingRate({ symbol, limit: 1 });
    const latest = rates[0];
    return {
      ...(latest || {}),
      r: latest?.fundingRate,
    };
  }

  async getContractInfo(contract: string) {
    const symbol = this.contractToSymbol(contract);
    const info = await this.ensureSymbolInfo(symbol);
    return {
      contract,
      symbol,
      tickSize: info.tickSize.toString(),
      orderSizeMin: Math.max(1, Math.round(info.minQty / info.stepSize)),
      orderSizeMax: Math.round(info.maxQty / info.stepSize),
      quantoMultiplier: info.stepSize.toString(),
      raw: info.raw,
    };
  }

  async getAllContracts() {
    if (!this.exchangeInfoLoaded) {
      const fallback = `${(RISK_PARAMS.TRADING_SYMBOLS[0] || "BTC").toUpperCase()}_USDT`;
      await this.ensureSymbolInfo(this.contractToSymbol(fallback));
    }
    return Array.from(this.symbolInfoCache.values()).map((info) => info.raw);
  }

  async getOrderBook(contract: string, limit: number = 10) {
    const symbol = this.contractToSymbol(contract);
    const depth = await this.client.futuresBook({ symbol, limit });
    const formatSide = (side: any[]) =>
      (side || []).map((entry: any[]) => ({
        p: entry[0],
        s: entry[1],
      }));
    return {
      contract,
      bids: formatSide(depth.bids),
      asks: formatSide(depth.asks),
    };
  }

  async getMyTrades(contract?: string, limit: number = 10) {
    if (!contract) {
      logger.warn("Binance 适配器需要指定 contract 才能查询成交记录，返回空数组");
      return [];
    }
    const params: any = { limit, symbol: this.contractToSymbol(contract) };
    return this.client.futuresUserTrades(params);
  }

  async getPositionHistory() {
    logger.warn("Binance 适配器暂不支持 getPositionHistory，返回空数组");
    return [];
  }

  async getSettlementHistory() {
    logger.warn("Binance 适配器暂不支持 getSettlementHistory，返回空数组");
    return [];
  }

  async getOrderHistory(contract?: string, limit: number = 10) {
    if (!contract) {
      logger.warn("Binance 适配器需要指定 contract 才能查询订单历史，返回空数组");
      return [];
    }
    const params: any = { limit, symbol: this.contractToSymbol(contract) };
    const orders = await this.client.futuresAllOrders(params);
    const list = Array.isArray(orders) ? orders : [orders];
    return Promise.all(list.map((o: any) => this.normalizeOrder(o)));
  }
}

let binanceClientInstance: BinanceClient | null = null;

export function createBinanceClient(): BinanceClient {
  if (binanceClientInstance) {
    return binanceClientInstance;
  }

  const apiKey = process.env.BINANCE_API_KEY;
  const apiSecret = process.env.BINANCE_API_SECRET;

  if (!apiKey || !apiSecret) {
    throw new Error("BINANCE_API_KEY 和 BINANCE_API_SECRET 必须在环境变量中设置");
  }

  binanceClientInstance = new BinanceClient(apiKey, apiSecret);
  return binanceClientInstance;
}
