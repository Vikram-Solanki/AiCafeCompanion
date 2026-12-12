/**
 * Database Layer Selector for The Brew Room
 * Selects between "local" (JSON file in /data) and "firestore"
 * based on DATA_STORE in environment variables.
 */

import { localStore } from './localStore.js';
import { firestoreStore } from './firestoreStore.js';

const hasGcpCredentials = Boolean(
  process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT
);

// Use Firestore when explicitly requested (with REQUIRE_FIRESTORE=true or GCP credentials); otherwise default cleanly to local JSON store
let storeType = (process.env.DATA_STORE || (hasGcpCredentials ? 'firestore' : 'local')).toLowerCase().trim();

if (process.env.REQUIRE_FIRESTORE === 'true' && storeType !== 'firestore') {
  console.error('❌ FATAL: REQUIRE_FIRESTORE=true requires DATA_STORE=firestore.');
  throw new Error('Firestore store required when REQUIRE_FIRESTORE=true.');
}

export const db = storeType === 'firestore' ? firestoreStore : localStore;
export const ACTIVE_DATA_STORE = storeType;

console.log(`📦 Data Layer active: [${storeType === 'firestore' ? 'Google Cloud Firestore' : 'Local JSON Data Store'}]`);
