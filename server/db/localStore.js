/**
 * Local File-based Data Store Adapter for The Brew Room
 * Persists Menu, Stock, Orders, Restocks, and Order ID Sequence in a local JSON database.
 * File stored in /data/cafe_db.json (gitignored).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU_ITEMS } from '../config/menuConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'cafe_db.json');

// Ensure /data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Default initial state
function getDefaultDbState() {
  const stock = {};
  MENU_ITEMS.forEach(item => {
    stock[item.id] = 10;
  });

  return {
    menu: MENU_ITEMS,
    stock,
    orders: [],
    restocks: [],
    meta: {
      lastOrderSeq: 101,
      createdAt: new Date().toISOString()
    }
  };
}

// In-memory cache synced with disk
let dbCache = null;

function readDb() {
  if (process.env.REQUIRE_FIRESTORE === 'true') {
    throw new Error('Local JSON store is disabled when REQUIRE_FIRESTORE=true. Set DATA_STORE=firestore.');
  }

  if (dbCache) return dbCache;

  if (!fs.existsSync(DB_FILE)) {
    dbCache = getDefaultDbState();
    saveDb(dbCache);
    return dbCache;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    dbCache = JSON.parse(raw);

    // Ensure all 12 items exist in stock
    MENU_ITEMS.forEach(item => {
      if (dbCache.stock[item.id] === undefined) {
        dbCache.stock[item.id] = 10;
      }
    });

    if (!dbCache.meta) dbCache.meta = { lastOrderSeq: 101 };
    if (!dbCache.restocks) dbCache.restocks = [];
    if (!dbCache.orders) dbCache.orders = [];

    return dbCache;
  } catch (err) {
    console.error('[LOCAL DB ERROR] Corrupt db file, resetting to default:', err.message);
    dbCache = getDefaultDbState();
    saveDb(dbCache);
    return dbCache;
  }
}

function saveDb(data) {
  try {
    const serialized = JSON.stringify(data, null, 2);
    // Write atomically via temporary file
    const tempFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tempFile, serialized, 'utf8');
    fs.renameSync(tempFile, DB_FILE);
  } catch (err) {
    console.error('[LOCAL DB WRITE ERROR]', err.message);
  }
}

export const localStore = {
  // 1. Menu
  async getMenu() {
    const db = readDb();
    return db.menu || MENU_ITEMS;
  },

  // 2. Stock
  async getStock() {
    const db = readDb();
    return { ...db.stock };
  },

  async updateStock(itemId, units) {
    const db = readDb();
    const prev = db.stock[itemId] || 0;
    db.stock[itemId] = Math.max(0, parseInt(units, 10) || 0);
    saveDb(db);
    return { itemId, previousLevel: prev, currentLevel: db.stock[itemId] };
  },

  async restockItem(itemId, quantityAdded) {
    const db = readDb();
    const prev = db.stock[itemId] || 0;
    const added = Math.max(0, parseInt(quantityAdded, 10) || 0);
    db.stock[itemId] = prev + added;

    const restockEntry = {
      id: `rst_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      timestamp: new Date().toISOString(),
      itemId,
      quantityAdded: added,
      previousLevel: prev,
      newLevel: db.stock[itemId]
    };

    db.restocks.push(restockEntry);
    saveDb(db);
    return restockEntry;
  },

  async resetStock(defaultUnits = 10) {
    const db = readDb();
    MENU_ITEMS.forEach(item => {
      db.stock[item.id] = defaultUnits;
    });
    saveDb(db);
    return { ...db.stock };
  },

  // 3. Order Sequence Counter (A101+)
  async getNextOrderId() {
    const db = readDb();
    const seq = db.meta.lastOrderSeq || 101;
    const orderId = `A${seq}`;
    db.meta.lastOrderSeq = seq + 1;
    saveDb(db);
    return orderId;
  },

  // 4. Orders
  async saveOrder(orderData) {
    const db = readDb();
    const orderRecord = {
      orderId: orderData.orderId,
      timestamp: orderData.timestamp || new Date().toISOString(),
      items: orderData.items || [],
      total: orderData.total || 0,
      waitMinutes: orderData.waitMinutes || 2,
      channel: orderData.channel || 'tap', // 'voice' or 'tap'
      status: orderData.status || 'preparing', // 'preparing', 'ready', 'completed'
      is_sample: Boolean(orderData.is_sample)
    };

    db.orders.push(orderRecord);

    // Also deduct stock for confirmed order
    (orderData.items || []).forEach(i => {
      const id = i.id || (MENU_ITEMS.find(m => m.name === i.name)?.id);
      if (id && db.stock[id] !== undefined) {
        db.stock[id] = Math.max(0, db.stock[id] - (i.qty || 1));
      }
    });

    saveDb(db);
    return orderRecord;
  },

  async updateOrderStatus(orderId, status) {
    const db = readDb();
    const order = db.orders.find(o => o.orderId === orderId);
    if (order) {
      order.status = status;
      saveDb(db);
    }
    return order;
  },

  async getOrders({ includeSample = true, from, to } = {}) {
    const db = readDb();
    let result = db.orders;

    if (!includeSample) {
      result = result.filter(o => !o.is_sample);
    }

    if (from) {
      const fromTime = new Date(from).getTime();
      result = result.filter(o => new Date(o.timestamp).getTime() >= fromTime);
    }

    if (to) {
      const toTime = new Date(to).getTime();
      result = result.filter(o => new Date(o.timestamp).getTime() <= toTime);
    }

    return result;
  },

  // 5. Restocks
  async getRestocks({ from, to } = {}) {
    const db = readDb();
    let result = db.restocks;

    if (from) {
      const fromTime = new Date(from).getTime();
      result = result.filter(r => new Date(r.timestamp).getTime() >= fromTime);
    }

    if (to) {
      const toTime = new Date(to).getTime();
      result = result.filter(r => new Date(r.timestamp).getTime() <= toTime);
    }

    return result;
  },

  // 6. Sample Data Management
  async seedOrders(ordersList) {
    const db = readDb();
    db.orders.push(...ordersList);
    saveDb(db);
    return ordersList.length;
  },

  async clearSampleOrders() {
    const db = readDb();
    const beforeCount = db.orders.length;
    db.orders = db.orders.filter(o => !o.is_sample);
    const deletedCount = beforeCount - db.orders.length;
    saveDb(db);
    return deletedCount;
  }
};
