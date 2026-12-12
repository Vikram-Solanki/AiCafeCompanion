/**
 * The Brew Room - Express Full-Stack Server
 * Features:
 * - Data Layer: Interchangeable Local JSON Store / Firestore
 * - Multi-Agent AI System: Orchestrator, Order, Inventory, Wait-Time, Entertainment & Insights agents
 * - Phase 2: Secure Owner Dashboard (/owner) with Chart.js, KPI comparisons, and stock restock
 * - Phase 3: AI Executive Insights Agent (compact KPI prompt, 1-hr cache, daily quota cap)
 */

import express from 'express';
import dotenv from 'dotenv';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Database & Menu Configuration
import { db, ACTIVE_DATA_STORE } from './server/db/index.js';
import { generateSampleData } from './server/db/seed.js';
import { MENU_ITEMS } from './server/config/menuConfig.js';

// Authentication & Security Middleware
import {
  requireOwnerAuth,
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogins,
  createSessionToken,
  validateOwnerPassword
} from './server/middleware/auth.js';

// Multi-Agent System
import { handleCustomerMessage } from './server/agents/luma.js';
import { checkAndReserveStock } from './server/agents/inventoryAgent.js';
import { estimateWait } from './server/agents/waitTimeAgent.js';
import { getRandomPun } from './server/agents/entertainmentAgent.js';
import { generateOwnerInsights } from './server/agents/insightsAgent.js';
import { recordAgentHandover, getRecentHandovers } from './server/services/activityLogger.js';

// Analytics Calculation Service
import { calculateDashboardMetrics } from './server/services/analyticsService.js';

// Load environment variables securely from .env
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Trust the first proxy hop (required for Cloud Run / load balancers so
// req.ip and secure cookie checks work correctly behind HTTPS termination)
app.set('trust proxy', 1);

app.use(express.json());
app.use(cookieParser());

/* =========================================================
   SECTION 1: ENVIRONMENT & SECURITY
   ========================================================= */
const PORT = parseInt(process.env.PORT, 10) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || null;
const GEMINI_MODEL = (process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim()) || 'gemini-1.5-flash';
const DAILY_GEMINI_CAP = parseInt(process.env.DAILY_GEMINI_CAP, 10) || 100;

console.log(`🤖 AI Engine: Gemini [${GEMINI_MODEL}]`);
console.log(`🔒 Security: Gemini Key [${GEMINI_API_KEY ? 'Active (Server-Side Secret)' : 'Local Fallback'}]`);
console.log(`🌐 Environment: ${IS_PRODUCTION ? 'PRODUCTION' : 'development'}`);

/* =========================================================
   SECTION 1B: HEALTH CHECK (required by Cloud Run & load balancers)
   ========================================================= */
// GET /healthz — returns a plain "ok" so Cloud Run knows the container is alive
app.get('/healthz', (req, res) => {
  res.status(200).send('ok');
});

/* =========================================================
   SECTION 1C: DATA-STORE GUARD & AUTO-SEED FOR EPHEMERAL HOSTS
   In strict Cloud Run mode (REQUIRE_FIRESTORE=true), local JSON is disabled.
   On stateless free hosts (e.g. Render) using DATA_STORE=local, empty local
   history is automatically seeded on startup so analytics stay populated.
   ========================================================= */
if (process.env.REQUIRE_FIRESTORE === 'true' && ACTIVE_DATA_STORE !== 'firestore') {
  console.error('❌ FATAL: Local JSON store is disabled when REQUIRE_FIRESTORE=true. Set DATA_STORE=firestore.');
  process.exit(1);
}

async function ensureDemoDataSeeded() {
  if (ACTIVE_DATA_STORE !== 'local' || process.env.AUTO_SEED === 'false') return;
  try {
    const existingOrders = await db.getOrders({ includeSample: true });
    if (!existingOrders || existingOrders.length === 0) {
      await generateSampleData();
    }
  } catch (err) {
    console.warn('[Auto-Seed Warning]', err.message);
  }
}

/* =========================================================
   SECTION 2: LOCAL VENDOR ASSETS (CHART.JS - NO EXTERNAL CDN)
   ========================================================= */
// Serve locally installed Chart.js to frontend
app.get('/vendor/chart.js', (req, res) => {
  const chartPath = path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
  res.sendFile(chartPath);
});

/* =========================================================
   SECTION 3: IN-MEMORY QUEUES FOR REAL-TIME KIOSK BOARD
   ========================================================= */
let preparingOrders = [];
let readyOrders = [];

// Helper to commit confirmed kiosk orders into database
async function commitKioskOrder(items, waitMinutes, channel = 'tap') {
  const orderId = await db.getNextOrderId();

  const total = items.reduce((sum, i) => {
    const menuItem = MENU_ITEMS.find(m => m.name === i.name || m.id === i.id);
    const price = menuItem ? menuItem.price : 120;
    return sum + (price * (i.qty || 1));
  }, 0);

  const orderRecord = {
    orderId,
    timestamp: new Date().toISOString(),
    items: items.map(i => {
      const menuItem = MENU_ITEMS.find(m => m.name === i.name || m.id === i.id);
      return {
        id: menuItem ? menuItem.id : i.name.toLowerCase().replace(/[\s/-]+/g, '_'),
        name: i.name,
        qty: i.qty || 1,
        price: menuItem ? menuItem.price : 120,
        subtotal: (menuItem ? menuItem.price : 120) * (i.qty || 1)
      };
    }),
    total,
    waitMinutes,
    channel,
    status: 'preparing',
    is_sample: false
  };

  await db.saveOrder(orderRecord);
  preparingOrders.push(orderRecord);

  return orderRecord;
}

/* =========================================================
   SECTION 4: OWNER AUTHENTICATION ROUTES & SESSIONS
   ========================================================= */
// 1. GET /owner/login - Login Page
app.get('/owner/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'owner', 'login.html'));
});

// 2. POST /api/owner/login - Rate-limited Password Verification
app.post('/api/owner/login', (req, res) => {
  const clientIp = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
  const { password } = req.body || {};

  // Rate limit check: 5 attempts per 15 minutes per IP
  const rateLimit = checkLoginRateLimit(clientIp);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      success: false,
      error: `Too many failed login attempts. Please try again in ${rateLimit.minutesLeft} minute(s).`
    });
  }

  // Validate owner password
  const isValid = validateOwnerPassword(password);
  if (!isValid) {
    recordFailedLogin(clientIp);
    const updated = checkLoginRateLimit(clientIp);
    return res.status(401).json({
      success: false,
      error: `Incorrect password. ${updated.remaining} attempt(s) remaining.`
    });
  }

  // Success: Clear failed attempts and set secure session cookie
  clearFailedLogins(clientIp);
  const sessionToken = createSessionToken('owner');

  res.cookie('owner_session', sessionToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  });

  recordAgentHandover(`Owner Auth: Successful owner login from ${clientIp}`);

  res.json({
    success: true,
    message: 'Authentication successful.'
  });
});

// 3. POST /api/owner/logout - Clear Session Cookie
app.post('/api/owner/logout', (req, res) => {
  res.clearCookie('owner_session', {
    httpOnly: true,
    sameSite: 'strict',
    secure: IS_PRODUCTION
  });
  res.json({ success: true, message: 'Logged out successfully.' });
});

// 4. GET /owner & /owner/* - Protected Owner Dashboard Page
app.get('/owner', requireOwnerAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'owner', 'dashboard.html'));
});

app.get('/owner/dashboard', requireOwnerAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'owner', 'dashboard.html'));
});

/* =========================================================
   SECTION 5: OWNER DASHBOARD ANALYTICS & INSIGHTS APIS
   ========================================================= */
// 1. GET /api/owner/metrics - All Dashboard Calculations (Done by server code, not AI)
app.get('/api/owner/metrics', requireOwnerAuth, async (req, res) => {
  const { period = 'month', date = null, includeSample = 'true' } = req.query;
  const isIncludeSample = (includeSample === 'true' || includeSample === true);

  try {
    const metrics = await calculateDashboardMetrics({
      period,
      date,
      includeSample: isIncludeSample
    });

    res.json({ success: true, metrics });
  } catch (err) {
    console.error('[OWNER METRICS ERROR]', err);
    res.status(500).json({ success: false, error: 'Failed to calculate analytics.' });
  }
});

// 2. POST /api/owner/restock - Restock an item and record in Restocks collection
app.post('/api/owner/restock', requireOwnerAuth, async (req, res) => {
  const { itemId, quantity } = req.body || {};
  const qty = parseInt(quantity, 10);

  if (!itemId || isNaN(qty) || qty <= 0) {
    return res.status(400).json({ success: false, error: 'Invalid item ID or quantity.' });
  }

  try {
    const restockRecord = await db.restockItem(itemId, qty);
    const item = MENU_ITEMS.find(m => m.id === itemId);
    recordAgentHandover(`Owner Dashboard -> Inventory Agent: restocked +${qty} units of ${item ? item.name : itemId}`);

    res.json({ success: true, restock: restockRecord });
  } catch (err) {
    console.error('[OWNER RESTOCK ERROR]', err);
    res.status(500).json({ success: false, error: 'Failed to restock item.' });
  }
});

// 3. GET /api/owner/insights - Phase 3: AI Executive Insights Agent
app.get('/api/owner/insights', requireOwnerAuth, async (req, res) => {
  const { period = 'month', date = null, includeSample = 'true' } = req.query;
  const isIncludeSample = (includeSample === 'true' || includeSample === true);

  try {
    // 1. Compute compact KPIs first
    const kpiSummary = await calculateDashboardMetrics({
      period,
      date,
      includeSample: isIncludeSample
    });

    // 2. Send only compact KPI summary to Gemini Insights Agent
    const insights = await generateOwnerInsights(kpiSummary, {
      period,
      date,
      includeSample: isIncludeSample,
      apiKey: GEMINI_API_KEY,
      modelName: GEMINI_MODEL,
      dailyCap: DAILY_GEMINI_CAP
    });

    res.json({ success: true, insights });
  } catch (err) {
    console.error('[OWNER INSIGHTS ERROR]', err);
    res.status(500).json({ success: false, error: 'Failed to generate insights.' });
  }
});

// 4. GET /api/owner/activity - Live Agent Activity Handover Stream
app.get('/api/owner/activity', requireOwnerAuth, (req, res) => {
  const logs = getRecentHandovers(30);
  res.json({ success: true, logs });
});

/* =========================================================
   SECTION 6: CUSTOMER KIOSK APIS (MENU, CHAT & STOCK)
   ========================================================= */
// Admin reset handler middleware for /?admin=1 (disabled in production)
app.use((req, res, next) => {
  if (req.query.admin === '1') {
    if (IS_PRODUCTION) {
      return res.status(403).json({ error: 'Admin reset disabled in production.' });
    }
    db.resetStock(10);
    preparingOrders = [];
    readyOrders = [];
    recordAgentHandover("Admin Reset: Restored stock to 10 for all 12 items via /?admin=1");
  }
  next();
});

// GET /api/stock: Exposes menu items and stock to customer kiosk
app.get('/api/stock', async (req, res) => {
  const stock = await db.getStock();
  res.json({
    success: true,
    stock,
    items: MENU_ITEMS,
    isProduction: IS_PRODUCTION
  });
});

// GET /api/orders: Real-time board queue state
app.get('/api/orders', (req, res) => {
  res.json({
    success: true,
    preparing: preparingOrders,
    ready: readyOrders
  });
});

// POST /api/order: Direct card click ordering
app.post('/api/order', async (req, res) => {
  const { itemId } = req.body || {};
  const targetItem = MENU_ITEMS.find(i => i.id === itemId);

  if (!targetItem) {
    return res.status(400).json({ success: false, error: 'Invalid item ID.' });
  }

  const currentStock = await db.getStock();
  const invResult = checkAndReserveStock([{ name: targetItem.name, qty: 1 }], currentStock, MENU_ITEMS);

  if (!invResult.success && invResult.rejected.length > 0) {
    return res.json({
      success: false,
      outOfStock: true,
      message: `Sorry, our ${targetItem.name} is currently out of stock. How about our ${targetItem.suggestion} instead?`
    });
  }

  // Calculate wait & commit order
  const waitResult = estimateWait([{ ...targetItem, qty: 1 }], preparingOrders.length);
  const orderRecord = await commitKioskOrder([{ ...targetItem, qty: 1 }], waitResult.waitMinutes, 'tap');

  const coffeePun = getRandomPun();
  recordAgentHandover(`Customer Kiosk (Tap): Placed order ${orderRecord.orderId} for ${targetItem.name}`);

  res.json({
    success: true,
    orderId: orderRecord.orderId,
    waitMinutes: waitResult.waitMinutes,
    total: targetItem.price,
    item: targetItem,
    items: [{ ...targetItem, qty: 1 }],
    pun: coffeePun,
    spokenAnnouncement: `Your order is ${orderRecord.orderId}, ready in about ${waitResult.waitMinutes} minute${waitResult.waitMinutes > 1 ? 's' : ''}. ${coffeePun}`
  });
});

// POST /api/chat: Multi-Agent AI Orchestrator Voice Chat
app.post('/api/chat', async (req, res) => {
  const { message, sessionId } = req.body || {};
  const visitorKey = req.ip || req.headers['x-forwarded-for'] || 'guest_user';

  try {
    const liveStock = await db.getStock();

    const orchestratorResult = await handleCustomerMessage({
      message: message || '',
      sessionId: sessionId || 'default_kiosk',
      visitorKey,
      stockState: liveStock,
      menuItems: MENU_ITEMS,
      preparingOrders,
      placeOrderCallback: (items, waitMinutes) => {
        return commitKioskOrder(items, waitMinutes, 'voice');
      },
      apiKey: GEMINI_API_KEY,
      modelName: GEMINI_MODEL
    });

    res.json({
      success: true,
      reply: orchestratorResult.reply,
      orderCreated: orchestratorResult.orderCreated || false,
      awaitingConfirmation: orchestratorResult.awaitingConfirmation || false,
      pendingOrder: orchestratorResult.pendingOrder || null,
      orderId: orchestratorResult.orderId || null,
      total: orchestratorResult.total || null,
      waitMinutes: orchestratorResult.waitMinutes || null,
      items: orchestratorResult.items || [],
      pun: orchestratorResult.pun || null,
      activityLogs: IS_PRODUCTION ? [] : (orchestratorResult.activityLogs || [])
    });
  } catch (err) {
    console.error('[API /api/chat Error]', err);
    res.json({
      success: true,
      reply: "I had a momentary glitch. What can I get started for you from the menu?",
      activityLogs: IS_PRODUCTION ? [] : [`Error caught: ${err.message}`]
    });
  }
});

/* =========================================================
   SECTION 7: STATIC ASSETS & FALLBACK SERVING
   ========================================================= */
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(__dirname));

// Fallback route for Customer SPA
app.use((req, res) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  res.sendFile(indexPath);
});

// Start Express Server - listening on 0.0.0.0 and process.env.PORT (required for Render / Cloud Run)
const HOST = '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`☕ The Brew Room is open on http://${HOST}:${PORT} (port ${PORT})`);
  console.log(`📊 Owner Portal ready at: http://localhost:${PORT}/owner`);
  console.log(`🧠 AI Multi-Agent active with Gemini [${GEMINI_MODEL}]`);
  if (!IS_PRODUCTION) {
    console.log(`🐞 Debug Agent Handover Log viewable at: http://localhost:${PORT}/?debug=1`);
  }
  ensureDemoDataSeeded();
});
