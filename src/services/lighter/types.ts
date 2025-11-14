export interface LighterOrderBookSummary {
  symbol: string;
  market_id: number;
  status: string;
  taker_fee: string;
  maker_fee: string;
  min_base_amount: string;
  min_quote_amount: string;
  supported_size_decimals: number;
  supported_price_decimals: number;
  supported_quote_decimals: number;
  last_trade_price?: number;
}

export interface LighterOrderBookDetail {
  order_book_details: Array<{
    symbol: string;
    market_id: number;
    status: string;
    taker_fee: string;
    maker_fee: string;
    liquidation_fee: string;
    min_base_amount: string;
    min_quote_amount: string;
    supported_size_decimals: number;
    supported_price_decimals: number;
    supported_quote_decimals: number;
    default_initial_margin_fraction: number;
    min_initial_margin_fraction: number;
    maintenance_margin_fraction: number;
    closeout_margin_fraction: number;
    last_trade_price: number;
    daily_base_token_volume: number;
    daily_quote_token_volume: number;
    daily_price_low: number;
    daily_price_high: number;
    daily_price_change: number;
    open_interest: number;
    best_bid_price?: number;
    best_ask_price?: number;
    best_bid_size?: number;
    best_ask_size?: number;
    order_book?: {
      bids: Array<{ price: number; size: number }>;
      asks: Array<{ price: number; size: number }>;
    };
  }>;
}

export interface LighterOrderBookOrders {
  bids: Array<{ price: string; size: string }>;
  asks: Array<{ price: string; size: string }>;
}

export interface LighterAccountPosition {
  symbol: string;
  market_id: number;
  position: number;
  position_value: string;
  avg_entry_price: string;
  leverage: number;
  sign: number;
  unrealized_pnl: string;
  realized_pnl: string;
  initial_margin_fraction: string;
  maintenance_margin_fraction: string;
}

export interface LighterAccountInfo {
  account_index: number;
  total_asset_value: string;
  available_balance: string;
  available_withdraw_amount: string;
  total_margin_requirement: string;
  positions: LighterAccountPosition[];
}

export interface LighterAccountResponse {
  accounts: LighterAccountInfo[];
}

export interface LighterCandlestick {
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  start_time: number;
  end_time: number;
}

export interface LighterFundingRate {
  direction: string;
  timestamp: number;
  rate: string;
  value: string;
}

export interface LighterInactiveOrder {
  order_id: number;
  client_order_id: string;
  market_id: number;
  symbol: string;
  side: string;
  price: string;
  size: string;
  filled_size?: string;
  status: string;
  created_at: number;
  updated_at: number;
}

export interface LighterActiveOrder {
  order_id: number;
  client_order_id: string;
  market_id: number;
  symbol: string;
  side: string;
  price: string;
  size: string;
  filled_size?: string;
  status: string;
  created_at: number;
  updated_at: number;
}

export interface LighterTrade {
  trade_id: number;
  market_id: number;
  symbol: string;
  price: string;
  size: string;
  side: string;
  timestamp: number;
  ask_account_id: number;
  bid_account_id: number;
  ask_id: number;
  bid_id: number;
  usd_amount?: string;
  is_maker_ask?: boolean;
}
