import crypto from 'crypto';

export type ExchangeId = 'binance' | 'bybit';
export type MarketType = 'futures' | 'spot';

export interface RawLevel {
  price: number;
  size: number;
}

export interface ExchangeBookPayload {
  exchange: ExchangeId;
  market: MarketType;
  pair: string;
  quote: 'USDT';
  bids: RawLevel[];
  asks: RawLevel[];
  timestamp: number;
  latencyMs: number;
  error?: string;
}

export interface TickerEntry {
  exchange: ExchangeId;
  symbol: string;
  baseAsset: string;
  lastPrice: number;
  bidPrice: number;
  askPrice: number;
  volume24hUsd: number;
  priceChange24hPct: number;
  high24h: number;
  low24h: number;
  fundingRatePct?: number;
  timestamp: number;
}

export interface TradeFlowStats {
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  buyCount: number;
  sellCount: number;
  tradesPerMin: number;
  buySharePct: number; // 0..100
  sampleWindowSec: number;
  updatedAt: number;
}

export interface SymbolLotRule {
  stepSize: number;
  minQty: number;
  minNotionalUsd: number;
  qtyPrecision: number;
  tickSize?: number;
  maxLeverage?: number;
  maxMktOrderQty?: number;
  maxOrderQty?: number;
}

const FETCH_TIMEOUT_MS = 4500;
const LEVERAGE_CACHE_TTL_MS = 10 * 60 * 1000;
const leverageCache = new Map<string, { leverage: number; setAt: number }>();

function readEnvSecret(name: string): string {
  const raw = process.env[name];
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export type BybitEnv = 'demo' | 'testnet' | 'mainnet';

export function getApiEnvStatus() {
  const binanceKeyPresent = Boolean(readEnvSecret('BINANCE_API_KEY'));
  const binanceSecretPresent = Boolean(readEnvSecret('BINANCE_API_SECRET'));
  const bybitKeyPresent = Boolean(readEnvSecret('BYBIT_API_KEY'));
  const bybitSecretPresent = Boolean(readEnvSecret('BYBIT_API_SECRET'));
  const rawEnv = readEnvSecret('BYBIT_ENV').toLowerCase();
  const useTestnet = (readEnvSecret('TRADING_USE_TESTNET') || 'true').toLowerCase() !== 'false';
  const bybitEnv: BybitEnv =
    rawEnv === 'mainnet' || rawEnv === 'live'
      ? 'mainnet'
      : rawEnv === 'testnet'
      ? 'testnet'
      : rawEnv === 'demo'
      ? 'demo'
      : useTestnet
      ? 'testnet'
      : 'demo';
  return {
    binanceConfigured: binanceKeyPresent && binanceSecretPresent,
    bybitConfigured: bybitKeyPresent && bybitSecretPresent,
    binanceKeyPresent,
    binanceSecretPresent,
    bybitKeyPresent,
    bybitSecretPresent,
    useTestnet,
    bybitEnv,
  };
}

function getBinancePrivateBase(market: MarketType, useTestnet: boolean): string {
  if (market === 'futures') {
    return useTestnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
  }
  return useTestnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
}

export function getBybitEnvBase(env: BybitEnv): string {
  if (env === 'demo') return 'https://api-demo.bybit.com';
  if (env === 'testnet') return 'https://api-testnet.bybit.com';
  return 'https://api.bybit.com';
}

function getBybitPrivateBase(useTestnet: boolean, bybitEnv?: BybitEnv): string {
  if (bybitEnv) return getBybitEnvBase(bybitEnv);
  return useTestnet ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
}

export type ExchangeErrorCategory =
  | 'balance'
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'min_order'
  | 'position'
  | 'leverage'
  | 'symbol'
  | 'network'
  | 'slippage_guard'
  | 'other';

export interface TranslatedExchangeError {
  message: string;
  hint: string;
  category: ExchangeErrorCategory;
  code?: string | number;
  raw?: string;
}

class ExchangeApiError extends Error {
  public code?: string | number;
  constructor(message: string, code?: string | number) {
    super(message);
    this.name = 'ExchangeApiError';
    this.code = code;
  }
}

export function translateExchangeError(
  exchange: ExchangeId,
  input: unknown,
  explicitCode?: string | number
): TranslatedExchangeError {
  const exName = exchange === 'bybit' ? 'Bybit' : 'Binance';
  const raw =
    input instanceof Error
      ? input.name === 'AbortError'
        ? 'TIMEOUT'
        : input.message || 'Unknown error'
      : String(input ?? 'Unknown error');
  const code =
    explicitCode !== undefined
      ? explicitCode
      : input instanceof ExchangeApiError
      ? input.code
      : undefined;
  const codeStr = code !== undefined ? String(code) : '';
  const m = raw.toLowerCase();

  // Timeout / network issues
  if (
    raw === 'TIMEOUT' ||
    m.includes('abort') ||
    m.includes('timeout') ||
    m.includes('fetch failed') ||
    m.includes('econnreset') ||
    m.includes('enotfound') ||
    m.includes('network') ||
    m.includes('socket')
  ) {
    return {
      category: 'network',
      code,
      raw,
      message: `Нет ответа от сервера ${exName} (таймаут или сбой связи).`,
      hint: `Временная проблема сети или перегрузка ${exName}. По этой монете бот сделает паузу и повторит попытку сам. Если ошибка повторяется часто — проверьте доступность биржи.`,
    };
  }

  // Timestamp sync
  if (
    codeStr === '10002' ||
    codeStr === '-1021' ||
    m.includes('timestamp') ||
    m.includes('recv_window') ||
    m.includes('recvwindow')
  ) {
    return {
      category: 'network',
      code,
      raw,
      message: `Рассинхронизация времени запроса с ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Время сервера немного разошлось со временем ${exName}. Обычно проходит само на следующей попытке после короткой паузы.`,
    };
  }

  // Balance / margin insufficient
  if (
    ['110004', '110007', '110012', '110014', '110044', '110045', '170131', '170130', '-2019'].includes(codeStr) ||
    m.includes('ab not enough') ||
    m.includes('not enough for new order') ||
    m.includes('not enough') ||
    m.includes('order cost') ||
    m.includes('insufficient balance') ||
    m.includes('insufficient available') ||
    m.includes('insufficient margin') ||
    m.includes('margin is insufficient') ||
    m.includes('wallet balance is insufficient') ||
    m.includes('account has insufficient balance') ||
    m.includes('available balance is insufficient') ||
    m.includes('insufficient equity')
  ) {
    return {
      category: 'balance',
      code,
      raw,
      message: `Недостаточно свободных средств на ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `1) Пополните или переведите средства на Единый торговый аккаунт на ${exName}. 2) Уменьшите сумму сделки в настройках бота. 3) Для фьючерсов можно увеличить плечо или закрыть часть открытых сделок, чтобы освободить залог.`,
    };
  }

  // Cross/isolated margin conflict or open position prevents setting change
  if (['110020', '110026', '110075'].includes(codeStr)) {
    return {
      category: 'balance',
      code,
      raw,
      message: `Недостаточно залога или конфликт режима маржи на ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Проверьте свободный баланс на ${exName} и убедитесь, что выбранный режим маржи (перекрёстная или изолированная) позволяет открыть сделку с текущей суммой и плечом.`,
    };
  }

  if (['110051', '110079'].includes(codeStr)) {
    return {
      category: 'other',
      code,
      raw,
      message: `Нельзя изменить настройки по монете, пока открыта сделка${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Дождитесь закрытия текущей позиции или снимите активные ордера по этой монете на ${exName}.`,
    };
  }

  // Rate limit
  if (
    ['10006', '10018', '429', '-1003', '-1015'].includes(codeStr) ||
    m.includes('too many visits') ||
    m.includes('too many requests') ||
    m.includes('rate limit') ||
    m.includes('http 429')
  ) {
    return {
      category: 'rate_limit',
      code,
      raw,
      message: `Слишком частые запросы к ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Биржа временно ограничила частоту запросов. По этой монете сделана пауза 10–45 секунд, остальные продолжают работать.`,
    };
  }

  // Auth / invalid API keys
  if (
    ['10003', '10004', '-1022', '-2014'].includes(codeStr) ||
    m.includes('invalid api-key') ||
    m.includes('api key is invalid') ||
    m.includes('error sign') ||
    m.includes('signature for this request') ||
    m.includes('invalid api key') ||
    m.includes('api-key format invalid')
  ) {
    return {
      category: 'auth',
      code,
      raw,
      message: `Неверный ключ доступа к ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Проверьте правильность ключа и секретного ключа в настройках сервера. Убедитесь, что не перепутаны тестовый и основной режимы, при необходимости перевыпустите ключ на ${exName}.`,
    };
  }

  // Permissions / IP / region restriction
  if (
    ['10005', '10010', '10024', '10027', '110100', '30063', '30086', '-2015'].includes(codeStr) ||
    m.includes('permission denied') ||
    m.includes('no permission') ||
    m.includes('unmatched ip') ||
    m.includes('restricted') ||
    m.includes('trading banned') ||
    m.includes('compliance') ||
    m.includes('forbidden') ||
    m.includes('blocked')
  ) {
    const isIp = codeStr === '10010' || m.includes('unmatched ip');
    return {
      category: 'permission',
      code,
      raw,
      message: isIp
        ? `Адрес сервера не разрешён для ключа ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`
        : `Нет прав на торговлю или ограничение пары на ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: isIp
        ? `Зайдите в настройки ключа на ${exName} и добавьте адрес сервера в список разрешённых (или снимите ограничение по адресу).`
        : `В настройках ключа на ${exName} включите право торговли и открытия сделок. Также проверьте, что включён Единый торговый аккаунт и торговля этой монетой разрешена для вашего профиля.`,
    };
  }

  // Position mode / hedge vs one-way / reduceOnly / already closed
  if (
    ['110017', '-2022'].includes(codeStr) ||
    m.includes('position is zero') ||
    m.includes('current position is zero') ||
    m.includes('reduce-only') ||
    m.includes('reduceonly') ||
    m.includes('position size is zero') ||
    m.includes('no position')
  ) {
    return {
      category: 'position',
      code,
      raw,
      message: `Позиция уже закрыта или отсутствует на ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Сделка могла закрыться вручную на бирже, по стопу или ликвидации. Если она ещё отображается в списке, нажмите «Снять» или обновите баланс.`,
    };
  }

  if (
    ['110025', '-4061'].includes(codeStr) ||
    m.includes('position idx not match') ||
    m.includes('position side does not match') ||
    m.includes('position mode')
  ) {
    return {
      category: 'position',
      code,
      raw,
      message: `Несовпадение режима позиции на ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `На ${exName} включён режим хеджирования. Откройте настройки фьючерсов на бирже и переключите режим позиции на односторонний.`,
    };
  }

  // Min/max order / qty / lot / step / precision
  if (
    m.includes('maxmktorderqty') ||
    m.includes('max order qty') ||
    m.includes('max_mkt_order_qty') ||
    m.includes('exceeds maximum') ||
    m.includes('exceeds max') ||
    m.includes('qty exceeds') ||
    m.includes('too large')
  ) {
    return {
      category: 'leverage',
      code,
      raw,
      message: `Объём сделки превышает максимальный лимит одного рыночного ордера на ${exName}.`,
      hint: `Уменьшите «Первый вход $» или плечо в разделе «Стратегия», либо выберите более ликвидную монету. (${raw})`,
    };
  }

  if (
    [
      '110016',
      '110029',
      '110094',
      '170124',
      '170132',
      '170133',
      '170135',
      '170136',
      '170137',
      '170140',
      '170193',
      '170194',
      '170210',
      '-4164',
      '-1111',
      '-1013',
    ].includes(codeStr) ||
    m.includes('min order') ||
    m.includes('lower limit') ||
    m.includes('notional') ||
    m.includes('lot_size') ||
    m.includes('invalid qty') ||
    m.includes('qty invalid') ||
    m.includes('qty step') ||
    m.includes('integer multiple') ||
    m.includes('qty is too small') ||
    m.includes('qty is less') ||
    m.includes('order value') ||
    m.includes('minimum') ||
    m.includes('amount too')
  ) {
    const isStepOrQty =
      m.includes('qty invalid') ||
      m.includes('invalid qty') ||
      m.includes('qty step') ||
      m.includes('integer multiple');
    return {
      category: 'min_order',
      code,
      raw,
      message: isStepOrQty
        ? `Некорректный шаг или размер лота для этой монеты на ${exName}.`
        : `Объём сделки меньше минимума биржи ${exName}.`,
      hint: isStepOrQty
        ? `Бот обновил правила лота для этой монеты. Убедитесь, что итоговый объём (вход × плечо) не меньше минимального ордера биржи ($5+) и попробуйте снова. (${raw})`
        : `Увеличьте «Первый вход $» или плечо в настройках стратегии, чтобы итоговый объём (вход × плечо) был выше минимального лота этой монеты. (${raw})`,
    };
  }

  // Leverage / max position / risk limit
  if (
    ['110009', '110010', '110013', '110043', '-2027', '-4005'].includes(codeStr) ||
    m.includes('risk limit') ||
    m.includes('max position') ||
    m.includes('exceeded the maximum') ||
    m.includes('leverage') ||
    m.includes('exceed')
  ) {
    return {
      category: 'leverage',
      code,
      raw,
      message: `Превышен лимит позиции или плеча на ${exName}.`,
      hint: `Для этой монеты максимальное плечо или размер сделки меньше заданного. Уменьшите плечо или сумму входа в разделе «Стратегия». (${raw})`,
    };
  }

  // Price spike / out of range
  if (
    m.includes('price is higher') ||
    m.includes('price is lower') ||
    m.includes('out of range') ||
    m.includes('limit price')
  ) {
    return {
      category: 'other',
      code,
      raw,
      message: `Цена резко ушла за допустимый диапазон ${exName} в момент отправки ордера.`,
      hint: `Подождите пару секунд, пока волатильность чуть стабилизируется, и повторите запуск. (${raw})`,
    };
  }

  // Symbol unavailable / delisted
  if (
    ['10029', '-1121'].includes(codeStr) ||
    m.includes('invalid symbol') ||
    m.includes('symbol not') ||
    m.includes('delisted') ||
    m.includes('not supported') ||
    m.includes('market is closed') ||
    m.includes('maintenance')
  ) {
    return {
      category: 'symbol',
      code,
      raw,
      message: `Монета сейчас недоступна для торговли на ${exName}.`,
      hint: `Пара может быть на паузе, снята с торгов или недоступна на выбранном рынке. (${raw})`,
    };
  }

  // Order parameter fallback — always include exact exchange reason so nothing is ever hidden
  if (['10001', '110001', '110003', '110015', '110035', '110040', '110072', '110073', '110093'].includes(codeStr)) {
    const cleanRaw = raw && raw !== `HTTP ${codeStr}` ? raw : 'не указана';
    return {
      category: 'other',
      code,
      raw,
      message: `Биржа ${exName} отклонила заявку: ${cleanRaw}`,
      hint: `Проверьте свободную маржу на счёте, размер первого входа, плечо и односторонний режим позиции на ${exName}.`,
    };
  }

  // Exchange server internal error
  if (
    ['10016', '500', '502', '503', '504'].includes(codeStr) ||
    m.includes('server error') ||
    m.includes('internal error') ||
    m.includes('http 50')
  ) {
    return {
      category: 'network',
      code,
      raw,
      message: `Временный сбой на сервере ${exName}${codeStr ? ` (код ${codeStr})` : ''}.`,
      hint: `Проблема на стороне самой биржи. Бот сделал паузу по этой монете и повторит запрос автоматически.`,
    };
  }

  return {
    category: 'other',
    code,
    raw,
    message: `Биржа ${exName} отклонила операцию по этой монете${codeStr ? ` (код ${codeStr})` : ''}.`,
    hint: `Проверьте свободный баланс, односторонний режим позиции, минимальный лот монеты и права ключа на ${exName}. Бот сделал паузу только по этой монете, остальные продолжают работать.`,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ErosTrading/3.0',
        ...(options.headers ?? {}),
      },
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-json error body
    }
    if (!res.ok) {
      const body = json as { code?: number; retCode?: number; msg?: string; retMsg?: string } | null;
      const msg = body?.msg || body?.retMsg || `HTTP ${res.status}`;
      const code = body?.code ?? body?.retCode ?? res.status;
      throw new ExchangeApiError(msg, code);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function parseLevels(rows: unknown, maxDepth: number): RawLevel[] {
  if (!Array.isArray(rows)) return [];
  const parsed: RawLevel[] = [];
  for (let i = 0; i < rows.length && parsed.length < maxDepth; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = Number(row[0]);
    const size = Number(row[1]);
    if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
      parsed.push({ price, size });
    }
  }
  return parsed;
}

export async function fetchOrderBook(
  exchange: ExchangeId,
  baseSymbol: string,
  depth: number,
  market: MarketType
): Promise<ExchangeBookPayload> {
  const startedAt = Date.now();
  const apiPair = `${baseSymbol}USDT`;
  const pair = `${baseSymbol}/USDT`;

  try {
    let bids: RawLevel[] = [];
    let asks: RawLevel[] = [];

    if (exchange === 'binance') {
      const apiLimit = depth <= 20 ? 20 : 50;
      const url =
        market === 'futures'
          ? `https://fapi.binance.com/fapi/v1/depth?symbol=${apiPair}&limit=${apiLimit}`
          : `https://data-api.binance.vision/api/v3/depth?symbol=${apiPair}&limit=${apiLimit}`;
      const data = (await fetchJsonWithTimeout(url)) as {
        bids?: unknown[];
        asks?: unknown[];
      };
      bids = parseLevels(data?.bids, depth);
      asks = parseLevels(data?.asks, depth);
    } else {
      const category = market === 'futures' ? 'linear' : 'spot';
      const url = `https://api.bybit.com/v5/market/orderbook?category=${category}&symbol=${apiPair}&limit=${depth}`;
      const data = (await fetchJsonWithTimeout(url)) as {
        retCode?: number;
        retMsg?: string;
        result?: { b?: unknown[]; a?: unknown[] };
      };
      if (data?.retCode !== 0) {
        throw new Error(data?.retMsg || 'Пара недоступна');
      }
      bids = parseLevels(data?.result?.b, depth);
      asks = parseLevels(data?.result?.a, depth);
    }

    bids.sort((a, b) => b.price - a.price);
    asks.sort((a, b) => a.price - b.price);
    if (!bids.length && !asks.length) {
      throw new Error('Пустой стакан');
    }

    return {
      exchange,
      market,
      pair,
      quote: 'USDT',
      bids,
      asks,
      timestamp: Date.now(),
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      exchange,
      market,
      pair,
      quote: 'USDT',
      bids: [],
      asks: [],
      timestamp: Date.now(),
      latencyMs: Date.now() - startedAt,
      error:
        err instanceof Error
          ? err.name === 'AbortError'
            ? 'Таймаут ответа'
            : err.message
          : 'Ошибка связи',
    };
  }
}

export async function fetchExchangeTickers(
  exchange: ExchangeId,
  market: MarketType
): Promise<TickerEntry[]> {
  const now = Date.now();
  if (exchange === 'binance') {
    const url =
      market === 'futures'
        ? 'https://fapi.binance.com/fapi/v1/ticker/24hr'
        : 'https://data-api.binance.vision/api/v3/ticker/24hr';
    const rows = (await fetchJsonWithTimeout(url)) as Array<{
      symbol?: string;
      lastPrice?: string;
      bidPrice?: string;
      askPrice?: string;
      quoteVolume?: string;
      priceChangePercent?: string;
      highPrice?: string;
      lowPrice?: string;
    }>;
    if (!Array.isArray(rows)) return [];
    const out: TickerEntry[] = [];
    for (const r of rows) {
      const sym = String(r.symbol ?? '');
      if (!sym.endsWith('USDT') || sym.includes('_')) continue;
      const baseAsset = sym.slice(0, -4);
      const lastPrice = Number(r.lastPrice);
      const volume24hUsd = Number(r.quoteVolume);
      if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(volume24hUsd)) {
        continue;
      }
      out.push({
        exchange: 'binance',
        symbol: sym,
        baseAsset,
        lastPrice,
        bidPrice: Number(r.bidPrice) || lastPrice,
        askPrice: Number(r.askPrice) || lastPrice,
        volume24hUsd,
        priceChange24hPct: Number(r.priceChangePercent) || 0,
        high24h: Number(r.highPrice) || lastPrice,
        low24h: Number(r.lowPrice) || lastPrice,
        timestamp: now,
      });
    }
    return out;
  }

  // Bybit V5
  const category = market === 'futures' ? 'linear' : 'spot';
  const url = `https://api.bybit.com/v5/market/tickers?category=${category}`;
  const data = (await fetchJsonWithTimeout(url)) as {
    retCode?: number;
    result?: {
      list?: Array<{
        symbol?: string;
        lastPrice?: string;
        bid1Price?: string;
        ask1Price?: string;
        turnover24h?: string;
        price24hPcnt?: string;
        highPrice24h?: string;
        lowPrice24h?: string;
        fundingRate?: string;
      }>;
    };
  };
  const list = data?.result?.list;
  if (!Array.isArray(list)) return [];
  const out: TickerEntry[] = [];
  for (const r of list) {
    const sym = String(r.symbol ?? '');
    if (!sym.endsWith('USDT') || sym.includes('-')) continue;
    const baseAsset = sym.slice(0, -4);
    const lastPrice = Number(r.lastPrice);
    const volume24hUsd = Number(r.turnover24h);
    if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(volume24hUsd)) {
      continue;
    }
    out.push({
      exchange: 'bybit',
      symbol: sym,
      baseAsset,
      lastPrice,
      bidPrice: Number(r.bid1Price) || lastPrice,
      askPrice: Number(r.ask1Price) || lastPrice,
      volume24hUsd,
      priceChange24hPct: (Number(r.price24hPcnt) || 0) * 100,
      high24h: Number(r.highPrice24h) || lastPrice,
      low24h: Number(r.lowPrice24h) || lastPrice,
      fundingRatePct: r.fundingRate !== undefined ? Number(r.fundingRate) * 100 : undefined,
      timestamp: now,
    });
  }
  return out;
}

export async function fetchRecentTradeFlow(
  exchange: ExchangeId,
  market: MarketType,
  symbol: string
): Promise<TradeFlowStats | null> {
  const now = Date.now();
  try {
    let buyVolumeUsd = 0;
    let sellVolumeUsd = 0;
    let buyCount = 0;
    let sellCount = 0;
    let minTs = Infinity;
    let maxTs = 0;

    if (exchange === 'bybit') {
      const category = market === 'futures' ? 'linear' : 'spot';
      const data = (await fetchJsonWithTimeout(
        `https://api.bybit.com/v5/market/recent-trade?category=${category}&symbol=${symbol}&limit=100`
      )) as {
        retCode?: number;
        result?: {
          list?: Array<{ price?: string; size?: string; side?: string; time?: string }>;
        };
      };
      const list = data?.result?.list ?? [];
      if (!list.length) return null;
      for (const t of list) {
        const price = Number(t.price);
        const size = Number(t.size);
        const ts = Number(t.time);
        if (!Number.isFinite(price) || !Number.isFinite(size)) continue;
        const usd = price * size;
        if (t.side === 'Buy') {
          buyVolumeUsd += usd;
          buyCount += 1;
        } else {
          sellVolumeUsd += usd;
          sellCount += 1;
        }
        if (Number.isFinite(ts) && ts > 0) {
          if (ts < minTs) minTs = ts;
          if (ts > maxTs) maxTs = ts;
        }
      }
    } else {
      const url =
        market === 'futures'
          ? `https://fapi.binance.com/fapi/v1/trades?symbol=${symbol}&limit=100`
          : `https://data-api.binance.vision/api/v3/trades?symbol=${symbol}&limit=100`;
      const list = (await fetchJsonWithTimeout(url)) as Array<{
        price?: string;
        qty?: string;
        quoteQty?: string;
        time?: number;
        isBuyerMaker?: boolean;
      }>;
      if (!Array.isArray(list) || !list.length) return null;
      for (const t of list) {
        const usd = Number(t.quoteQty) || Number(t.price) * Number(t.qty);
        const ts = Number(t.time);
        if (!Number.isFinite(usd)) continue;
        // isBuyerMaker === false means aggressive BUY taker order
        if (!t.isBuyerMaker) {
          buyVolumeUsd += usd;
          buyCount += 1;
        } else {
          sellVolumeUsd += usd;
          sellCount += 1;
        }
        if (Number.isFinite(ts) && ts > 0) {
          if (ts < minTs) minTs = ts;
          if (ts > maxTs) maxTs = ts;
        }
      }
    }

    const totalVol = buyVolumeUsd + sellVolumeUsd;
    const totalCount = buyCount + sellCount;
    const spanSec = maxTs > minTs ? Math.max(1, (maxTs - minTs) / 1000) : 60;
    const tradesPerMin = Math.round((totalCount / spanSec) * 60);

    return {
      buyVolumeUsd,
      sellVolumeUsd,
      buyCount,
      sellCount,
      tradesPerMin,
      buySharePct: totalVol > 0 ? (buyVolumeUsd / totalVol) * 100 : 50,
      sampleWindowSec: Math.round(spanSec),
      updatedAt: now,
    };
  } catch {
    return null;
  }
}

export async function fetchSingleSymbolPrice(
  exchange: ExchangeId,
  market: MarketType,
  symbol: string
): Promise<number | null> {
  try {
    if (exchange === 'bybit') {
      const category = market === 'futures' ? 'linear' : 'spot';
      const url = `https://api.bybit.com/v5/market/tickers?category=${category}&symbol=${encodeURIComponent(symbol)}`;
      const data = (await fetchJsonWithTimeout(url, undefined, 2500)) as {
        retCode?: number;
        result?: { list?: Array<{ lastPrice?: string }> };
      };
      if (data?.retCode !== 0) return null;
      const p = Number(data?.result?.list?.[0]?.lastPrice);
      return Number.isFinite(p) && p > 0 ? p : null;
    }

    const url =
      market === 'futures'
        ? `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(symbol)}`
        : `https://data-api.binance.vision/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`;
    const data = (await fetchJsonWithTimeout(url, undefined, 2500)) as { price?: string };
    const p = Number(data?.price);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

export interface RecentTradeExtremes {
  minPrice: number;
  maxPrice: number;
  lastPrice: number;
  maxTime: number;
  count: number;
}

export async function fetchRecentTradeExtremes(
  exchange: ExchangeId,
  market: MarketType,
  symbol: string,
  sinceExchangeMs: number
): Promise<RecentTradeExtremes | null> {
  try {
    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let lastPrice = 0;
    let maxTime = 0;
    let count = 0;

    if (exchange === 'bybit') {
      const category = market === 'futures' ? 'linear' : 'spot';
      const url = `https://api.bybit.com/v5/market/recent-trade?category=${category}&symbol=${encodeURIComponent(symbol)}&limit=200`;
      const data = (await fetchJsonWithTimeout(url, undefined, 3000)) as {
        retCode?: number;
        result?: { list?: Array<{ price?: string; time?: string }> };
      };
      if (data?.retCode !== 0) return null;
      const list = data?.result?.list ?? [];
      for (const t of list) {
        const price = Number(t.price);
        const ts = Number(t.time);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(ts)) continue;
        if (ts < sinceExchangeMs) continue;
        if (price < minPrice) minPrice = price;
        if (price > maxPrice) maxPrice = price;
        if (ts >= maxTime) {
          maxTime = ts;
          lastPrice = price;
        }
        count += 1;
      }
    } else {
      const url =
        market === 'futures'
          ? `https://fapi.binance.com/fapi/v1/trades?symbol=${encodeURIComponent(symbol)}&limit=100`
          : `https://data-api.binance.vision/api/v3/trades?symbol=${encodeURIComponent(symbol)}&limit=100`;
      const list = (await fetchJsonWithTimeout(url, undefined, 3000)) as Array<{
        price?: string;
        time?: number;
      }>;
      if (!Array.isArray(list)) return null;
      for (const t of list) {
        const price = Number(t.price);
        const ts = Number(t.time);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(ts)) continue;
        if (ts < sinceExchangeMs) continue;
        if (price < minPrice) minPrice = price;
        if (price > maxPrice) maxPrice = price;
        if (ts >= maxTime) {
          maxTime = ts;
          lastPrice = price;
        }
        count += 1;
      }
    }

    if (count === 0) return null;
    return { minPrice, maxPrice, lastPrice, maxTime, count };
  } catch {
    return null;
  }
}

export type KlineInterval = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export interface Candle {
  time: number; // ms epoch
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // quote volume (USDT)
}

export async function fetchKlines(
  exchange: ExchangeId,
  market: MarketType,
  symbol: string,
  interval: KlineInterval = '1m',
  limit = 90
): Promise<Candle[]> {
  const safeLimit = Math.min(300, Math.max(20, Math.floor(limit)));
  const pair = symbol.toUpperCase().endsWith('USDT')
    ? symbol.toUpperCase()
    : `${symbol.toUpperCase()}USDT`;

  try {
    if (exchange === 'bybit') {
      const category = market === 'futures' ? 'linear' : 'spot';
      const bybitInterval =
        interval === '1d'
          ? 'D'
          : interval === '4h'
          ? '240'
          : interval === '1h'
          ? '60'
          : interval === '30m'
          ? '30'
          : interval === '15m'
          ? '15'
          : interval === '5m'
          ? '5'
          : interval === '3m'
          ? '3'
          : '1';
      const url = `https://api.bybit.com/v5/market/kline?category=${category}&symbol=${pair}&interval=${bybitInterval}&limit=${safeLimit}`;
      const data = (await fetchJsonWithTimeout(url)) as {
        retCode?: number;
        result?: { list?: string[][] };
      };
      const list = data?.result?.list;
      if (data?.retCode !== 0 || !Array.isArray(list)) return [];
      const candles: Candle[] = [];
      for (const row of list) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const time = Number(row[0]);
        const open = Number(row[1]);
        const high = Number(row[2]);
        const low = Number(row[3]);
        const close = Number(row[4]);
        const turnover = Number(row[6]) || Number(row[5]) * close;
        if (Number.isFinite(time) && Number.isFinite(close) && close > 0) {
          candles.push({
            time,
            open,
            high,
            low,
            close,
            volume: Number.isFinite(turnover) ? turnover : 0,
          });
        }
      }
      // Bybit returns newest first
      candles.sort((a, b) => a.time - b.time);
      return candles;
    }

    const url =
      market === 'futures'
        ? `https://fapi.binance.com/fapi/v1/klines?symbol=${pair}&interval=${interval}&limit=${safeLimit}`
        : `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${safeLimit}`;
    const rows = (await fetchJsonWithTimeout(url)) as Array<Array<number | string>>;
    if (!Array.isArray(rows)) return [];
    const candles: Candle[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 8) continue;
      const time = Number(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const quoteVol = Number(row[7]) || Number(row[5]) * close;
      if (Number.isFinite(time) && Number.isFinite(close) && close > 0) {
        candles.push({
          time,
          open,
          high,
          low,
          close,
          volume: Number.isFinite(quoteVol) ? quoteVol : 0,
        });
      }
    }
    candles.sort((a, b) => a.time - b.time);
    return candles;
  } catch {
    return [];
  }
}

// ---------- Signed Private API helpers (strictly server-side process.env) ----------

function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function decimalsFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 4;
  const s = step.toString();
  if (s.includes('e-')) return Number(s.split('e-')[1]) || 6;
  const idx = s.indexOf('.');
  return idx === -1 ? 0 : s.length - idx - 1;
}

function roundToStep(qty: number, rule?: SymbolLotRule): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (!rule || !Number.isFinite(rule.stepSize) || rule.stepSize <= 0) {
    return qty >= 100 ? Math.floor(qty).toFixed(0) : qty.toFixed(3);
  }
  const precision = Math.max(0, Math.min(8, rule.qtyPrecision ?? decimalsFromStep(rule.stepSize)));
  const factor = Math.floor(qty / rule.stepSize + 1e-9);
  const stepped = factor * rule.stepSize;
  return stepped.toFixed(precision);
}

export function roundPriceToTick(price: number, tickSize?: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
    if (price >= 1000) return price.toFixed(2);
    if (price >= 10) return price.toFixed(4);
    if (price >= 0.1) return price.toFixed(5);
    return price.toFixed(6);
  }
  const decimals = Math.max(0, Math.min(10, decimalsFromStep(tickSize)));
  const stepped = Math.round(price / tickSize) * tickSize;
  return stepped.toFixed(decimals);
}

/**
 * Rounds a limit protection price strictly in the conservative direction so
 * a SHORT minExecPrice never rounds down below the user's threshold and a
 * LONG maxExecPrice never rounds up above the user's threshold.
 */
export function roundPriceToTickDirectional(
  price: number,
  tickSize: number | undefined,
  dir: 'up' | 'down'
): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
    const decimals = price >= 1000 ? 2 : price >= 10 ? 4 : price >= 0.1 ? 5 : 6;
    const factor = Math.pow(10, decimals);
    const stepped = dir === 'up' ? Math.ceil(price * factor - 1e-9) / factor : Math.floor(price * factor + 1e-9) / factor;
    return stepped.toFixed(decimals);
  }
  const decimals = Math.max(0, Math.min(10, decimalsFromStep(tickSize)));
  const rawSteps = price / tickSize;
  const stepped =
    dir === 'up'
      ? Math.ceil(rawSteps - 1e-9) * tickSize
      : Math.floor(rawSteps + 1e-9) * tickSize;
  return stepped.toFixed(decimals);
}

const lotRulesCache: {
  binanceFutures: Map<string, SymbolLotRule>;
  binanceSpot: Map<string, SymbolLotRule>;
  bybitFutures: Map<string, SymbolLotRule>;
  bybitSpot: Map<string, SymbolLotRule>;
  fetchedAt: number;
} = {
  binanceFutures: new Map(),
  binanceSpot: new Map(),
  bybitFutures: new Map(),
  bybitSpot: new Map(),
  fetchedAt: 0,
};

export async function ensureLotRules() {
  if (
    Date.now() - lotRulesCache.fetchedAt < 30 * 60 * 1000 &&
    lotRulesCache.bybitFutures.size > 0 &&
    lotRulesCache.bybitSpot.size > 0
  ) {
    return;
  }
  lotRulesCache.fetchedAt = Date.now();
  await Promise.allSettled([
    (async () => {
      const data = (await fetchJsonWithTimeout('https://fapi.binance.com/fapi/v1/exchangeInfo')) as {
        symbols?: Array<{
          symbol?: string;
          quantityPrecision?: number;
          filters?: Array<{
            filterType?: string;
            stepSize?: string;
            minQty?: string;
            notional?: string;
            minNotional?: string;
          }>;
        }>;
      };
      for (const s of data?.symbols ?? []) {
        if (!s.symbol) continue;
        const lot = s.filters?.find((f) => f.filterType === 'LOT_SIZE');
        const minNot = s.filters?.find(
          (f) => f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL'
        );
        const stepSize = Number(lot?.stepSize ?? 0.001);
        const minNotionalUsd = Number(minNot?.notional ?? minNot?.minNotional ?? 5);
        lotRulesCache.binanceFutures.set(s.symbol, {
          stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
          minQty: Number(lot?.minQty ?? 0.001) || 0.001,
          minNotionalUsd: Number.isFinite(minNotionalUsd) && minNotionalUsd > 0 ? minNotionalUsd : 5,
          qtyPrecision: s.quantityPrecision ?? decimalsFromStep(stepSize),
        });
      }
    })(),
    (async () => {
      const data = (await fetchJsonWithTimeout('https://data-api.binance.vision/api/v3/exchangeInfo')) as {
        symbols?: Array<{
          symbol?: string;
          filters?: Array<{
            filterType?: string;
            stepSize?: string;
            minQty?: string;
            minNotional?: string;
            notional?: string;
          }>;
        }>;
      };
      for (const s of data?.symbols ?? []) {
        if (!s.symbol) continue;
        const lot = s.filters?.find((f) => f.filterType === 'LOT_SIZE');
        const minNot = s.filters?.find(
          (f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL'
        );
        const stepSize = Number(lot?.stepSize ?? 0.001);
        const minNotionalUsd = Number(minNot?.minNotional ?? minNot?.notional ?? 5);
        lotRulesCache.binanceSpot.set(s.symbol, {
          stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
          minQty: Number(lot?.minQty ?? 0.001) || 0.001,
          minNotionalUsd: Number.isFinite(minNotionalUsd) && minNotionalUsd > 0 ? minNotionalUsd : 5,
          qtyPrecision: decimalsFromStep(stepSize),
        });
      }
    })(),
    (async () => {
      // Paginate Bybit linear perpetuals with limit=1000 so ALL 600+ coins (incl. TRUSTUSDT, new listings) are loaded
      let cursor = '';
      for (let page = 0; page < 5; page++) {
        const url = `https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000${
          cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
        }`;
        const data = (await fetchJsonWithTimeout(url)) as {
          result?: {
            nextPageCursor?: string;
            list?: Array<{
              symbol?: string;
              priceFilter?: {
                tickSize?: string;
              };
              leverageFilter?: {
                maxLeverage?: string;
              };
              lotSizeFilter?: {
                qtyStep?: string;
                minOrderQty?: string;
                maxMktOrderQty?: string;
                maxOrderQty?: string;
                minNotionalValue?: string;
              };
            }>;
          };
        };
        for (const s of data?.result?.list ?? []) {
          if (!s.symbol) continue;
          const stepSize = Number(s.lotSizeFilter?.qtyStep ?? 0.001);
          const minNotionalUsd = Number(s.lotSizeFilter?.minNotionalValue ?? 5);
          const tickSize = Number(s.priceFilter?.tickSize ?? 0);
          const maxLeverage = Number(s.leverageFilter?.maxLeverage ?? 0);
          const maxMktOrderQty = Number(s.lotSizeFilter?.maxMktOrderQty ?? 0);
          const maxOrderQty = Number(s.lotSizeFilter?.maxOrderQty ?? 0);
          lotRulesCache.bybitFutures.set(s.symbol, {
            stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
            minQty: Number(s.lotSizeFilter?.minOrderQty ?? 0.001) || 0.001,
            minNotionalUsd: Number.isFinite(minNotionalUsd) && minNotionalUsd > 0 ? minNotionalUsd : 5,
            qtyPrecision: decimalsFromStep(stepSize),
            tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined,
            maxLeverage: Number.isFinite(maxLeverage) && maxLeverage >= 1 ? maxLeverage : undefined,
            maxMktOrderQty: Number.isFinite(maxMktOrderQty) && maxMktOrderQty > 0 ? maxMktOrderQty : undefined,
            maxOrderQty: Number.isFinite(maxOrderQty) && maxOrderQty > 0 ? maxOrderQty : undefined,
          });
        }
        cursor = data?.result?.nextPageCursor ?? '';
        if (!cursor) break;
      }
    })(),
    (async () => {
      const data = (await fetchJsonWithTimeout(
        'https://api.bybit.com/v5/market/instruments-info?category=spot'
      )) as {
        result?: {
          list?: Array<{
            symbol?: string;
            lotSizeFilter?: {
              basePrecision?: string;
              minOrderQty?: string;
              minOrderAmt?: string;
            };
          }>;
        };
      };
      for (const s of data?.result?.list ?? []) {
        if (!s.symbol) continue;
        const stepSize = Number(s.lotSizeFilter?.basePrecision ?? 0.001);
        const minNotionalUsd = Number(s.lotSizeFilter?.minOrderAmt ?? 1);
        lotRulesCache.bybitSpot.set(s.symbol, {
          stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
          minQty: Number(s.lotSizeFilter?.minOrderQty ?? 0.001) || 0.001,
          minNotionalUsd: Number.isFinite(minNotionalUsd) && minNotionalUsd > 0 ? minNotionalUsd : 1,
          qtyPrecision: decimalsFromStep(stepSize),
        });
      }
    })(),
  ]);
}

export function getLotRule(exchange: ExchangeId, market: MarketType, symbol: string): SymbolLotRule | undefined {
  if (exchange === 'binance') {
    return market === 'futures'
      ? lotRulesCache.binanceFutures.get(symbol)
      : lotRulesCache.binanceSpot.get(symbol);
  }
  return market === 'futures'
    ? lotRulesCache.bybitFutures.get(symbol)
    : lotRulesCache.bybitSpot.get(symbol);
}

/** Directly fetch and cache a single Bybit symbol's exact lot/price/leverage rules on demand. */
export async function fetchBybitSingleLotRule(
  symbol: string,
  market: MarketType,
  bybitEnv?: BybitEnv
): Promise<SymbolLotRule | undefined> {
  const category = market === 'futures' ? 'linear' : 'spot';
  const baseHost = bybitEnv === 'testnet' ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
  const tryHosts = baseHost === 'https://api.bybit.com' ? [baseHost] : [baseHost, 'https://api.bybit.com'];
  for (const host of tryHosts) {
    try {
      const data = (await fetchJsonWithTimeout(
        `${host}/v5/market/instruments-info?category=${category}&symbol=${encodeURIComponent(symbol)}`
      )) as {
        result?: {
          list?: Array<{
            symbol?: string;
            priceFilter?: { tickSize?: string };
            leverageFilter?: { maxLeverage?: string };
            lotSizeFilter?: {
              qtyStep?: string;
              basePrecision?: string;
              minOrderQty?: string;
              maxMktOrderQty?: string;
              maxOrderQty?: string;
              minNotionalValue?: string;
              minOrderAmt?: string;
            };
          }>;
        };
      };
      const s = data?.result?.list?.[0];
      if (!s?.symbol) continue;
      const rawStep =
        market === 'futures' ? s.lotSizeFilter?.qtyStep : s.lotSizeFilter?.basePrecision;
      const stepSize = Number(rawStep ?? 0.001);
      const minNotionalRaw =
        market === 'futures' ? s.lotSizeFilter?.minNotionalValue : s.lotSizeFilter?.minOrderAmt;
      const minNotionalUsd = Number(minNotionalRaw ?? (market === 'futures' ? 5 : 1));
      const tickSize = Number(s.priceFilter?.tickSize ?? 0);
      const maxLeverage = Number(s.leverageFilter?.maxLeverage ?? 0);
      const maxMktOrderQty = Number(s.lotSizeFilter?.maxMktOrderQty ?? 0);
      const maxOrderQty = Number(s.lotSizeFilter?.maxOrderQty ?? 0);
      const parsed: SymbolLotRule = {
        stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
        minQty: Number(s.lotSizeFilter?.minOrderQty ?? 0.001) || 0.001,
        minNotionalUsd:
          Number.isFinite(minNotionalUsd) && minNotionalUsd > 0
            ? minNotionalUsd
            : market === 'futures'
            ? 5
            : 1,
        qtyPrecision: decimalsFromStep(stepSize),
        tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined,
        maxLeverage: Number.isFinite(maxLeverage) && maxLeverage >= 1 ? maxLeverage : undefined,
        maxMktOrderQty: Number.isFinite(maxMktOrderQty) && maxMktOrderQty > 0 ? maxMktOrderQty : undefined,
        maxOrderQty: Number.isFinite(maxOrderQty) && maxOrderQty > 0 ? maxOrderQty : undefined,
      };
      const cache = market === 'futures' ? lotRulesCache.bybitFutures : lotRulesCache.bybitSpot;
      cache.set(s.symbol, parsed);
      return parsed;
    } catch {
      // try next host
    }
  }
  return getLotRule('bybit', market, symbol);
}

export function getSymbolLotInfo(
  exchange: ExchangeId,
  market: MarketType,
  symbol: string,
  price: number
): {
  stepSize: number;
  minQty: number;
  minNotionalUsd: number;
  minOrderUsd: number;
  qtyPrecision: number;
} {
  const rule = getLotRule(exchange, market, symbol);
  const minNotionalUsd = rule?.minNotionalUsd ?? (market === 'futures' ? 5 : 1);
  const minQty = rule?.minQty ?? 0;
  const stepSize = rule?.stepSize && rule.stepSize > 0 ? rule.stepSize : 0.001;
  let minOrderUsd = Math.max(minNotionalUsd, price > 0 && minQty > 0 ? minQty * price : 0);
  if (price > 0) {
    const rawMinQty = Math.max(minQty, minNotionalUsd / price);
    const steppedMinQty = Math.ceil(rawMinQty / stepSize - 1e-9) * stepSize;
    if (Number.isFinite(steppedMinQty) && steppedMinQty > 0) {
      minOrderUsd = Math.max(minNotionalUsd, steppedMinQty * price);
    }
  }
  return {
    stepSize,
    minQty,
    minNotionalUsd,
    minOrderUsd,
    qtyPrecision: rule?.qtyPrecision ?? 3,
  };
}

export async function fetchExchangeAccountBalance(
  exchange: ExchangeId,
  market: MarketType,
  bybitEnvOverride?: BybitEnv
): Promise<{
  ok: boolean;
  configured: boolean;
  useTestnet: boolean;
  bybitEnv?: BybitEnv;
  availableUsdt?: number;
  walletUsdt?: number;
  equityUsdt?: number;
  unrealizedPnlUsdt?: number;
  error?: string;
}> {
  const env = getApiEnvStatus();
  const activeBybitEnv = bybitEnvOverride ?? env.bybitEnv;
  if (exchange === 'binance') {
    if (!env.binanceConfigured) {
      return { ok: false, configured: false, useTestnet: env.useTestnet, error: 'Ключи не заданы в Secrets' };
    }
    const apiKey = readEnvSecret('BINANCE_API_KEY');
    const apiSecret = readEnvSecret('BINANCE_API_SECRET');
    const base = getBinancePrivateBase(market, env.useTestnet);
    const ts = Date.now();
    const query = `timestamp=${ts}&recvWindow=5000`;
    const sig = hmacSha256Hex(apiSecret, query);
    const endpoint =
      market === 'futures'
        ? `${base}/fapi/v2/balance?${query}&signature=${sig}`
        : `${base}/api/v3/account?${query}&signature=${sig}`;

    try {
      const data = await fetchJsonWithTimeout(endpoint, {
        headers: { 'X-MBX-APIKEY': apiKey },
      });
      if (market === 'futures' && Array.isArray(data)) {
        const usdt = (data as Array<{ asset?: string; availableBalance?: string; balance?: string }>).find(
          (row) => row.asset === 'USDT'
        );
        return {
          ok: true,
          configured: true,
          useTestnet: env.useTestnet,
          availableUsdt: Number(usdt?.availableBalance ?? 0),
          walletUsdt: Number(usdt?.balance ?? 0),
        };
      }
      const balances =
        (data as { balances?: Array<{ asset?: string; free?: string; locked?: string }> })?.balances ?? [];
      const usdt = balances.find((b) => b.asset === 'USDT');
      const free = Number(usdt?.free ?? 0);
      const locked = Number(usdt?.locked ?? 0);
      return {
        ok: true,
        configured: true,
        useTestnet: env.useTestnet,
        availableUsdt: free,
        walletUsdt: free + locked,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        useTestnet: env.useTestnet,
        error: translateExchangeError('binance', err).message,
      };
    }
  }

  if (!env.bybitConfigured) {
    return {
      ok: false,
      configured: false,
      useTestnet: activeBybitEnv === 'testnet',
      bybitEnv: activeBybitEnv,
      error: 'Ключи Bybit не заданы в переменных окружения сервера.',
    };
  }
  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const base = getBybitPrivateBase(env.useTestnet, activeBybitEnv);
  const ts = String(Date.now());
  const recvWindow = '5000';
  const query = 'accountType=UNIFIED&coin=USDT';
  const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${query}`);
  try {
    const data = (await fetchJsonWithTimeout(`${base}/v5/account/wallet-balance?${query}`, {
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sig,
      },
    })) as {
      retCode?: number;
      retMsg?: string;
      result?: {
        list?: Array<{
          totalEquity?: string;
          totalPerpUPL?: string;
          totalAvailableBalance?: string;
          coin?: Array<{
            coin?: string;
            equity?: string;
            walletBalance?: string;
            unrealisedPnl?: string;
            locked?: string;
            availableToWithdraw?: string;
          }>;
        }>;
      };
    };
    if (data?.retCode !== 0) {
      throw new ExchangeApiError(data?.retMsg || 'Ошибка Bybit API', data?.retCode);
    }
    const acct = data.result?.list?.[0];
    const usdt = acct?.coin?.find((c) => c.coin === 'USDT');
    const walletUsdt = Number(usdt?.walletBalance || 0);
    const lockedUsdt = Number(usdt?.locked || 0);
    const totalAvail = Number(acct?.totalAvailableBalance);
    const availWithdraw = Number(usdt?.availableToWithdraw);
    const availableUsdt =
      acct?.totalAvailableBalance && Number.isFinite(totalAvail)
        ? totalAvail
        : usdt?.availableToWithdraw && Number.isFinite(availWithdraw)
        ? availWithdraw
        : Math.max(0, walletUsdt - lockedUsdt);
    const coinUnreal = Number(usdt?.unrealisedPnl);
    const totalPerpUpl = Number(acct?.totalPerpUPL);
    const unrealizedPnlUsdt = Number.isFinite(coinUnreal)
      ? coinUnreal
      : Number.isFinite(totalPerpUpl)
      ? totalPerpUpl
      : 0;
    const coinEquity = Number(usdt?.equity);
    const equityUsdt = Number.isFinite(coinEquity) && coinEquity > 0
      ? coinEquity
      : walletUsdt + unrealizedPnlUsdt;
    return {
      ok: true,
      configured: true,
      useTestnet: activeBybitEnv === 'testnet',
      bybitEnv: activeBybitEnv,
      availableUsdt,
      walletUsdt,
      equityUsdt,
      unrealizedPnlUsdt,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      useTestnet: activeBybitEnv === 'testnet',
      bybitEnv: activeBybitEnv,
      error: translateExchangeError('bybit', err).message,
    };
  }
}

export async function executeLiveMarketOrder(params: {
  exchange: ExchangeId;
  market: MarketType;
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price?: number;
  leverage: number;
  reduceOnly: boolean;
  bybitEnv?: BybitEnv;
  positionSide?: 'LONG' | 'SHORT';
  positionIdx?: 0 | 1 | 2;
  skipFreshPriceFetch?: boolean;
  /** Strict price floor for SELL (SHORT) entries — refuse to fill below this price */
  minExecPrice?: number;
  /** Strict price ceiling for BUY (LONG) entries — refuse to fill above this price */
  maxExecPrice?: number;
}): Promise<{
  ok: boolean;
  orderId?: string;
  qtyUsed?: number;
  fillPrice?: number;
  positionIdxUsed?: 0 | 1 | 2;
  leverageUsed?: number;
  error?: string;
  errorHint?: string;
  errorCategory?: ExchangeErrorCategory;
  errorCode?: string | number;
  rawError?: string;
}> {
  const env = getApiEnvStatus();
  await ensureLotRules();

  let rule = getLotRule(params.exchange, params.market, params.symbol);
  // On Bybit, always fetch exact symbol rules directly if missing from cache (prevents qtyStep mismatch -> 10001)
  if (params.exchange === 'bybit' && !rule) {
    rule = await fetchBybitSingleLotRule(params.symbol, params.market, params.bybitEnv ?? env.bybitEnv);
  }

  let effectivePrice = params.price;
  if (params.exchange === 'bybit' && !(params.skipFreshPriceFetch && params.price && params.price > 0)) {
    const freshPx = await fetchSingleSymbolPrice('bybit', params.market, params.symbol);
    if (freshPx && freshPx > 0) effectivePrice = freshPx;
  }

  // Keep intended USD notional consistent when opening if fresh price moved vs scan price
  let targetQty = params.qty;
  if (
    !params.reduceOnly &&
    params.price &&
    params.price > 0 &&
    effectivePrice &&
    effectivePrice > 0 &&
    Math.abs(effectivePrice - params.price) / params.price > 0.005
  ) {
    targetQty = (params.qty * params.price) / effectivePrice;
  }

  let formattedQty = roundToStep(targetQty, rule);
  let qtyNum = Number(formattedQty);

  // If flooring to qtyStep dropped the order just below exchange minNotional/minQty,
  // auto-bump UP to the next valid lot step when it stays within +15% of intended USD.
  if (!params.reduceOnly && effectivePrice && effectivePrice > 0 && rule && rule.stepSize > 0) {
    const belowMin =
      qtyNum <= 0 || qtyNum < rule.minQty || qtyNum * effectivePrice < rule.minNotionalUsd * 0.999;
    if (belowMin) {
      const intendedUsd = Math.max(targetQty * effectivePrice, params.qty * (params.price ?? effectivePrice));
      const rawMinQty = Math.max(rule.minQty, rule.minNotionalUsd / effectivePrice);
      const bumpedQty = Math.ceil(rawMinQty / rule.stepSize - 1e-9) * rule.stepSize;
      const bumpedUsd = bumpedQty * effectivePrice;
      if (Number.isFinite(bumpedQty) && bumpedQty > 0 && bumpedUsd <= intendedUsd * 1.15) {
        const prec = Math.max(0, Math.min(8, rule.qtyPrecision ?? decimalsFromStep(rule.stepSize)));
        formattedQty = bumpedQty.toFixed(prec);
        qtyNum = Number(formattedQty);
      }
    }
  }

  const validateSizing = (qStr: string, qNum: number, r?: SymbolLotRule, px?: number) => {
    const calcRealMinUsd = (rl?: SymbolLotRule, priceVal?: number) => {
      const minNot = rl?.minNotionalUsd ?? 5;
      if (!priceVal || priceVal <= 0 || !rl) return minNot;
      const step = rl.stepSize > 0 ? rl.stepSize : 0.001;
      const rawMin = Math.max(rl.minQty, minNot / priceVal);
      const steppedMin = Math.ceil(rawMin / step - 1e-9) * step;
      return Math.max(minNot, steppedMin * priceVal);
    };
    if (qNum <= 0 || (r && qNum < r.minQty)) {
      const minNotional = calcRealMinUsd(r, px);
      return {
        ok: false as const,
        errorCategory: 'min_order' as const,
        error: `Для ${params.symbol} реальный минимальный вход ≈ $${minNotional.toFixed(2)} (с учётом шага лота биржи).`,
        errorHint: `Увеличьте сумму входа минимум до $${Math.ceil(minNotional * 100) / 100} (реальный минимум показан в колонке «Мин. вход» в Топ-25).`,
      };
    }
    if (!params.reduceOnly && px && r && qNum * px < r.minNotionalUsd * 0.999) {
      const curUsd = qNum * px;
      const realMin = calcRealMinUsd(r, px);
      return {
        ok: false as const,
        errorCategory: 'min_order' as const,
        error: `После округления под шаг лота объём ${params.symbol} стал $${curUsd.toFixed(2)} (меньше минимума $${r.minNotionalUsd.toFixed(2)}). Реальный минимум для этой монеты ≈ $${realMin.toFixed(2)}.`,
        errorHint: `Увеличьте сумму входа от $${realMin.toFixed(2)} — точный минимум по каждой монете виден в колонке «Мин. вход» в Топ-25.`,
      };
    }
    const maxCap = r?.maxMktOrderQty ?? r?.maxOrderQty;
    if (!params.reduceOnly && maxCap && maxCap > 0 && qNum > maxCap) {
      const maxUsd = px && px > 0 ? maxCap * px : 0;
      return {
        ok: false as const,
        errorCategory: 'leverage' as const,
        error: `Объём превышает максимальный рыночный ордер для ${params.symbol}${
          maxUsd > 0 ? ` (макс. ~$${maxUsd.toFixed(0)})` : ''
        }.`,
        errorHint: `Уменьшите «Первый вход $» или плечо в разделе «Стратегия» для этой монеты.`,
      };
    }
    return { ok: true as const };
  };

  if (params.exchange === 'binance') {
    const chk = validateSizing(formattedQty, qtyNum, rule, effectivePrice);
    if (!chk.ok) return chk;
  }

  if (params.exchange === 'binance') {
    if (!env.binanceConfigured) {
      return {
        ok: false,
        errorCategory: 'auth',
        error: 'Ключи доступа Binance не заданы на сервере.',
        errorHint: 'Добавьте ключи Binance (публичный и секретный) в настройках ключей сервера и перезапустите приложение.',
      };
    }
    const apiKey = readEnvSecret('BINANCE_API_KEY');
    const apiSecret = readEnvSecret('BINANCE_API_SECRET');
    const base = getBinancePrivateBase(params.market, env.useTestnet);
    try {
      if (params.market === 'futures' && !params.reduceOnly) {
        const levKey = `binance:futures:${params.symbol}`;
        const cachedLev = leverageCache.get(levKey);
        if (!cachedLev || cachedLev.leverage !== params.leverage || Date.now() - cachedLev.setAt >= LEVERAGE_CACHE_TTL_MS) {
          const levQuery = `symbol=${params.symbol}&leverage=${params.leverage}&timestamp=${Date.now()}&recvWindow=5000`;
          const levSig = hmacSha256Hex(apiSecret, levQuery);
          await fetchJsonWithTimeout(`${base}/fapi/v1/leverage?${levQuery}&signature=${levSig}`, {
            method: 'POST',
            headers: { 'X-MBX-APIKEY': apiKey },
          })
            .then(() => {
              leverageCache.set(levKey, { leverage: params.leverage, setAt: Date.now() });
            })
            .catch(() => {});
        }
      }
      const reducePart = params.market === 'futures' && params.reduceOnly ? '&reduceOnly=true' : '';
      const orderQuery = `symbol=${params.symbol}&side=${params.side}&type=MARKET&quantity=${formattedQty}${reducePart}&timestamp=${Date.now()}&recvWindow=5000`;
      const orderSig = hmacSha256Hex(apiSecret, orderQuery);
      const endpoint =
        params.market === 'futures'
          ? `${base}/fapi/v1/order?${orderQuery}&signature=${orderSig}`
          : `${base}/api/v3/order?${orderQuery}&signature=${orderSig}`;
      const res = (await fetchJsonWithTimeout(endpoint, {
        method: 'POST',
        headers: { 'X-MBX-APIKEY': apiKey },
      })) as { orderId?: number | string };
      return { ok: true, orderId: String(res?.orderId ?? ''), qtyUsed: qtyNum };
    } catch (err) {
      const tr = translateExchangeError('binance', err);
      return {
        ok: false,
        error: tr.message,
        errorHint: tr.hint,
        errorCategory: tr.category,
        errorCode: tr.code,
        rawError: tr.raw,
      };
    }
  }

  if (!env.bybitConfigured) {
    return {
      ok: false,
      errorCategory: 'auth',
      error: 'Ключи доступа Bybit не заданы на сервере.',
      errorHint: 'Добавьте ключи Bybit (публичный и секретный) в настройках ключей сервера и перезапустите приложение.',
    };
  }
  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const base = getBybitPrivateBase(env.useTestnet, params.bybitEnv ?? env.bybitEnv);
  const category = params.market === 'futures' ? 'linear' : 'spot';
  let clampedLev =
    params.market === 'futures' && rule?.maxLeverage
      ? Math.max(1, Math.min(params.leverage, Math.floor(rule.maxLeverage)))
      : params.leverage;

  // Validate sizing against loaded Bybit lot rules before hitting private API
  const bybitCheck = validateSizing(formattedQty, qtyNum, rule, effectivePrice);
  if (!bybitCheck.ok) return bybitCheck;

  try {
    if (params.market === 'futures' && !params.reduceOnly) {
      const levKey = `bybit:futures:${params.bybitEnv ?? env.bybitEnv}:${params.symbol}`;
      const cachedLev = leverageCache.get(levKey);
      if (!cachedLev || cachedLev.leverage !== clampedLev || Date.now() - cachedLev.setAt >= LEVERAGE_CACHE_TTL_MS) {
        const levBody = JSON.stringify({
          category,
          symbol: params.symbol,
          buyLeverage: String(clampedLev),
          sellLeverage: String(clampedLev),
        });
        const lTs = String(Date.now());
        const lSig = hmacSha256Hex(apiSecret, `${lTs}${apiKey}5000${levBody}`);
        try {
          const lRes = (await fetchJsonWithTimeout(`${base}/v5/position/set-leverage`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-BAPI-API-KEY': apiKey,
              'X-BAPI-TIMESTAMP': lTs,
              'X-BAPI-RECV-WINDOW': '5000',
              'X-BAPI-SIGN': lSig,
            },
            body: levBody,
          })) as { retCode?: number; retMsg?: string };
          if (lRes?.retCode === 0 || lRes?.retCode === 110043) {
            leverageCache.set(levKey, { leverage: clampedLev, setAt: Date.now() });
          }
        } catch {
          // Proceed — if leverage genuinely blocks order, order/create returns exact error
        }
      }
    }

    // Strict pre-flight price floor/ceiling check (zero-latency reject before hitting private API)
    const enforceMin = !params.reduceOnly && params.side === 'SELL' && params.minExecPrice && params.minExecPrice > 0;
    const enforceMax = !params.reduceOnly && params.side === 'BUY' && params.maxExecPrice && params.maxExecPrice > 0;
    const useLimitIoc = Boolean(enforceMin || enforceMax);
    let iocLimitPriceStr: string | undefined;
    let iocLimitPriceNum: number | undefined;
    if (enforceMin && params.minExecPrice) {
      iocLimitPriceStr = roundPriceToTickDirectional(params.minExecPrice, rule?.tickSize, 'up');
      iocLimitPriceNum = Number(iocLimitPriceStr);
      if (effectivePrice && effectivePrice > 0 && effectivePrice < iocLimitPriceNum) {
        return {
          ok: false,
          errorCategory: 'slippage_guard',
          error: `Пропуск ${params.symbol}: цена (${effectivePrice}) ниже мин. порога (${iocLimitPriceStr}). Сделка не открыта.`,
        };
      }
    } else if (enforceMax && params.maxExecPrice) {
      iocLimitPriceStr = roundPriceToTickDirectional(params.maxExecPrice, rule?.tickSize, 'down');
      iocLimitPriceNum = Number(iocLimitPriceStr);
      if (effectivePrice && effectivePrice > 0 && effectivePrice > iocLimitPriceNum) {
        return {
          ok: false,
          errorCategory: 'slippage_guard',
          error: `Пропуск ${params.symbol}: цена (${effectivePrice}) выше макс. порога (${iocLimitPriceStr}). Сделка не открыта.`,
        };
      }
    }

    const sendBybitOrder = async (posIdx: 0 | 1 | 2, qStr: string) => {
      const bodyObj: Record<string, unknown> = {
        category,
        symbol: params.symbol,
        side: params.side === 'BUY' ? 'Buy' : 'Sell',
        orderType: useLimitIoc ? 'Limit' : 'Market',
        qty: qStr,
        ...(useLimitIoc && iocLimitPriceStr
          ? { price: iocLimitPriceStr, timeInForce: 'IOC' }
          : {}),
        ...(params.market === 'futures'
          ? { reduceOnly: params.reduceOnly, positionIdx: posIdx }
          : useLimitIoc
            ? {}
            : { marketUnit: 'baseCoin' }),
      };
      const body = JSON.stringify(bodyObj);
      const ts = String(Date.now());
      const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}5000${body}`);
      const data = (await fetchJsonWithTimeout(`${base}/v5/order/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BAPI-API-KEY': apiKey,
          'X-BAPI-TIMESTAMP': ts,
          'X-BAPI-RECV-WINDOW': '5000',
          'X-BAPI-SIGN': sig,
        },
        body,
      })) as { retCode?: number; retMsg?: string; result?: { orderId?: string } };
      return data;
    };

    const inferredSide: 'LONG' | 'SHORT' =
      params.positionSide ?? (params.side === 'BUY' ? 'LONG' : 'SHORT');
    const hedgeIdx: 1 | 2 = inferredSide === 'LONG' ? 1 : 2;
    const primaryIdx: 0 | 1 | 2 = params.positionIdx ?? 0;
    const fallbackIdx: 0 | 1 | 2 = primaryIdx === 0 ? hedgeIdx : 0;

    let data = await sendBybitOrder(primaryIdx, formattedQty);
    let usedIdx: 0 | 1 | 2 = primaryIdx;
    const firstMsgLower = String(data?.retMsg ?? '').toLowerCase();

    // Auto-retry ONCE with fresh symbol lot rules if Bybit rejected qty/step/notional
    if (
      data?.retCode === 10001 &&
      (firstMsgLower.includes('qty') ||
        firstMsgLower.includes('step') ||
        firstMsgLower.includes('notional') ||
        firstMsgLower.includes('order value') ||
        firstMsgLower.includes('minimum'))
    ) {
      const freshRule = await fetchBybitSingleLotRule(
        params.symbol,
        params.market,
        params.bybitEnv ?? env.bybitEnv
      );
      if (freshRule) {
        rule = freshRule;
        if (params.market === 'futures' && freshRule.maxLeverage) {
          clampedLev = Math.max(1, Math.min(params.leverage, Math.floor(freshRule.maxLeverage)));
        }
        const retryQty = roundToStep(targetQty, freshRule);
        const retryNum = Number(retryQty);
        if (retryNum > 0 && retryQty !== formattedQty) {
          formattedQty = retryQty;
          qtyNum = retryNum;
          data = await sendBybitOrder(usedIdx, formattedQty);
        }
      }
    }

    // Retry with Hedge/One-Way fallback positionIdx ONLY when Bybit actually reports a position-mode/idx mismatch
    const afterMsgLower = String(data?.retMsg ?? '').toLowerCase();
    if (
      params.market === 'futures' &&
      data?.retCode !== 0 &&
      (data?.retCode === 110025 ||
        afterMsgLower.includes('position idx') ||
        afterMsgLower.includes('position mode'))
    ) {
      usedIdx = fallbackIdx;
      data = await sendBybitOrder(fallbackIdx, formattedQty);
    }

    if (data?.retCode !== 0) {
      throw new ExchangeApiError(data?.retMsg || 'Ошибка ордера Bybit', data?.retCode);
    }

    const createdOrderId = data.result?.orderId;
    if (useLimitIoc && createdOrderId) {
      // Confirm immediate IOC execution so zero-fill cancellations never create ghost positions
      let execInfo = await fetchBybitOrderExecution({
        symbol: params.symbol,
        market: params.market,
        orderId: createdOrderId,
        bybitEnv: params.bybitEnv ?? env.bybitEnv,
      });
      if (!execInfo.ok || execInfo.orderStatus === 'New') {
        await new Promise((r) => setTimeout(r, 120));
        execInfo = await fetchBybitOrderExecution({
          symbol: params.symbol,
          market: params.market,
          orderId: createdOrderId,
          bybitEnv: params.bybitEnv ?? env.bybitEnv,
        });
      }
      if (execInfo.ok) {
        const filledQty = execInfo.cumExecQty ?? 0;
        if (filledQty <= 0) {
          return {
            ok: false,
            errorCategory: 'slippage_guard',
            error: `Биржа отменила IOC-ордер ${params.symbol}: цена ушла за порог ${iocLimitPriceStr}. Пропуск входа без проскальзывания.`,
          };
        }
        return {
          ok: true,
          orderId: createdOrderId,
          qtyUsed: filledQty,
          fillPrice: execInfo.avgPrice && execInfo.avgPrice > 0 ? execInfo.avgPrice : effectivePrice,
          positionIdxUsed: usedIdx,
          leverageUsed: clampedLev,
        };
      }
    }

    return {
      ok: true,
      orderId: createdOrderId,
      qtyUsed: qtyNum,
      fillPrice: effectivePrice,
      positionIdxUsed: usedIdx,
      leverageUsed: clampedLev,
    };
  } catch (err) {
    const tr = translateExchangeError('bybit', err);
    return {
      ok: false,
      error: tr.message,
      errorHint: tr.hint,
      errorCategory: tr.category,
      errorCode: tr.code,
      rawError: tr.raw,
    };
  }
}

/**
 * Fetches exact executed fill price, qty, value, and real commission (including any
 * broker/Tiger.Trade fee billed via Bybit) for an orderId.
 */
export async function fetchBybitOrderExecution(params: {
  symbol: string;
  market: MarketType;
  orderId: string;
  bybitEnv?: BybitEnv;
}): Promise<{
  ok: boolean;
  avgPrice?: number;
  cumExecQty?: number;
  cumExecValue?: number;
  cumExecFee?: number;
  orderStatus?: string;
}> {
  const env = getApiEnvStatus();
  if (!env.bybitConfigured || !params.orderId) return { ok: false };
  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const activeEnv = params.bybitEnv ?? env.bybitEnv;
  const base = getBybitPrivateBase(env.useTestnet, activeEnv);
  const category = params.market === 'futures' ? 'linear' : 'spot';
  const query = `category=${category}&symbol=${encodeURIComponent(params.symbol)}&orderId=${encodeURIComponent(params.orderId)}`;

  for (const endpoint of ['/v5/order/realtime', '/v5/order/history']) {
    try {
      const ts = String(Date.now());
      const recvWindow = '5000';
      const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${query}`);
      const data = (await fetchJsonWithTimeout(`${base}${endpoint}?${query}`, {
        headers: {
          'X-BAPI-API-KEY': apiKey,
          'X-BAPI-TIMESTAMP': ts,
          'X-BAPI-RECV-WINDOW': recvWindow,
          'X-BAPI-SIGN': sig,
        },
      })) as {
        retCode?: number;
        result?: {
          list?: Array<{
            avgPrice?: string;
            cumExecQty?: string;
            cumExecValue?: string;
            cumExecFee?: string;
            orderStatus?: string;
          }>;
        };
      };
      if (data?.retCode !== 0) continue;
      const item = data.result?.list?.[0];
      if (!item) continue;
      const avgPrice = Number(item.avgPrice || 0);
      const cumExecQty = Number(item.cumExecQty || 0);
      const cumExecValue = Number(item.cumExecValue || 0);
      const cumExecFee = Math.abs(Number(item.cumExecFee || 0));
      if (avgPrice > 0 && cumExecQty > 0) {
        return {
          ok: true,
          avgPrice,
          cumExecQty,
          cumExecValue: cumExecValue > 0 ? cumExecValue : avgPrice * cumExecQty,
          cumExecFee: Number.isFinite(cumExecFee) ? cumExecFee : 0,
          orderStatus: item.orderStatus,
        };
      }
    } catch {
      // try next endpoint
    }
  }
  return { ok: false };
}

/**
 * Fetches Bybit's authoritative closed-pnl record after closing a futures position.
 * Contains exact avgEntryPrice, avgExitPrice, closedPnl (after real exchange & broker fees),
 * and openFee/closeFee when supplied by Bybit v5.
 */
export async function fetchBybitClosedPnl(params: {
  symbol: string;
  orderId?: string;
  startTimeMs: number;
  bybitEnv?: BybitEnv;
}): Promise<{
  ok: boolean;
  record?: {
    orderId: string;
    symbol: string;
    qty: number;
    avgEntryPrice: number;
    avgExitPrice: number;
    closedPnl: number;
    openFee?: number;
    closeFee?: number;
    createdTime: number;
    updatedTime: number;
  };
}> {
  const env = getApiEnvStatus();
  if (!env.bybitConfigured) return { ok: false };
  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const activeEnv = params.bybitEnv ?? env.bybitEnv;
  const base = getBybitPrivateBase(env.useTestnet, activeEnv);
  const start = Math.max(0, Math.floor(params.startTimeMs - 15_000));
  const query = `category=linear&symbol=${encodeURIComponent(params.symbol)}&startTime=${start}&limit=20`;
  try {
    const ts = String(Date.now());
    const recvWindow = '5000';
    const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${query}`);
    const data = (await fetchJsonWithTimeout(`${base}/v5/position/closed-pnl?${query}`, {
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sig,
      },
    })) as {
      retCode?: number;
      result?: {
        list?: Array<{
          orderId?: string;
          symbol?: string;
          closedSize?: string;
          qty?: string;
          avgEntryPrice?: string;
          avgExitPrice?: string;
          closedPnl?: string;
          openFee?: string;
          closeFee?: string;
          createdTime?: string;
          updatedTime?: string;
        }>;
      };
    };
    if (data?.retCode !== 0 || !Array.isArray(data.result?.list) || data.result.list.length === 0) {
      return { ok: false };
    }
    const list = data.result.list;
    const match =
      (params.orderId ? list.find((r) => r.orderId === params.orderId) : undefined) ?? list[0];
    if (!match) return { ok: false };
    const closedPnl = Number(match.closedPnl);
    const avgEntryPrice = Number(match.avgEntryPrice || 0);
    const avgExitPrice = Number(match.avgExitPrice || 0);
    const qty = Number(match.closedSize || match.qty || 0);
    if (!Number.isFinite(closedPnl) || avgEntryPrice <= 0 || avgExitPrice <= 0) {
      return { ok: false };
    }
    const openFeeNum = Number(match.openFee);
    const closeFeeNum = Number(match.closeFee);
    return {
      ok: true,
      record: {
        orderId: String(match.orderId || ''),
        symbol: String(match.symbol || params.symbol),
        qty,
        avgEntryPrice,
        avgExitPrice,
        closedPnl,
        openFee: Number.isFinite(openFeeNum) ? Math.abs(openFeeNum) : undefined,
        closeFee: Number.isFinite(closeFeeNum) ? Math.abs(closeFeeNum) : undefined,
        createdTime: Number(match.createdTime || Date.now()),
        updatedTime: Number(match.updatedTime || Date.now()),
      },
    };
  } catch {
    return { ok: false };
  }
}

export function isTpAlreadyPassedError(message: string): boolean {
  const m = String(message || '').toLowerCase();
  if (!m) return false;
  if (m.includes('should be higher than base_price') || m.includes('should be lower than base_price')) {
    return true;
  }
  return (
    (m.includes('takeprofit') || m.includes('take profit')) &&
    (m.includes('base_price') || m.includes('lastprice') || m.includes('markprice')) &&
    (m.includes('higher than') || m.includes('lower than'))
  );
}

export async function setBybitPositionTp(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  tpPrice: number;
  bybitEnv?: BybitEnv;
  positionIdx?: 0 | 1 | 2;
}): Promise<{ ok: boolean; error?: string; alreadyPassed?: boolean; retCode?: number }> {
  const env = getApiEnvStatus();
  if (!env.bybitConfigured) return { ok: false, error: 'Ключи Bybit не заданы.' };
  await ensureLotRules();
  const rule = getLotRule('bybit', 'futures', params.symbol);
  const roundedTp = roundPriceToTick(params.tpPrice, rule?.tickSize);
  if (Number(roundedTp) <= 0) return { ok: false, error: 'Некорректная цена TP.' };

  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const base = getBybitPrivateBase(env.useTestnet, params.bybitEnv ?? env.bybitEnv);

  const sendTp = async (posIdx: 0 | 1 | 2) => {
    const body = JSON.stringify({
      category: 'linear',
      symbol: params.symbol,
      takeProfit: roundedTp,
      tpTriggerBy: 'LastPrice',
      tpslMode: 'Full',
      positionIdx: posIdx,
    });
    const ts = String(Date.now());
    const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}5000${body}`);
    return (await fetchJsonWithTimeout(`${base}/v5/position/trading-stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': '5000',
        'X-BAPI-SIGN': sig,
      },
      body,
    })) as { retCode?: number; retMsg?: string };
  };

  try {
    const primaryIdx: 0 | 1 | 2 = params.positionIdx ?? 0;
    const hedgeIdx: 1 | 2 = params.side === 'LONG' ? 1 : 2;
    let res = await sendTp(primaryIdx);
    const tpMsgLower = String(res?.retMsg ?? '').toLowerCase();
    if (
      res?.retCode !== 0 &&
      (res?.retCode === 110025 ||
        tpMsgLower.includes('position idx') ||
        tpMsgLower.includes('position mode'))
    ) {
      res = await sendTp(primaryIdx === 0 ? hedgeIdx : 0);
    }
    if (res?.retCode !== 0) {
      const errMsg = res?.retMsg || `Ошибка TP Bybit (${res?.retCode})`;
      return {
        ok: false,
        error: errMsg,
        alreadyPassed: isTpAlreadyPassedError(errMsg),
        retCode: res?.retCode,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: translateExchangeError('bybit', err).message };
  }
}

/**
 * Sets an ironclad exchange-side Stop-Loss strictly at the user's profit floor
 * (e.g. +1.0% TP) when Trailing TP activates, and clears any fixed Take-Profit
 * so profits can run upward without premature capping.
 */
export async function setBybitProfitLockStopLoss(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  slPrice: number;
  bybitEnv?: BybitEnv;
  positionIdx?: 0 | 1 | 2;
}): Promise<{ ok: boolean; slPriceUsed?: number; error?: string; retCode?: number }> {
  const env = getApiEnvStatus();
  if (!env.bybitConfigured) return { ok: false, error: 'Ключи Bybit не заданы.' };
  await ensureLotRules();
  const rule = getLotRule('bybit', 'futures', params.symbol);
  // Round conservatively in favor of guaranteed profit (never worse than user's TP%)
  const roundedSl = roundPriceToTickDirectional(
    params.slPrice,
    rule?.tickSize,
    params.side === 'LONG' ? 'up' : 'down'
  );
  const slNum = Number(roundedSl);
  if (!Number.isFinite(slNum) || slNum <= 0) {
    return { ok: false, error: 'Некорректная цена стоп-лосса прибыли.' };
  }

  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const base = getBybitPrivateBase(env.useTestnet, params.bybitEnv ?? env.bybitEnv);

  const sendSl = async (posIdx: 0 | 1 | 2) => {
    const body = JSON.stringify({
      category: 'linear',
      symbol: params.symbol,
      takeProfit: '0',
      stopLoss: roundedSl,
      slTriggerBy: 'LastPrice',
      tpslMode: 'Full',
      positionIdx: posIdx,
    });
    const ts = String(Date.now());
    const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}5000${body}`);
    return (await fetchJsonWithTimeout(`${base}/v5/position/trading-stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': '5000',
        'X-BAPI-SIGN': sig,
      },
      body,
    })) as { retCode?: number; retMsg?: string };
  };

  try {
    const primaryIdx: 0 | 1 | 2 = params.positionIdx ?? 0;
    const hedgeIdx: 1 | 2 = params.side === 'LONG' ? 1 : 2;
    let res = await sendSl(primaryIdx);
    const msgLower = String(res?.retMsg ?? '').toLowerCase();
    if (
      res?.retCode !== 0 &&
      (res?.retCode === 110025 ||
        msgLower.includes('position idx') ||
        msgLower.includes('position mode'))
    ) {
      res = await sendSl(primaryIdx === 0 ? hedgeIdx : 0);
    }
    if (res?.retCode !== 0) {
      return {
        ok: false,
        error: res?.retMsg || `Ошибка SL-страховки Bybit (${res?.retCode})`,
        retCode: res?.retCode,
      };
    }
    return { ok: true, slPriceUsed: slNum };
  } catch (err) {
    return { ok: false, error: translateExchangeError('bybit', err).message };
  }
}

export interface LiveExchangePosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice?: number;
  unrealisedPnl?: number;
  marginUsdt?: number;
  leverage?: number;
  takeProfit?: number;
  stopLoss?: number;
  createdTime?: number;
  positionIdx?: 0 | 1 | 2;
}

export function isPositionAlreadyClosedError(message: string): boolean {
  const m = String(message || '').toLowerCase();
  return (
    m.includes('position is zero') ||
    m.includes('current position is zero') ||
    m.includes('reduce-only') ||
    m.includes('reduceonly') ||
    m.includes('110017') ||
    m.includes('-2022') ||
    m.includes('truncated to zero') ||
    m.includes('no position') ||
    m.includes('order qty is zero') ||
    m.includes('position size is zero')
  );
}

export async function fetchOpenLivePositions(
  exchange: ExchangeId,
  market: MarketType,
  bybitEnvOverride?: BybitEnv
): Promise<{ ok: boolean; positions?: LiveExchangePosition[]; error?: string }> {
  if (market !== 'futures') {
    return { ok: false, error: 'Авто-синхронизация позиций поддерживается только для фьючерсов.' };
  }
  const env = getApiEnvStatus();

  if (exchange === 'binance') {
    if (!env.binanceConfigured) {
      return { ok: false, error: 'BINANCE_API_KEY / BINANCE_API_SECRET не заданы.' };
    }
    const apiKey = readEnvSecret('BINANCE_API_KEY');
    const apiSecret = readEnvSecret('BINANCE_API_SECRET');
    const base = getBinancePrivateBase('futures', env.useTestnet);
    const query = `timestamp=${Date.now()}&recvWindow=5000`;
    const sig = hmacSha256Hex(apiSecret, query);
    try {
      const rows = (await fetchJsonWithTimeout(
        `${base}/fapi/v2/positionRisk?${query}&signature=${sig}`,
        { headers: { 'X-MBX-APIKEY': apiKey } }
      )) as Array<{
        symbol?: string;
        positionAmt?: string;
        entryPrice?: string;
        unRealizedProfit?: string;
        isolatedMargin?: string;
        leverage?: string;
      }>;
      if (!Array.isArray(rows)) return { ok: false, error: 'Некорректный ответ Binance positionRisk' };
      const positions: LiveExchangePosition[] = [];
      for (const r of rows) {
        const amt = Number(r.positionAmt ?? 0);
        if (!Number.isFinite(amt) || Math.abs(amt) <= 0 || !r.symbol) continue;
        const lev = Number(r.leverage ?? 0);
        const iso = Number(r.isolatedMargin ?? 0);
        positions.push({
          symbol: r.symbol,
          side: amt > 0 ? 'LONG' : 'SHORT',
          qty: Math.abs(amt),
          entryPrice: Number(r.entryPrice ?? 0) || undefined,
          unrealisedPnl: Number(r.unRealizedProfit ?? 0),
          leverage: Number.isFinite(lev) && lev > 0 ? lev : undefined,
          marginUsdt: Number.isFinite(iso) && iso > 0 ? iso : undefined,
        });
      }
      return { ok: true, positions };
    } catch (err) {
      return {
        ok: false,
        error: translateExchangeError('binance', err).message,
      };
    }
  }

  if (!env.bybitConfigured) {
    return { ok: false, error: 'BYBIT_API_KEY / BYBIT_API_SECRET не заданы.' };
  }
  const apiKey = readEnvSecret('BYBIT_API_KEY');
  const apiSecret = readEnvSecret('BYBIT_API_SECRET');
  const base = getBybitPrivateBase(env.useTestnet, bybitEnvOverride ?? env.bybitEnv);
  const ts = String(Date.now());
  const recvWindow = '5000';
  const query = 'category=linear&settleCoin=USDT&limit=50';
  const sig = hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${query}`);
  try {
    const data = (await fetchJsonWithTimeout(`${base}/v5/position/list?${query}`, {
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sig,
      },
    })) as {
      retCode?: number;
      retMsg?: string;
      result?: {
        list?: Array<{
          symbol?: string;
          side?: string;
          size?: string;
          avgPrice?: string;
          unrealisedPnl?: string;
          positionIM?: string;
          positionValue?: string;
          leverage?: string;
          takeProfit?: string;
          stopLoss?: string;
          createdTime?: string;
          positionIdx?: number;
        }>;
      };
    };
    if (data?.retCode !== 0) {
      return {
        ok: false,
        error: translateExchangeError('bybit', data?.retMsg || 'Ошибка чтения позиций Bybit', data?.retCode).message,
      };
    }
    const list = data.result?.list ?? [];
    const positions: LiveExchangePosition[] = [];
    for (const p of list) {
      const qty = Number(p.size ?? 0);
      if (!Number.isFinite(qty) || qty <= 0 || !p.symbol) continue;
      if (p.side !== 'Buy' && p.side !== 'Sell') continue;
      const lev = Number(p.leverage ?? 0);
      const im = Number(p.positionIM ?? 0);
      const tp = Number(p.takeProfit ?? 0);
      const sl = Number(p.stopLoss ?? 0);
      const ct = Number(p.createdTime ?? 0);
      const pIdx = p.positionIdx === 1 || p.positionIdx === 2 ? p.positionIdx : 0;
      positions.push({
        symbol: p.symbol,
        side: p.side === 'Buy' ? 'LONG' : 'SHORT',
        qty,
        entryPrice: Number(p.avgPrice ?? 0) || undefined,
        unrealisedPnl: Number(p.unrealisedPnl ?? 0),
        marginUsdt: Number.isFinite(im) && im > 0 ? im : undefined,
        leverage: Number.isFinite(lev) && lev > 0 ? lev : undefined,
        takeProfit: Number.isFinite(tp) && tp > 0 ? tp : undefined,
        stopLoss: Number.isFinite(sl) && sl > 0 ? sl : undefined,
        createdTime: Number.isFinite(ct) && ct > 0 ? ct : undefined,
        positionIdx: pIdx,
      });
    }
    return { ok: true, positions };
  } catch (err) {
    return {
      ok: false,
      error: translateExchangeError('bybit', err).message,
    };
  }
}

