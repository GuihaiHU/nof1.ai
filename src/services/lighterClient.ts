import { createLogger } from "../utils/loggerUtils";
import { RISK_PARAMS } from "../config/riskParams";
import type { ExchangeClient, PlaceOrderParams } from "./exchangeTypes";
import { LighterRestClient } from "./lighter/restClient";
import { getLighterRestBase, resolveLighterNetwork } from "./lighter/constants";
import { LighterSigner } from "./lighter/signer";
import type { LighterOrderBookSummary, LighterActiveOrder, LighterInactiveOrder, LighterTrade } from "./lighter/types";

interface MarketMetadata {
  id: number;
  symbol: string;
  status: string;
  takerFee: number;
  makerFee: number;
  minBaseAmount: number;
  minQuoteAmount: number;
  sizeDecimals: number;
  priceDecimals: number;
  quoteDecimals: number;
  lastPrice?: number;
}

interface LighterClientOptions {
  privateKey: string;
  apiKeyIndex: number;
  accountIndex: number;
  useTestnet?: boolean | string;
  accountName?: string;
  proxyUrl?: string;
}

const logger = createLogger({
  name: "lighter-client",
  level: "info",
});

export class LighterClient implements ExchangeClient {
  private readonly rest: LighterRestClient;
  private readonly signer: LighterSigner;
  private readonly markets = new Map<string, MarketMetadata>();
  private readonly symbolToMarketId = new Map<string, number>();
  private readonly marketIdToSymbol = new Map<number, string>();
  private readonly accountIndex: number;
  private readonly useTestnet?: boolean | string;

  constructor(private readonly options: LighterClientOptions) {
    this.accountIndex = options.accountIndex;
    this.useTestnet = options.useTestnet;

    this.rest = new LighterRestClient({
      useTestnet: options.useTestnet,
      proxyUrl: options.proxyUrl,
    });
    this.signer = new LighterSigner({
      restEndpoint: getLighterRestBase(options.useTestnet),
      privateKey: options.privateKey,
      apiKeyIndex: options.apiKeyIndex,
      accountIndex: options.accountIndex,
    });

    logger.info(
      `Lighter client initialized (${resolveLighterNetwork(options.useTestnet)} / account ${options.accountIndex})`,
    );
  }

  private normalizeSymbol(contractOrSymbol: string): string {
    if (!contractOrSymbol) return contractOrSymbol;
    return contractOrSymbol.replace(/_(USDT|USDC)$/i, "").toUpperCase();
  }

  private toContract(symbol: string): string {
    return symbol.toUpperCase();
  }

  private async ensureMarkets(): Promise<void> {
    if (this.markets.size > 0) return;
    const summaries = await this.rest.getOrderBooks();
    summaries.forEach((summary) => {
      const symbol = summary.symbol.toUpperCase();
      const meta: MarketMetadata = {
        id: summary.market_id,
        symbol,
        status: summary.status,
        takerFee: Number.parseFloat(summary.taker_fee),
        makerFee: Number.parseFloat(summary.maker_fee),
        minBaseAmount: Number.parseFloat(summary.min_base_amount),
        minQuoteAmount: Number.parseFloat(summary.min_quote_amount),
        sizeDecimals: summary.supported_size_decimals,
        priceDecimals: summary.supported_price_decimals,
        quoteDecimals: summary.supported_quote_decimals,
        // lastPrice: summary.last_trade_price,
      };
      this.markets.set(symbol, meta);
      this.symbolToMarketId.set(symbol, summary.market_id);
      this.marketIdToSymbol.set(summary.market_id, symbol);
    });
  }

  private getSymbolByMarketId(marketId: number): string {
    const symbol = this.marketIdToSymbol.get(marketId);
    if (!symbol) {
      throw new Error(`Unknown Lighter market id ${marketId}`);
    }
    return symbol;
  }

  private async getMarket(symbol: string): Promise<MarketMetadata> {
    const normalized = this.normalizeSymbol(symbol);
    await this.ensureMarkets();
    const market = this.markets.get(normalized);
    if (!market) {
      throw new Error(`Lighter does not support symbol ${symbol}`);
    }
    return market;
  }

  private scaleAmount(amount: number, decimals: number): number {
    const scaled = Math.round(amount * 10 ** decimals);
    if (!Number.isFinite(scaled)) {
      throw new Error("Invalid amount");
    }
    return scaled;
  }

  private scalePrice(price: number, decimals: number): number {
    const scaled = Math.round(price * 10 ** decimals);
    if (!Number.isFinite(scaled)) {
      throw new Error("Invalid price");
    }
    return scaled;
  }

  private async fetchTickerDetail(symbol: string) {
    const market = await this.getMarket(symbol);
    const details = await this.rest.getOrderBookDetails(market.id);
    const detail = details.order_book_details?.[0];
    if (!detail) {
      throw new Error(`Unable to fetch ticker for ${symbol}`);
    }
    return { market, detail };
  }

  private chooseResolution(interval: string | undefined): string {
    if (!interval) return "1m";
    // ⚠️ Lighter 官方目前不支持 3m 分辨率，最近的可用粒度是 1m 或 5m
    const allowed = new Set(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);
    if (allowed.has(interval)) {
      return interval;
    }
    if (interval.endsWith("m")) {
      const minutes = Number.parseInt(interval, 10);
      if (minutes <= 1) return "1m";
      if (minutes <= 5) return "5m";
      if (minutes <= 15) return "15m";
      return "30m";
    }
    if (interval.endsWith("h")) {
      const hours = Number.parseInt(interval, 10);
      if (hours <= 1) return "1h";
      if (hours <= 4) return "4h";
      return "1d";
    }
    return "1m";
  }

  async getFuturesTicker(contract: string): Promise<any> {
    const symbol = this.normalizeSymbol(contract);
    const { detail } = await this.fetchTickerDetail(symbol);
    const ticker = detail;
    return {
      contract: this.toContract(symbol),
      last: ticker.last_trade_price?.toString(),
      markPrice: ticker.last_trade_price?.toString(),
      volume_24h: ticker.daily_quote_token_volume?.toString(),
      change_percentage: ticker.daily_price_change?.toString(),
    };
  }

  async getFuturesCandles(contract: string, interval: string = "5m", limit: number = 100): Promise<any[]> {
    const symbol = this.normalizeSymbol(contract);
    const market = await this.getMarket(symbol);
    const resolution = this.chooseResolution(interval);
    const candles = await this.rest.getCandlesticks(market.id, resolution, limit);
    return candles.map((c) => ({
      t: c.end_time,
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
      v: c.volume,
    }));
  }

  async getFuturesAccount(): Promise<any> {
    const response = await this.rest.getAccount(this.accountIndex);
    // console.log(JSON.stringify(response))
    const account = response.accounts?.[0];
    if (!account) {
      throw new Error(`No Lighter account found for index ${this.accountIndex}`);
    }
    const total = Number.parseFloat(account.total_asset_value || "0");
    const available = Number.parseFloat(account.available_balance || "0");
    const unrealisedPnl = account.positions?.reduce((acc, pos) => acc + Number.parseFloat(pos.unrealized_pnl || "0"), 0) ?? 0;

    return {
      total: total.toString(),
      available: available.toString(),
      unrealisedPnl: unrealisedPnl.toString(),
    };
  }

  async getPositions(): Promise<any[]> {
    const response = await this.rest.getAccount(this.accountIndex);
    const account = response.accounts?.[0];
    if (!account || !account.positions) return [];
    const allowed = new Set(RISK_PARAMS.TRADING_SYMBOLS.map((s) => s.toUpperCase()));
    return account.positions
      .filter((pos) => allowed.has(pos.symbol.toUpperCase()))
      .map((pos) => ({
        contract: this.toContract(pos.symbol.toUpperCase()),
        size: pos.position.toString(),
        entryPrice: pos.avg_entry_price,
        markPrice: pos.avg_entry_price,
        leverage: pos.leverage,
        unrealisedPnl: pos.unrealized_pnl,
        realisedPnl: pos.realized_pnl,
      }));
  }

  private deriveClientOrderId(): number {
    const timestamp = Math.ceil(Date.now() / 100);
    const random = Math.floor(Math.random() * 10000);
    return Number(`${timestamp}${random}`.slice(0, 15));
  }

  private normalizeOrderRecord(order: LighterActiveOrder | LighterInactiveOrder, status: "open" | "closed") {
    const symbol = (order.symbol || this.getSymbolByMarketId(order.market_id)).toUpperCase();
    const contract = this.toContract(symbol);
    return {
      id: `${order.market_id}:${order.client_order_id}`,
      clientOrderId: order.client_order_id,
      contract,
      symbol,
      side: order.side,
      status,
      price: Number.parseFloat(order.price || "0"),
      size: Number.parseFloat(order.size || "0"),
      filledSize: Number.parseFloat(order.filled_size || "0"),
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      info: order,
    };
  }

  private normalizeTradeRecord(trade: LighterTrade) {
    const symbol = (trade.symbol || this.getSymbolByMarketId(trade.market_id)).toUpperCase();
    const contract = this.toContract(symbol);
    const side = trade.side?.toLowerCase() === "sell" ? "sell" : "buy";
    return {
      id: trade.trade_id,
      contract,
      symbol,
      price: Number.parseFloat(trade.price || "0"),
      size: Number.parseFloat(trade.size || "0"),
      side,
      timestamp: trade.timestamp,
      maker: trade.is_maker_ask,
      info: trade,
    };
  }

  async placeOrder(params: PlaceOrderParams): Promise<any> {
    // const ip = await this.rest.getIp();
    // console.log(`!!!!! IP: ${ip}`)
    const symbol = this.normalizeSymbol(params.contract);
    const market = await this.getMarket(symbol);
    const absSize = Math.abs(params.size);
    if (absSize < market.minBaseAmount) {
      throw new Error(
        `Order size ${absSize} is below Lighter minimum ${market.minBaseAmount} for ${symbol}`,
      );
    }

    const priceProvided = params.price && params.price > 0;
    const isAsk = params.size < 0;
    let priceToUse = params.price ?? 0;
    if (!priceProvided) {
      const { detail } = await this.fetchTickerDetail(symbol);
      const last = detail.last_trade_price || 0;
      if (!last) {
        throw new Error("Unable to derive market price for Lighter market order");
      }
      const adjustment = last * 0.01;
      priceToUse = isAsk ? last * 0.99 : last * 1.01;
      priceToUse = priceToUse || last + (isAsk ? -adjustment : adjustment);
    }

    const orderType = priceProvided ? LighterSigner.ORDER_TYPE_LIMIT : LighterSigner.ORDER_TYPE_MARKET;
    const tif = priceProvided ? LighterSigner.ORDER_TIME_IN_FORCE_GTC : LighterSigner.ORDER_TIME_IN_FORCE_IOC;
    const baseAmount = this.scaleAmount(absSize, market.sizeDecimals);
    const price = this.scalePrice(priceToUse, market.priceDecimals);
    const trigger = LighterSigner.NIL_TRIGGER_PRICE;
    const orderExpiry = LighterSigner.DEFAULT_ORDER_EXPIRY;
    const clientOrderId = this.deriveClientOrderId();

    await this.signer.switchApiKey();
    const txInfo = this.signer.signCreateOrder(
      market.id,
      clientOrderId,
      baseAmount,
      price,
      isAsk,
      orderType,
      tif,
      params.reduceOnly ?? false,
      trigger,
      orderExpiry,
    );
    let txResult: any;
    try {
     txResult = await this.rest.sendTx(LighterSigner.TX_TYPE_CREATE_ORDER, txInfo);
    } catch (e) {
      console.log('error:', JSON.stringify(txResult))
    }

      console.log('ok:', JSON.stringify(txResult))
    const orderKey = `${market.id}:${clientOrderId}`;
    return {
      id: orderKey,
      clientOrderId,
      tx: txResult,
    };
  }

  async getOrder(orderId: string): Promise<any> {
    const [marketPart, clientPart] = orderId.split(":");
    if (!clientPart) {
      throw new Error("Lighter order id must be <marketId>:<clientOrderId>");
    }
    const targetClientId = clientPart;
    const symbol = this.getSymbolByMarketId(Number.parseInt(marketPart, 10));
    const openOrders = await this.getOpenOrders(symbol);
    const match = openOrders.find(
      (order) => order.id === orderId || order.clientOrderId?.toString() === targetClientId,
    );
    if (match) {
      return match;
    }
    const history = await this.getOrderHistory();
    return history.find((order: any) => order.id === orderId || order.clientOrderId?.toString() === targetClientId) ?? null;
  }

  async cancelOrder(orderId: string): Promise<any> {
    const [marketPart, orderPart] = orderId.split(":");
    if (!orderPart) {
      throw new Error("Lighter cancelOrder expects id in format 'marketId:clientOrderId'");
    }
    const marketId = Number.parseInt(marketPart, 10);
    const orderIndex = Number.parseInt(orderPart, 10);
    await this.signer.switchApiKey();
    const txInfo = this.signer.signCancelOrder(marketId, orderIndex);
    return this.rest.sendTx(LighterSigner.TX_TYPE_CANCEL_ORDER, txInfo);
  }

  async getOpenOrders(contract: string): Promise<any[]> {
    await this.ensureMarkets();
    const params: Record<string, string | number> = {};
    const auth = this.signer.createAuthToken();
    params.auth = auth;
    const market = await this.getMarket(contract);
    params.market_id = market.id;
    params.account_index = this.accountIndex;
    const orders = await this.rest.getActiveOrders(this.accountIndex, params);
    return orders.map((o) => this.normalizeOrderRecord(o, "open"));
  }

  async setLeverage(contract: string, leverage: number): Promise<any> {
    const symbol = this.normalizeSymbol(contract);
    const market = await this.getMarket(symbol);
    await this.signer.switchApiKey();
    const fraction = Math.floor(10_000 / Math.max(1, leverage));
    const txInfo = this.signer.signUpdateLeverage(market.id, fraction, 0);
    return this.rest.sendTx(LighterSigner.TX_TYPE_UPDATE_LEVERAGE, txInfo);
  }

  async getFundingRate(contract: string): Promise<any> {
    const symbol = this.normalizeSymbol(contract);
    const market = await this.getMarket(symbol);
    const rates = await this.rest.getFundingRates(market.id, 1, "1h");
    const latest = rates[0];
    if (!latest) {
      return { r: "0" };
    }
    return {
      ...latest,
      r: latest.rate ?? "0",
    };
  }

  async getContractInfo(contract: string): Promise<any> {
    const market = await this.getMarket(contract);
    return {
      contract: this.toContract(market.symbol),
      symbol: market.symbol,
      orderSizeMin: market.minBaseAmount,
      // orderSizeMax: Number.POSITIVE_INFINITY,
      tickSize: (1 / 10 ** market.priceDecimals).toString(),
      quantoMultiplier: (1 / 10 ** market.sizeDecimals).toString(),
      sizeDecimals: market.sizeDecimals,
      priceDecimals: market.priceDecimals,
      takerFee: market.takerFee,
      makerFee: market.makerFee,
    };
  }

  async getAllContracts(): Promise<LighterOrderBookSummary[]> {
    await this.ensureMarkets();
    return Array.from(this.markets.values()).map((market) => ({
      symbol: market.symbol,
      market_id: market.id,
      taker_fee: market.takerFee.toString(),
      maker_fee: market.makerFee.toString(),
      min_base_amount: market.minBaseAmount.toString(),
      min_quote_amount: market.minQuoteAmount.toString(),
      supported_size_decimals: market.sizeDecimals,
      supported_price_decimals: market.priceDecimals,
      supported_quote_decimals: market.quoteDecimals,
      status: market.status,
      last_trade_price: market.lastPrice,
    }));
  }

  async getOrderBook(contract: string, limit: number = 10): Promise<any> {
    const symbol = this.normalizeSymbol(contract);
    const market = await this.getMarket(symbol);
    const orders = await this.rest.getOrderBookOrders(market.id, limit);
    return {
      contract: this.toContract(symbol),
      bids: (orders.bids ?? []).slice(0, limit).map((b) => ({
        p: Number.parseFloat(b.price),
        s: Number.parseFloat(b.size),
      })),
      asks: (orders.asks ?? []).slice(0, limit).map((a) => ({
        p: Number.parseFloat(a.price),
        s: Number.parseFloat(a.size),
      })),
    };
  }

  async getMyTrades(contract?: string, limit: number = 20): Promise<any[]> {
    const params: Record<string, string | number> = {
      account_index: this.accountIndex,
      limit,
      sort_by: "timestamp",
    };
    if (contract) {
      const market = await this.getMarket(contract);
      params.market_id = market.id;
    }
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const auth = this.signer.createAuthToken(deadline);
    const trades = await this.rest.getTrades(
      {
        ...params,
        auth,
      },
      {
        authorization: auth,
      },
    );
    return trades.map((trade) => this.normalizeTradeRecord(trade));
  }

  async getPositionHistory(): Promise<any[]> {
    throw new Error("Lighter client does not support position history API");
  }

  async getSettlementHistory(): Promise<any[]> {
    throw new Error("Lighter client does not support settlement history API");
  }

  async getOrderHistory(contract?: string, limit: number = 10): Promise<any[]> {
    const params: Record<string, string | number> = { limit };
    if (contract) {
      const symbol = this.normalizeSymbol(contract);
      const market = await this.getMarket(symbol);
      params.market_id = market.id;
    }
    const orders = await this.rest.getInactiveOrders(this.accountIndex, params);
    return orders.map((order) => this.normalizeOrderRecord(order, "closed"));
  }
}

let lighterClientInstance: LighterClient | null = null;

export function createLighterClient(): LighterClient {
  if (lighterClientInstance) {
    return lighterClientInstance;
  }

  const privateKey = process.env.LIGHTER_PRIVATE_KEY;
  const apiKeyIndex = Number(process.env.LIGHTER_API_KEY_INDEX);
  const accountIndex = Number(process.env.LIGHTER_ACCOUNT_INDEX);

  if (!privateKey || Number.isNaN(apiKeyIndex) || Number.isNaN(accountIndex)) {
    throw new Error(
      "LIGHTER_PRIVATE_KEY, LIGHTER_API_KEY_INDEX, and LIGHTER_ACCOUNT_INDEX must be configured in the environment",
    );
  }
  lighterClientInstance = new LighterClient({
    privateKey,
    apiKeyIndex,
    accountIndex,
    useTestnet: process.env.LIGHTER_USE_TESTNET,
    accountName: process.env.LIGHTER_ACCOUNT_NAME,
    proxyUrl: process.env.LIGHTER_PROXY_URL,
  });
  console.log("🚀 Lighter client initialized:", lighterClientInstance);
  return lighterClientInstance;
}
