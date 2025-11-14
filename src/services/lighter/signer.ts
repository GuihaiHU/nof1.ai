import * as fs from "fs";
import koffi from "koffi";

type KoffiFunction = any;
import * as os from "os";
import * as path from "path";

interface LighterSignerLibrary {
  CreateClient: KoffiFunction;
  SignCreateOrder: KoffiFunction;
  SignCancelOrder: KoffiFunction;
  SignWithdraw: KoffiFunction;
  SignUpdateLeverage: KoffiFunction;
  CreateAuthToken: KoffiFunction;
  SwitchAPIKey: KoffiFunction;
  GetCurrentAPIKey: KoffiFunction;
}

export interface LighterSignerConfig {
  restEndpoint: string;
  privateKey: string;
  apiKeyIndex: number;
  accountIndex: number;
}

const PLATFORM_MAP: Record<string, Record<string, string>> = {
  linux: { x64: "signer-amd64.so", arm64: "signer-arm64.so" },
  darwin: { x64: "signer-amd64.dylib", arm64: "signer-arm64.dylib" },
  win32: { x64: "signer-amd64.dll", arm64: "signer-arm64.dll" },
};

const SIGNER_SEARCH_PATHS = [
  path.resolve(process.cwd(), "exAccount/lighter/client/sign"),
  path.resolve(process.cwd(), "src/services/lighter/sign"),
];

function resolveLibraryPath(): string {
  const arch = os.arch();
  const platform = os.platform();
  const fileMap = PLATFORM_MAP[platform];

  if (!fileMap) {
    throw new Error(`Unsupported platform for Lighter signer: ${platform}`);
  }

  const filename = fileMap[arch];
  if (!filename) {
    throw new Error(`Unsupported architecture for Lighter signer: ${platform} ${arch}`);
  }

  for (const base of SIGNER_SEARCH_PATHS) {
    const candidate = path.join(base, filename);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Unable to locate Lighter signer library (${filename}). Please copy it into ${SIGNER_SEARCH_PATHS.join(" or ")}`);
}

function toCString(value: any): string | undefined {
  if (!value) return undefined;
  if (typeof value === "string") return value.replace(/\0+$/, "");
  if (Buffer.isBuffer(value)) return value.toString("utf8").replace(/\0+$/, "");
  return undefined;
}

function createSignerLib(): LighterSignerLibrary {
  const libPath = resolveLibraryPath();
  const lib = koffi.load(libPath);
  const SignResponse = koffi.struct("SignResponse", {
    str: "char*",
    err: "char*",
  });

  return {
    CreateClient: lib.func("CreateClient", "string", ["string", "string", "int", "int", "int64"]),
    SignCreateOrder: lib.func("SignCreateOrder", SignResponse, ["int", "int64", "int64", "int", "int", "int", "int", "int", "int", "int64", "int64"]),
    SignCancelOrder: lib.func("SignCancelOrder", SignResponse, ["int", "int64", "int64"]),
    SignWithdraw: lib.func("SignWithdraw", SignResponse, ["int64", "int64"]),
    SignUpdateLeverage: lib.func("SignUpdateLeverage", SignResponse, ["int", "int", "int", "int64"]),
    CreateAuthToken: lib.func("CreateAuthToken", SignResponse, ["int64"]),
    SwitchAPIKey: lib.func("SwitchAPIKey", "string", ["int", "int64"]),
    GetCurrentAPIKey: lib.func("GetCurrentAPIKey", "string", []),
  };
}

export class LighterSigner {
  static readonly ORDER_TYPE_LIMIT = 0;
  static readonly ORDER_TYPE_MARKET = 1;
  static readonly ORDER_TYPE_STOP_LOSS = 2;
  static readonly ORDER_TYPE_STOP_LOSS_LIMIT = 3;
  static readonly ORDER_TYPE_TAKE_PROFIT = 4;
  static readonly ORDER_TYPE_TAKE_PROFIT_LIMIT = 5;

  static readonly ORDER_TIME_IN_FORCE_IOC = 0;
  static readonly ORDER_TIME_IN_FORCE_GTC = 1;

  static readonly TX_TYPE_CREATE_ORDER = 14;
  static readonly TX_TYPE_CANCEL_ORDER = 15;
  static readonly TX_TYPE_UPDATE_LEVERAGE = 20;

  static readonly NIL_TRIGGER_PRICE = 0;
  static readonly DEFAULT_ORDER_EXPIRY = -1;

  static readonly DEFAULT_10_MIN_AUTH_EXPIRY = -1;

  static readonly MINUTE = 60;

  private readonly signer: LighterSignerLibrary;
  private destroyed = false;
  private readonly privateKey: string;
  private readonly chainId: number;

  constructor(private readonly config: LighterSignerConfig) {
    this.signer = createSignerLib();
    this.chainId = config.restEndpoint.includes("mainnet") ? 304 : 300;
    this.privateKey = config.privateKey.startsWith("0x") ? config.privateKey.slice(2) : config.privateKey;
    this.createClient();
  }

  private createClient() {
    const err = this.signer.CreateClient(
      this.config.restEndpoint,
      this.privateKey,
      this.chainId,
      this.config.apiKeyIndex,
      this.config.accountIndex,
    );
    if (err) {
      throw new Error(`Lighter signer init failed: ${err}`);
    }
  }

  private ensureActive() {
    if (this.destroyed) {
      throw new Error("LighterSigner instance has been destroyed");
    }
  }

  private unwrap(result: any): string {
    if (!result) {
      throw new Error("Empty signer response");
    }

    if (typeof result === "object" && result !== null) {
      const str = toCString(result.str);
      const err = toCString(result.err);
      if (err && !str) {
        throw new Error(err);
      }
      if (str) {
        return this.unwrap(str);
      }
      throw new Error("Invalid signer struct: missing payload");
    }

    const text = String(result).trim();
    if (text.startsWith("{")) {
      const payload = JSON.parse(text);
      if (payload.err) {
        throw new Error(payload.err);
      }
      return text;
    }
    return text;
  }

  async switchApiKey(): Promise<void> {
    const res = this.signer.SwitchAPIKey(this.config.apiKeyIndex, this.config.accountIndex);
    if (res) {
      throw new Error(res);
    }
  }

  signCreateOrder(
    marketIndex: number,
    clientOrderIndex: number,
    baseAmount: number,
    price: number,
    isAsk: boolean,
    orderType: number,
    timeInForce: number,
    reduceOnly: boolean,
    triggerPrice: number,
    orderExpiry: number,
    nonce: number = -1,
  ): string {
    this.ensureActive();
    const raw = this.signer.SignCreateOrder(
      marketIndex,
      clientOrderIndex,
      baseAmount,
      price,
      isAsk ? 1 : 0,
      orderType,
      timeInForce,
      reduceOnly ? 1 : 0,
      triggerPrice,
      orderExpiry,
      nonce,
    );
    return this.unwrap(raw);
  }

  signCancelOrder(marketIndex: number, orderIndex: number, nonce: number = -1): string {
    this.ensureActive();
    const raw = this.signer.SignCancelOrder(marketIndex, orderIndex, nonce);
    return this.unwrap(raw);
  }

  signUpdateLeverage(marketIndex: number, fraction: number, marginMode: number, nonce: number = -1): string {
    this.ensureActive();
    const raw = this.signer.SignUpdateLeverage(marketIndex, fraction, marginMode, nonce);
    return this.unwrap(raw);
  }

  signWithdraw(usdcAmount: number, nonce: number = -1): string {
    this.ensureActive();
    const raw = this.signer.SignWithdraw(usdcAmount, nonce);
    return this.unwrap(raw);
  }

  createAuthToken(deadlineSeconds: number= LighterSigner.DEFAULT_10_MIN_AUTH_EXPIRY): string {
    this.ensureActive();
    if (deadlineSeconds === LighterSigner.DEFAULT_10_MIN_AUTH_EXPIRY) {
      deadlineSeconds = Math.floor(Date.now() / 1000) + 10 * LighterSigner.MINUTE;
    }
    const res = this.signer.CreateAuthToken(deadlineSeconds);
    return this.unwrap(res);
  }

  destroy() {
    this.destroyed = true;
  }
}
