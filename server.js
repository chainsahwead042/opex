require('dotenv').config();
const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');
const cron       = require('node-cron');
const path       = require('path');

const { initDB }            = require('./db/database');
const authRoutes            = require('./routes/auth');
const platformRoutes        = require('./routes/platforms');
const taskRoutes            = require('./routes/tasks');
const billingRoutes         = require('./routes/billing');
const { resetMonthlyCredits } = require('./services/usage');
const { startPolling }      = require('./services/polling');

// ── Allowed frontend origins ──────────────────────────────────────────────
// Set FRONTEND_URL in your Railway env vars once Vercel gives you a domain
const ALLOWED_ORIGINS = [
  process.env.FRONTEND_URL,               // e.g. https://opex.vercel.app
  process.env.FRONTEND_URL_CUSTOM,        // e.g. https://opex.io  (if you have a custom domain)
  'http://localhost:3001',                // local frontend dev
].filter(Boolean);

const app    = express();
const server = http.createServer(app);

// ── Socket.io with strict origin ─────────────────────────────────────────
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
    credentials: true
  }
});

// ── Security headers (helmet) ─────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false  // API only — no HTML served here
}));

// ── CORS — only your frontend domain is allowed ───────────────────────────
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (server-to-server, Postman in dev)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    callback(new Error(`CORS blocked: ${origin} is not allowed`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-key']
}));

// ── Rate limiting ─────────────────────────────────────────────────────────
// Global: 200 req per 15 min per IP
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, slow down' }
}));

// Auth endpoints: stricter — 20 attempts per 15 min (brute force protection)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many login attempts' }
});

// Task endpoints: 60 per 15 min (stop credit drain abuse)
const taskLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Task rate limit reached' }
});

// ── Body parsers ──────────────────────────────────────────────────────────
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));

// ── Make io accessible in routes ──────────────────────────────────────────
app.set('io', io);

// ── Health check (no auth needed) ────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

// ── API Routes ────────────────────────────────────────────────────────────
app.use('/api/auth',      authLimiter, authRoutes);
app.use('/api/platforms', platformRoutes);
app.use('/api/tasks',     taskLimiter, taskRoutes);
app.use('/api/billing',   billingRoutes);

// ── 404 for anything else (no HTML fallback — this is API only) ───────────
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ── Global error handler ──────────────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err.message && err.message.startsWith('CORS blocked')) {
    return res.status(403).json({ error: err.message });
  }
  console.error('[ERROR]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Socket.io ─────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[WS] Client connected: ${socket.id}`);

  socket.on('join', (userId) => {
    socket.join(`user:${userId}`);
    console.log(`[WS] User ${userId} joined room`);
  });

  socket.on('disconnect', () => {
    console.log(`[WS] Client disconnected: ${socket.id}`);
  });
});

// ── Cron: reset credits on 1st of every month ────────────────────────────
cron.schedule('0 0 1 * *', async () => {
  console.log('[CRON] Resetting monthly credits...');
  try {
    const count = resetMonthlyCredits();
    console.log(`[CRON] Reset ${count} users`);
  } catch (err) {
    console.error('[CRON] Failed:', err.message);
  }
});

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 4000;

async function start() {
  try {
    await initDB();
    console.log('[DB] SQLite initialised');

    server.listen(PORT, () => {
      console.log(`[SERVER] Opex API running on port ${PORT}`);
      console.log(`[SERVER] Allowed origins: ${ALLOWED_ORIGINS.join(', ')}`);
    });

    startPolling(io);
    console.log('[POLL] Message polling started');
  } catch (err) {
    console.error('[FATAL]', err);
    process.exit(1);
  }
}

start();
