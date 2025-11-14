import axios, { type AxiosInstance, type AxiosRequestConfig } from "axios";
import FormData from "form-data";
import { ProxyAgent } from "proxy-agent";
import { getLighterRestBase, LIGHTER_DEFAULT_TIMEOUT } from "./constants";
import type {
  LighterAccountResponse,
  LighterCandlestick,
  LighterFundingRate,
  LighterActiveOrder,
  LighterTrade,
  LighterInactiveOrder,
  LighterOrderBookDetail,
  LighterOrderBookSummary,
  LighterOrderBookOrders,
} from "./types";
import { logger } from "../../utils/loggerUtils";

export interface LighterRestConfig {
  useTestnet?: boolean | string;
  timeoutMs?: number;
  proxyUrl?: string;
}

export class LighterRestClient {
  private readonly http: AxiosInstance;

  constructor(private readonly config: LighterRestConfig) {
    const proxyUrl =
      config.proxyUrl ||
      process.env.LIGHTER_PROXY_URL ||
      process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.ALL_PROXY ||
      process.env.all_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy;
    logger.info(`使用代理: ${proxyUrl}`)
    const proxyAgent = new ProxyAgent(
      proxyUrl
        ? {
            getProxyForUrl: () => proxyUrl,
          }
        : undefined,
    );

    this.http = axios.create({
      baseURL: getLighterRestBase(config.useTestnet),
      timeout: config.timeoutMs ?? LIGHTER_DEFAULT_TIMEOUT,
      httpAgent: proxyAgent,
      httpsAgent: proxyAgent,
      // proxy: false,
    });
  }

  async getIp() {
    const { data } = await this.http.get('https://api.ipify.org')
    return data
  }

  async getStatus() {
    const { data } = await this.http.get("/");
    return data;
  }

  async getOrderBooks(): Promise<LighterOrderBookSummary[]> {
    const { data } = await this.http.get<{ order_books: LighterOrderBookSummary[] }>("/api/v1/orderBooks");
    return data.order_books;
  }

  async getOrderBookDetails(marketId: number): Promise<LighterOrderBookDetail> {
    const { data } = await this.http.get<LighterOrderBookDetail>("/api/v1/orderBookDetails", {
      params: { market_id: marketId },
    });
    return data;
  }

  async getOrderBookOrders(marketId: number, limit: number = 10): Promise<LighterOrderBookOrders> {
    const { data } = await this.http.get<{ order_book_orders: LighterOrderBookOrders }>("/api/v1/orderBookOrders", {
      params: {
        market_id: marketId,
        depth: limit,
      },
    });
    return data.order_book_orders ?? { bids: [], asks: [] };
  }

  private resolutionToSeconds(resolution: string): number {
    const mapping: Record<string, number> = {
      "1m": 60,
      "5m": 300,
      "15m": 900,
      "30m": 1800,
      "1h": 3600,
      "4h": 14_400,
      "1d": 86_400,
    };
    return mapping[resolution] ?? 60;
  }

  async getCandlesticks(marketId: number, resolution: string, limit: number = 100): Promise<LighterCandlestick[]> {
    const count = Math.max(1, Math.min(limit, 500));
    const intervalSeconds = this.resolutionToSeconds(resolution);
    const end = Math.floor(Date.now() / 1000);
    const start = end - intervalSeconds * count;

    const { data } = await this.http.get<{ candlesticks: LighterCandlestick[] }>("/api/v1/candlesticks", {
      params: {
        market_id: marketId,
        resolution,
        count_back: count,
        start_timestamp: start,
        end_timestamp: end,
      },
    });
    return data.candlesticks ?? [];
  }

  async getAccount(accountIndex: number): Promise<LighterAccountResponse> {
    const { data } = await this.http.get<LighterAccountResponse>("/api/v1/account", {
      params: { by: "index", value: accountIndex },
    });
    return data;
  }

  async getFundingRates(marketId: number, limit: number = 1, resolution: "1h" | "1d" = "1h"): Promise<LighterFundingRate[]> {
    const count = Math.max(1, Math.min(limit, 200));
    const intervalSeconds = resolution === "1d" ? 86_400 : 3600;
    const end = Math.floor(Date.now() / 1000);
    const start = end - intervalSeconds * count;

    const { data } = await this.http.get<{ fundings: LighterFundingRate[] }>("/api/v1/fundings", {
      params: {
        market_id: marketId,
        resolution,
        count_back: count,
        start_timestamp: start,
        end_timestamp: end,
      },
    });
    return data.fundings ?? [];
  }

  async getInactiveOrders(accountIndex: number, params?: Record<string, string | number>): Promise<LighterInactiveOrder[]> {
    const query = {
      account_index: accountIndex,
      ...(params ?? {}),
    };
    const { data } = await this.http.get<{ orders: LighterInactiveOrder[] }>("/api/v1/accountInactiveOrders", {
      params: query,
    });
    return data.orders ?? [];
  }

  async sendTx(txType: number, txInfo: string): Promise<any> {
    const form = new FormData();
    form.append("tx_type", txType.toString());
    form.append("tx_info", txInfo);

    const config: AxiosRequestConfig = {
      headers: {
        ...form.getHeaders(),
        'Content-Type': 'multipart/form-data'
      }
    };

    const { data } = await this.http.post("/api/v1/sendTx", form, config);
    return data;
  }

  async getActiveOrders(accountIndex: number, params?: Record<string, string | number>): Promise<LighterActiveOrder[]> {
    const query = {
      account_index: accountIndex,
      ...(params ?? {}),
    };
    const { data } = await this.http.get<{ orders: LighterActiveOrder[] }>("/api/v1/accountActiveOrders", {
      params: query,
      headers: {
        authorization: params ? params.auth : ''
      }
    });
    return data.orders ?? [];
  }

  async getTrades(params: Record<string, string | number>, headers?: Record<string, string>): Promise<LighterTrade[]> {
    const { data } = await this.http.get<{ trades: LighterTrade[] }>("/api/v1/trades", {
      params,
      headers,
    });
    return data.trades ?? [];
  }
}
