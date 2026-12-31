import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getAuthStatus,
  handleLogin,
  handleLogout,
  handleSetupOwner,
  requireAuth,
} from './server/auth';
import { botEngine } from './server/botEngine';
import {
  fetchExchangeAccountBalance,
  fetchKlines,
  fetchOrderBook,
  type ExchangeId,
  type KlineInterval,
  type MarketType,
} from './server/exchangeClient';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXCHANGES: ExchangeId[] = ['binance', 'bybit'];
const BOOK_CACHE_TTL_MS = 280;

const bookCache = new Map<
  string,
  { data: Awaited<ReturnType<typeof fetchOrderBook>>; expiresAt: number }
>();

async function fetchCachedBook(
  exchange: ExchangeId,
  symbol: string,
  depth: number,
  market: MarketType
) {
  const key = `${market}:${exchange}:${symbol}:${depth}`;
  const now = Date.now();
  const cached = bookCache.get(key);
  if (cached && cached.expiresAt > now) return cached.data;

  const data = await fetchOrderBook(exchange, symbol, depth, market);
  bookCache.set(key, {
    data,
    expiresAt: Date.now() + (data.error ? 800 : BOOK_CACHE_TTL_MS),
  });
  return data;
}

function parseBookParams(query: Record<string, unknown>) {
  const rawSymbol = String(query.symbol ?? 'BTC').trim().toUpperCase().replace(/\/?USDT$/, '');
  if (!/^[A-Z0-9]{1,12}$/.test(rawSymbol)) return null;

  const market: MarketType = query.market === 'spot' ? 'spot' : 'futures';
  const rawDepth = Number(query.depth ?? 15);
  const depth = Number.isFinite(rawDepth) ? Math.min(50, Math.max(5, Math.floor(rawDepth))) : 15;

  const rawExchanges = String(query.exchanges ?? ALLOWED_EXCHANGES.join(','))
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ExchangeId => ALLOWED_EXCHANGES.includes(s as ExchangeId));

  const exchanges = Array.from(new Set(rawExchanges));
  const rawInterval = Number(query.interval ?? 1000);
  const interval = Number.isFinite(rawInterval)
    ? Math.min(10000, Math.max(500, Math.floor(rawInterval)))
    : 1000;

  return {
    symbol: rawSymbol,
    market,
    depth,
    exchanges: exchanges.length ? exchanges : ALLOWED_EXCHANGES,
    interval,
  };
}

async function fetchSnapshot(
  symbol: string,
  market: MarketType,
  depth: number,
  exchanges: ExchangeId[]
) {
  const books = await Promise.all(
    exchanges.map((ex) => fetchCachedBook(ex, symbol, depth, market))
  );
  return {
    symbol,
    market,
    depth,
    timestamp: Date.now(),
    usdtUsdRate: 1.0,
    books,
  };
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '128kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

// ---- Owner-only authentication ----

app.get('/api/auth/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getAuthStatus(req));
});

app.post('/api/auth/setup', handleSetupOwner);
app.post('/api/auth/login', handleLogin);
app.post('/api/auth/logout', handleLogout);

// ---- Order books (Binance & Bybit only) ----

app.get('/api/books', async (req, res) => {
  const params = parseBookParams(req.query as Record<string, unknown>);
  if (!params) {
    res.status(400).json({ error: 'Некорректный тикер (2–12 латинских символов).' });
    return;
  }
  try {
    const snapshot = await fetchSnapshot(params.symbol, params.market, params.depth, params.exchanges);
    res.setHeader('Cache-Control', 'no-store');
    res.json(snapshot);
  } catch {
    res.status(502).json({ error: 'Не удалось получить стаканы от бирж.' });
  }
});

app.get('/api/stream', async (req, res) => {
  const params = parseBookParams(req.query as Record<string, unknown>);
  if (!params) {
    res.status(400).json({ error: 'Некорректный тикер.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const sendTick = async () => {
    if (closed || inFlight) return;
    inFlight = true;
    const started = Date.now();
    try {
      const snapshot = await fetchSnapshot(
        params.symbol,
        params.market,
        params.depth,
        params.exchanges
      );
      if (!closed) {
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      }
    } catch {
      if (!closed) {
        res.write(`event: stream_error\ndata: ${JSON.stringify({ message: 'Ошибка потока' })}\n\n`);
      }
    } finally {
      inFlight = false;
      if (!closed) {
        const delay = Math.max(250, params.interval - (Date.now() - started));
        timer = setTimeout(sendTick, delay);
      }
    }
  };

  req.on('close', () => {
    closed = true;
    if (timer) clearTimeout(timer);
  });

  await sendTick();
});

// ---- Real-time Top 10 Screener & Klines ----

const klineCache = new Map<
  string,
  { candles: Awaited<ReturnType<typeof fetchKlines>>; expiresAt: number }
>();

app.get('/api/klines', async (req, res) => {
  const exchange: ExchangeId = req.query.exchange === 'binance' ? 'binance' : 'bybit';
  const market: MarketType = req.query.market === 'spot' ? 'spot' : 'futures';
  const symbol = String(req.query.symbol ?? 'BTC').trim().toUpperCase().replace(/\/?USDT$/, '');
  if (!/^[A-Z0-9]{1,12}$/.test(symbol)) {
    res.status(400).json({ error: 'Некорректный тикер.' });
    return;
  }
  const rawInt = String(req.query.interval ?? '1m');
  const interval: KlineInterval =
    rawInt === '3m' ||
    rawInt === '5m' ||
    rawInt === '15m' ||
    rawInt === '30m' ||
    rawInt === '1h' ||
    rawInt === '4h' ||
    rawInt === '1d'
      ? rawInt
      : '1m';
  const rawLimit = Number(req.query.limit ?? 90);
  const limit = Number.isFinite(rawLimit) ? Math.min(300, Math.max(20, Math.floor(rawLimit))) : 90;

  const key = `${exchange}:${market}:${symbol}:${interval}:${limit}`;
  const now = Date.now();
  const cached = klineCache.get(key);
  if (cached && cached.expiresAt > now) {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ exchange, market, symbol, interval, candles: cached.candles, updatedAt: now });
    return;
  }

  try {
    const candles = await fetchKlines(exchange, market, symbol, interval, limit);
    if (candles.length > 0) {
      klineCache.set(key, { candles, expiresAt: Date.now() + 850 });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ exchange, market, symbol, interval, candles, updatedAt: Date.now() });
  } catch {
    res.status(502).json({ error: 'Не удалось загрузить график свечей.' });
  }
});

app.get('/api/screener', requireAuth, (req, res) => {
  const windowSec = Number(req.query.window ?? 0) || undefined;
  res.setHeader('Cache-Control', 'no-store');
  res.json(botEngine.getScreener(windowSec));
});

// ---- Bot & Live API status / controls (owner-only) ----

app.get('/api/bot/status', requireAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(botEngine.getStatus());
});

app.get('/api/bot/account', requireAuth, async (_req, res) => {
  const status = botEngine.getStatus();
  const market = status.config.market;
  const bybitEnv = status.config.bybitEnv;
  const [binance, bybit, synced] = await Promise.all([
    fetchExchangeAccountBalance('binance', market),
    fetchExchangeAccountBalance('bybit', market, bybitEnv),
    botEngine.syncLivePositions({ importMissing: true }),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ market, binance, bybit, synced, status: botEngine.getStatus() });
});

app.post('/api/bot/refresh-top10', requireAuth, async (_req, res) => {
  await botEngine.refreshVolatileTop10();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, status: botEngine.getStatus() });
});

app.post('/api/bot/config', requireAuth, (req, res) => {
  const config = botEngine.updateConfig(req.body ?? {});
  res.json({ ok: true, config, status: botEngine.getStatus() });
});

app.post('/api/bot/start', requireAuth, (_req, res) => {
  botEngine.startBot();
  res.json({ ok: true, status: botEngine.getStatus() });
});

app.post('/api/bot/stop', requireAuth, (_req, res) => {
  botEngine.stopBot();
  res.json({ ok: true, status: botEngine.getStatus() });
});

app.post('/api/bot/reset-error', requireAuth, (_req, res) => {
  botEngine.resetCircuitBreaker();
  res.json({ ok: true, status: botEngine.getStatus() });
});

app.post('/api/bot/volatility/analyze', requireAuth, async (_req, res) => {
  let analysis = botEngine.analyzeUltraScalpVolatility(true);
  if (analysis.candlesCount === 0) {
    await botEngine.refreshVolatileTop10();
    analysis = botEngine.analyzeUltraScalpVolatility(true);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, analysis, status: botEngine.getStatus() });
});

app.post('/api/bot/volatility/apply', requireAuth, (_req, res) => {
  const result = botEngine.applyVolatilityProposal();
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.ok ? 200 : 400).json({ ...result, status: botEngine.getStatus() });
});

app.post('/api/bot/volatility/dismiss', requireAuth, (_req, res) => {
  const result = botEngine.dismissVolatilityProposal();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...result, status: botEngine.getStatus() });
});

app.post('/api/bot/close-position', requireAuth, async (req, res) => {
  const id = String(req.body?.id ?? '');
  const forceLocal = Boolean(req.body?.forceLocal);
  if (!id) {
    res.status(400).json({ ok: false, error: 'Не указан ID позиции.' });
    return;
  }
  const result = await botEngine.closePositionInternal(id, forceLocal ? 'external' : 'manual', {
    forceLocal,
  });
  res.status(result.ok ? 200 : 400).json({ ...result, status: botEngine.getStatus() });
});

app.post('/api/bot/close-all', requireAuth, async (req, res) => {
  const forceLocal = Boolean(req.body?.forceLocal);
  const result = await botEngine.closeAllPositions({ forceLocal });
  res.json({ ok: result.errors.length === 0, ...result, status: botEngine.getStatus() });
});

app.post('/api/bot/manual-trade', requireAuth, async (req, res) => {
  const exchange =
    req.body?.exchange === 'binance' || req.body?.exchange === 'bybit'
      ? req.body.exchange
      : undefined;
  const side = req.body?.side === 'SHORT' ? 'SHORT' : 'LONG';
  const symbol = String(req.body?.symbol ?? 'BTC').trim().toUpperCase().replace('/', '');
  if (!/^[A-Z0-9]{1,14}$/.test(symbol)) {
    res.status(400).json({ ok: false, error: 'Некорректный тикер.' });
    return;
  }
  const result = await botEngine.manualOpenTrade({ exchange, symbol, side });
  res.status(result.ok ? 200 : 400).json({ ...result, status: botEngine.getStatus() });
});

app.post('/api/bot/reset-demo', requireAuth, (req, res) => {
  botEngine.resetDemo(req.body?.startBalance);
  res.json({ ok: true, status: botEngine.getStatus() });
});

app.post('/api/bot/manual-cascades', requireAuth, (req, res) => {
  const exchange: ExchangeId =
    req.body?.exchange === 'binance' || req.body?.exchange === 'bybit'
      ? req.body.exchange
      : botEngine.getStatus().config.exchange;
  const market: MarketType =
    req.body?.market === 'spot' || req.body?.market === 'futures'
      ? req.body.market
      : botEngine.getStatus().config.market;
  const side = req.body?.side === 'SHORT' ? 'SHORT' : 'LONG';
  const symbol = String(req.body?.symbol ?? '').trim().toUpperCase();
  const result = botEngine.addManualCascade({
    exchange,
    market,
    symbol,
    side,
    price: Number(req.body?.price),
    triggerPct: Number(req.body?.triggerPct ?? 2.0),
    takeProfitPct: Number(req.body?.takeProfitPct ?? botEngine.getStatus().config.takeProfitPct),
    stopLossPct: Number(req.body?.stopLossPct ?? 0),
    anchorTime: req.body?.anchorTime !== undefined ? Number(req.body.anchorTime) : undefined,
  });
  res.status(result.ok ? 200 : 400).json({ ...result, status: botEngine.getStatus() });
});

app.patch('/api/bot/manual-cascades/:id', requireAuth, (req, res) => {
  const id = String(req.params.id ?? '');
  const result = botEngine.updateManualCascade(id, req.body ?? {});
  res.status(result.ok ? 200 : 400).json({ ...result, status: botEngine.getStatus() });
});

app.delete('/api/bot/manual-cascades/:id', requireAuth, (req, res) => {
  const id = String(req.params.id ?? '');
  const result = botEngine.deleteManualCascade(id);
  res.status(result.ok ? 200 : 404).json({ ...result, status: botEngine.getStatus() });
});

async function startServer() {
  const port = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  botEngine.startLoop();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ErosTrading Binance/Bybit server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
