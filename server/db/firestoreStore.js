/**
 * Google Cloud Firestore Data Store Adapter for John's Autonomous Café
 * Ready to use once Google Cloud credentials are added to the environment.
 * Implements the exact same collection interface as localStore.
 */

import { MENU_ITEMS } from '../config/menuConfig.js';

let firestoreInstance = null;

// Lazy initialization of Firestore SDK if credentials exist
async function getFirestoreDb() {
  if (firestoreInstance) return firestoreInstance;

  try {
    const { Firestore } = await import('@google-cloud/firestore');
    firestoreInstance = new Firestore();
    return firestoreInstance;
  } catch (err) {
    console.warn('[FIRESTORE WARNING] @google-cloud/firestore not installed or credentials missing. Falling back to local store structure.');
    return null;
  }
}

export const firestoreStore = {
  async getMenu() {
    const db = await getFirestoreDb();
    if (!db) return MENU_ITEMS;

    try {
      const snap = await db.collection('menu').get();
      if (snap.empty) return MENU_ITEMS;
      return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (e) {
      console.error('[FIRESTORE GET MENU ERROR]', e.message);
      return MENU_ITEMS;
    }
  },

  async getStock() {
    const db = await getFirestoreDb();
    if (!db) {
      const fallback = {};
      MENU_ITEMS.forEach(i => fallback[i.id] = 10);
      return fallback;
    }

    try {
      const snap = await db.collection('stock').get();
      const stock = {};
      snap.forEach(doc => { stock[doc.id] = doc.data().units || 0; });
      return stock;
    } catch (e) {
      console.error('[FIRESTORE GET STOCK ERROR]', e.message);
      return {};
    }
  },

  async updateStock(itemId, units) {
    const db = await getFirestoreDb();
    if (!db) return { itemId, units };

    const docRef = db.collection('stock').doc(itemId);
    await docRef.set({ units: parseInt(units, 10) || 0, updatedAt: new Date().toISOString() }, { merge: true });
    return { itemId, units };
  },

  async restockItem(itemId, quantityAdded) {
    const db = await getFirestoreDb();
    const added = parseInt(quantityAdded, 10) || 0;
    if (!db) return { itemId, quantityAdded: added };

    const docRef = db.collection('stock').doc(itemId);
    const snap = await docRef.get();
    const prev = snap.exists ? (snap.data().units || 0) : 0;
    const newLevel = prev + added;

    await docRef.set({ units: newLevel }, { merge: true });

    const restockRef = db.collection('restocks').doc();
    const record = {
      timestamp: new Date().toISOString(),
      itemId,
      quantityAdded: added,
      previousLevel: prev,
      newLevel
    };
    await restockRef.set(record);
    return record;
  },

  async resetStock(defaultUnits = 10) {
    const db = await getFirestoreDb();
    const stock = {};
    if (!db) return stock;

    const batch = db.batch();
    MENU_ITEMS.forEach(item => {
      stock[item.id] = defaultUnits;
      const ref = db.collection('stock').doc(item.id);
      batch.set(ref, { units: defaultUnits, updatedAt: new Date().toISOString() });
    });
    await batch.commit();
    return stock;
  },

  async getNextOrderId() {
    const db = await getFirestoreDb();
    if (!db) return `A${Math.floor(Math.random() * 900) + 100}`;

    const seqDocRef = db.collection('meta').doc('counters');
    const result = await db.runTransaction(async (t) => {
      const doc = await t.get(seqDocRef);
      const nextSeq = doc.exists ? ((doc.data().lastOrderSeq || 100) + 1) : 101;
      t.set(seqDocRef, { lastOrderSeq: nextSeq }, { merge: true });
      return `A${nextSeq}`;
    });
    return result;
  },

  async saveOrder(orderData) {
    const db = await getFirestoreDb();
    if (!db) return orderData;

    const orderRef = db.collection('orders').doc(orderData.orderId);
    await orderRef.set(orderData);
    return orderData;
  },

  async updateOrderStatus(orderId, status) {
    const db = await getFirestoreDb();
    if (!db) return null;

    const orderRef = db.collection('orders').doc(orderId);
    await orderRef.update({ status, updatedAt: new Date().toISOString() });
    return { orderId, status };
  },

  async getOrders({ includeSample = true, from, to } = {}) {
    const db = await getFirestoreDb();
    if (!db) return [];

    try {
      // 1. Fetch real kiosk orders
      let q = db.collection('orders');
      if (!includeSample) {
        q = q.where('is_sample', '==', false);
      }
      const snap = await q.get();
      let orders = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      if (from) {
        const fromTime = new Date(from).getTime();
        orders = orders.filter(o => new Date(o.timestamp).getTime() >= fromTime);
      }
      if (to) {
        const toTime = new Date(to).getTime();
        orders = orders.filter(o => new Date(o.timestamp).getTime() <= toTime);
      }

      // 2. If includeSample is true, fetch 12-month sample daily summaries (~365 documents)
      if (includeSample) {
        const summariesSnap = await db.collection('daily_summaries').get();
        let summaries = summariesSnap.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          is_daily_summary: true
        }));

        if (from) {
          const fromTime = new Date(from).getTime();
          summaries = summaries.filter(s => new Date(s.timestamp).getTime() >= fromTime);
        }
        if (to) {
          const toTime = new Date(to).getTime();
          summaries = summaries.filter(s => new Date(s.timestamp).getTime() <= toTime);
        }

        // Combine real orders with daily summaries
        orders = [...orders, ...summaries];
      }

      return orders;
    } catch (err) {
      console.error('[FIRESTORE GET ORDERS ERROR]', err.message);
      return [];
    }
  },

  async getRestocks({ from, to } = {}) {
    const db = await getFirestoreDb();
    if (!db) return [];

    try {
      const snap = await db.collection('restocks').get();
      let records = snap.docs.map(doc => doc.data());
      if (from) {
        const fromTime = new Date(from).getTime();
        records = records.filter(r => new Date(r.timestamp).getTime() >= fromTime);
      }
      if (to) {
        const toTime = new Date(to).getTime();
        records = records.filter(r => new Date(r.timestamp).getTime() <= toTime);
      }
      return records;
    } catch (err) {
      console.error('[FIRESTORE GET RESTOCKS ERROR]', err.message);
      return [];
    }
  },

  /**
   * Seed Firestore with ~365 daily summary documents (1 document per day)
   * Safe to run multiple times: uses document ID = dateStr to overwrite existing docs.
   */
  async seedDailySummaries(summariesList) {
    const db = await getFirestoreDb();
    if (!db) {
      console.warn('[FIRESTORE WARNING] Cannot seed: Firestore DB instance not connected.');
      return 0;
    }

    // Firestore batch limit is 500 writes per batch
    const BATCH_SIZE = 400;
    let totalWritten = 0;

    for (let i = 0; i < summariesList.length; i += BATCH_SIZE) {
      const chunk = summariesList.slice(i, i + BATCH_SIZE);
      const batch = db.batch();

      chunk.forEach(summary => {
        // Document ID is the date string (YYYY-MM-DD), ensuring idempotency
        const ref = db.collection('daily_summaries').doc(summary.date);
        batch.set(ref, summary);
      });

      await batch.commit();
      totalWritten += chunk.length;
    }

    return totalWritten;
  },

  async seedOrders(ordersList) {
    const db = await getFirestoreDb();
    if (!db) return 0;

    // Split into chunks of 400 for Firestore batch write limit
    const BATCH_SIZE = 400;
    for (let i = 0; i < ordersList.length; i += BATCH_SIZE) {
      const chunk = ordersList.slice(i, i + BATCH_SIZE);
      const batch = db.batch();
      chunk.forEach(order => {
        const ref = db.collection('orders').doc(order.orderId);
        batch.set(ref, order);
      });
      await batch.commit();
    }
    return ordersList.length;
  },

  async clearSampleOrders() {
    const db = await getFirestoreDb();
    if (!db) return 0;

    let deletedCount = 0;

    // 1. Delete all documents in daily_summaries collection
    try {
      const snapSummaries = await db.collection('daily_summaries').get();
      if (!snapSummaries.empty) {
        const batch = db.batch();
        snapSummaries.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
        deletedCount += snapSummaries.size;
      }
    } catch (e) {
      console.error('[FIRESTORE CLEAR SUMMARIES ERROR]', e.message);
    }

    // 2. Delete any individual sample orders if any were previously written
    try {
      const snapOrders = await db.collection('orders').where('is_sample', '==', true).get();
      if (!snapOrders.empty) {
        const batch = db.batch();
        snapOrders.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
        deletedCount += snapOrders.size;
      }
    } catch (e) {
      console.error('[FIRESTORE CLEAR SAMPLE ORDERS ERROR]', e.message);
    }

    return deletedCount;
  }
};
