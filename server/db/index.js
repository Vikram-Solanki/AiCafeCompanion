/**
 * Database Layer Selector for John's Autonomous Café
 * Selects between "local" (default JSON file in /data) and "firestore"
 * based on DATA_STORE in .env.
 * 
 * Production Rule:
 * In production (NODE_ENV === 'production'), DATA_STORE defaults to 'firestore'
 * and the local JSON file store strictly refuses to run.
 */

import { localStore } from './localStore.js';
import { firestoreStore } from './firestoreStore.js';

const isProduction = process.env.NODE_ENV === 'production';

// In production, default to firestore; in development/test, default to local
let storeType = (process.env.DATA_STORE || (isProduction ? 'firestore' : 'local')).toLowerCase().trim();

if (isProduction && storeType !== 'firestore') {
  console.error('❌ FATAL: Local JSON store is refused in production mode (Cloud Run instances are stateless). Set DATA_STORE=firestore.');
  throw new Error('Local JSON store refused in production. Please use Firestore.');
}

export const db = storeType === 'firestore' ? firestoreStore : localStore;

console.log(`📦 Data Layer active: [${storeType === 'firestore' ? 'Google Cloud Firestore' : 'Local JSON Data Store'}]`);
