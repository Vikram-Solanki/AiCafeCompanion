/**
 * Deterministic Sample History Generator for John's Autonomous Café
 * Generates ~12 months of realistic café order history (is_sample = true)
 * using a seeded PRNG for 100% reproducible data.
 * 
 * Run with: npm run seed
 * Reset with: npm run seed:reset
 */

import { localStore } from './localStore.js';
import { firestoreStore } from './firestoreStore.js';
import { db } from './index.js';
import { MENU_ITEMS } from '../config/menuConfig.js';

// Determine active data store
const activeStoreType = (process.env.DATA_STORE || (process.env.NODE_ENV === 'production' ? 'firestore' : 'local')).toLowerCase().trim();

// Seeded PRNG (Mulberry32) for repeatable data generation
function createPrng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 12 Items categorized
const HOT_DRINKS = MENU_ITEMS.filter(i => i.category === 'Hot Brew');
const COLD_DRINKS = MENU_ITEMS.filter(i => i.category === 'Cold Brew');
const FOOD_ITEMS = MENU_ITEMS.filter(i => i.isFood);

// Top sellers: Cappuccino, Masala Chai Latte
// Slow seller: Classic Pancake
const TOP_SELLER_IDS = ['cappuccino', 'masala_chai_latte'];
const SLOW_SELLER_ID = 'classic_pancake';

export async function generateSampleData() {
  const prng = createPrng(424242); // Fixed seed
  const orders = [];
  const dailySummaries = [];
  let sampleOrderNum = 1000;

  console.log(`🌱 Generating 12 months of realistic sample café orders for [${activeStoreType}] store...`);

  // Generate for past 365 days up to today
  const now = new Date();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  for (let dayOffset = 365; dayOffset >= 1; dayOffset--) {
    const currentDate = new Date(now.getTime() - (dayOffset * ONE_DAY_MS));
    const dayOfWeek = currentDate.getDay(); // 0 = Sunday, 6 = Saturday
    const month = currentDate.getMonth();   // 0 = Jan, 11 = Dec
    const dateStr = currentDate.toISOString().split('T')[0];
    const dayTimestamp = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate(), 12, 0, 0).toISOString();

    const isWeekend = (dayOfWeek === 0 || dayOfWeek === 6);

    // 60 to 140 orders per day (weekends ~35% busier)
    const baseMin = isWeekend ? 85 : 60;
    const baseMax = isWeekend ? 140 : 105;
    const dailyOrderCount = Math.floor(baseMin + prng() * (baseMax - baseMin));

    // Daily summary structure for Firestore (~365 documents total)
    const dailySummary = {
      id: dateStr,
      date: dateStr,
      timestamp: dayTimestamp,
      is_sample: true,
      is_daily_summary: true,
      orderCount: dailyOrderCount,
      revenue: 0,
      totalWaitMinutes: 0,
      channels: { voice: 0, tap: 0 },
      hours: Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        orderCount: 0,
        revenue: 0,
        itemCounts: {}
      })),
      itemTotals: {}
    };

    // Simulated sold-out days for popular items (approx 2 days per month)
    const isCappuccinoSoldOutDay = (prng() < 0.05);

    // Seasonality factors:
    // Summer (Apr-July: months 3-6): Cold drinks 2.2x
    // Winter (Nov-Feb: months 10,11,0,1): Hot drinks 2.2x
    const isSummer = (month >= 3 && month <= 6);
    const isWinter = (month === 10 || month === 11 || month === 0 || month === 1);

    const coldWeight = isSummer ? 2.3 : (isWinter ? 0.6 : 1.1);
    const hotWeight = isWinter ? 2.4 : (isSummer ? 0.6 : 1.2);

    for (let o = 0; o < dailyOrderCount; o++) {
      sampleOrderNum++;
      const orderId = `S${sampleOrderNum}`;

      // Realistic hour distribution: Morning rush (8-11), Lunch (12-15), Evening (17-19)
      const hourRoll = prng();
      let hour;
      if (hourRoll < 0.38) {
        hour = Math.floor(8 + prng() * 3); // 8, 9, 10
      } else if (hourRoll < 0.72) {
        hour = Math.floor(12 + prng() * 3); // 12, 13, 14
      } else if (hourRoll < 0.90) {
        hour = Math.floor(17 + prng() * 3); // 17, 18, 19
      } else {
        hour = Math.floor(11 + prng() * 2); // 11, 15, 16
      }

      const minute = Math.floor(prng() * 60);
      const second = Math.floor(prng() * 60);

      const orderTimestamp = new Date(currentDate);
      orderTimestamp.setHours(hour, minute, second, 0);

      // Select items for this order (1 to 3 items)
      const itemsInOrderCount = prng() < 0.70 ? 1 : (prng() < 0.90 ? 2 : 3);
      const orderItems = [];

      for (let i = 0; i < itemsInOrderCount; i++) {
        // Decide category based on seasonality
        const catRoll = prng();
        let candidatePool;

        if (catRoll < 0.45 * hotWeight / (hotWeight + coldWeight)) {
          candidatePool = HOT_DRINKS;
        } else if (catRoll < 0.85) {
          candidatePool = COLD_DRINKS;
        } else {
          candidatePool = FOOD_ITEMS;
        }

        // Weighted item selection inside pool
        let selectedItem;
        const subRoll = prng();

        if (candidatePool === HOT_DRINKS) {
          if (isCappuccinoSoldOutDay && hour >= 13) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'signature_filter_coffee');
          } else if (subRoll < 0.42) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'cappuccino');
          } else if (subRoll < 0.75) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'masala_chai_latte');
          } else if (subRoll < 0.90) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'signature_filter_coffee');
          } else {
            selectedItem = MENU_ITEMS.find(m => m.id === 'americano_espresso');
          }
        } else if (candidatePool === COLD_DRINKS) {
          if (subRoll < 0.55) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'classic_cold_coffee');
          } else if (subRoll < 0.82) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'classic_cold_brew');
          } else {
            selectedItem = MENU_ITEMS.find(m => m.id === 'classic_lemonade');
          }
        } else {
          if (subRoll < 0.35) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'paneer_tikka_sandwich');
          } else if (subRoll < 0.65) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'tandoori_chicken_sandwich');
          } else if (subRoll < 0.88) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'chilli_cheese_garlic_toast');
          } else if (subRoll < 0.96) {
            selectedItem = MENU_ITEMS.find(m => m.id === 'chicken_cheese_toasties');
          } else {
            selectedItem = MENU_ITEMS.find(m => m.id === SLOW_SELLER_ID);
          }
        }

        if (!selectedItem) selectedItem = MENU_ITEMS[0];

        const qty = prng() < 0.85 ? 1 : 2;

        orderItems.push({
          id: selectedItem.id,
          name: selectedItem.name,
          category: selectedItem.category,
          type: selectedItem.type,
          isFood: selectedItem.isFood,
          price: selectedItem.price,
          qty,
          subtotal: selectedItem.price * qty
        });
      }

      // Calculate total & wait minutes
      const total = orderItems.reduce((acc, curr) => acc + curr.subtotal, 0);
      const waitMinutes = orderItems.reduce((acc, curr) => acc + (curr.isFood ? 5 : 2) * curr.qty, 0);

      // Channel: ~40% voice, ~60% tap
      const channel = prng() < 0.40 ? 'voice' : 'tap';

      // Aggregate into daily summary
      dailySummary.revenue += total;
      dailySummary.totalWaitMinutes += waitMinutes;
      if (channel === 'voice') dailySummary.channels.voice++;
      else dailySummary.channels.tap++;

      const hBucket = dailySummary.hours[hour];
      hBucket.orderCount++;
      hBucket.revenue += total;

      orderItems.forEach(item => {
        if (!hBucket.itemCounts[item.id]) {
          hBucket.itemCounts[item.id] = { qty: 0, revenue: 0 };
        }
        hBucket.itemCounts[item.id].qty += item.qty;
        hBucket.itemCounts[item.id].revenue += item.subtotal;

        if (!dailySummary.itemTotals[item.id]) {
          dailySummary.itemTotals[item.id] = {
            id: item.id,
            name: item.name,
            category: item.category,
            type: item.type,
            qty: 0,
            revenue: 0
          };
        }
        dailySummary.itemTotals[item.id].qty += item.qty;
        dailySummary.itemTotals[item.id].revenue += item.subtotal;
      });

      orders.push({
        orderId,
        timestamp: orderTimestamp.toISOString(),
        items: orderItems,
        total,
        waitMinutes,
        channel,
        status: 'completed',
        is_sample: true
      });
    }

    dailySummaries.push(dailySummary);
  }

  // Branch based on active data store
  if (activeStoreType === 'firestore') {
    console.log(`📦 Writing ${dailySummaries.length} daily summary documents to Firestore (collection: daily_summaries)...`);
    // Safe to run twice: uses fixed date IDs (YYYY-MM-DD) to overwrite documents
    const written = await firestoreStore.seedDailySummaries(dailySummaries);
    console.log(`✅ Successfully seeded ${written} daily summary documents into Firestore!`);
    return written;
  } else {
    // Local JSON Store: write full orders
    console.log(`📦 Writing ${orders.length} orders into local JSON file store...`);
    await localStore.clearSampleOrders();
    await localStore.seedOrders(orders);
    console.log(`✅ Successfully generated and saved ${orders.length} sample orders across 12 months locally!`);
    return orders.length;
  }
}

// Reset sample orders
export async function resetSampleData() {
  console.log(`🧹 Clearing sample order history from [${activeStoreType}] store...`);
  if (activeStoreType === 'firestore') {
    const removed = await firestoreStore.clearSampleOrders();
    console.log(`✅ Cleared Firestore sample daily summaries. Real orders preserved.`);
    return removed;
  } else {
    const removed = await localStore.clearSampleOrders();
    console.log(`✅ Removed ${removed} sample orders locally. Real live orders and stock preserved.`);
    return removed;
  }
}

// CLI Execution check
if (process.argv[1]?.endsWith('seed.js')) {
  const isReset = process.argv.includes('--reset');
  if (isReset) {
    resetSampleData().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
  } else {
    generateSampleData().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
  }
}

// CLI Execution check
if (process.argv[1]?.endsWith('seed.js')) {
  const isReset = process.argv.includes('--reset');
  if (isReset) {
    resetSampleData().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
  } else {
    generateSampleData().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
  }
}
