const DATA_BASE = 'https://raw.githubusercontent.com/jb18cmbot/gmgn-og-extension/main/data/';
const SYNC_ALARM = 'og-sync';
const SYNC_INTERVAL_MINUTES = 30;
const DB_NAME = 'gmgnOgMarker';
const DB_VERSION = 1;
const TOKENS_STORE = 'tokens';
const META_KEY = 'ogSyncMeta';

let dbPromise = null;
let indexState = {
  ready: false,
  ticketMap: new Map(),
  nameMap: new Map(),
  caMap: new Map(),
  count: 0,
  loadedAt: 0
};
let syncPromise = null;

function normalizeTicket(value) {
  return String(value || '')
    .trim()
    .replace(/^[#$@]+/, '')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function twitterHandleFromUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (!/(^|\.)x\.com$|(^|\.)twitter\.com$/i.test(parsed.hostname)) return '';
    const parts = parsed.pathname.split('/').filter(Boolean);
    const reserved = new Set(['i', 'search', 'explore', 'settings', 'home', 'notifications', 'messages', 'hashtag', 'intent']);
    if (!parts.length || reserved.has(parts[0])) return '';
    return parts[0];
  } catch {
    return '';
  }
}

function createLookupRecord(token) {
  const ticker = normalizeTicket(token.ticker || token.symbol || '');
  const nameKey = normalizeTicket(token.name || '');
  return {
    ca: token.ca,
    name: token.name || '',
    ticker: token.ticker || token.symbol || '',
    image: token.image || '',
    marketCap: Number(token.marketCap) || 0,
    createTime: Number(token.createTime || token.graduatedAt || 0) || 0,
    twitterUrl: token.twitterUrl || '',
    twitterHandle: twitterHandleFromUrl(token.twitterUrl || ''),
    websiteUrl: token.websiteUrl || '',
    telegramUrl: token.telegramUrl || '',
    normalizedTicker: ticker,
    normalizedName: nameKey
  };
}

function getMetaDefaults() {
  return {
    syncing: false,
    lastSyncAt: 0,
    lastSyncCount: 0,
    lastError: '',
    sourcePages: 0,
    dataVersion: ''
  };
}

async function getSyncMeta() {
  const data = await chrome.storage.local.get(META_KEY);
  return { ...getMetaDefaults(), ...(data[META_KEY] || {}) };
}

async function setSyncMeta(patch) {
  const current = await getSyncMeta();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [META_KEY]: next });
  return next;
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TOKENS_STORE)) {
        db.createObjectStore(TOKENS_STORE, { keyPath: 'ca' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function replaceAllTokens(records) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(TOKENS_STORE, 'readwrite');
    const store = tx.objectStore(TOKENS_STORE);
    store.clear();
    for (const record of records) {
      store.put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function loadAllTokensFromDb() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TOKENS_STORE, 'readonly');
    const store = tx.objectStore(TOKENS_STORE);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function buildIndexes(records) {
  const ticketMap = new Map();
  const nameMap = new Map();
  const caMap = new Map();

  for (const record of records) {
    caMap.set(record.ca.toLowerCase(), record);

    if (record.normalizedTicker) {
      const list = ticketMap.get(record.normalizedTicker) || [];
      list.push(record);
      ticketMap.set(record.normalizedTicker, list);
    }

    if (record.normalizedName) {
      const list = nameMap.get(record.normalizedName) || [];
      list.push(record);
      nameMap.set(record.normalizedName, list);
    }
  }

  indexState = {
    ready: true,
    ticketMap,
    nameMap,
    caMap,
    count: records.length,
    loadedAt: Date.now()
  };
}

async function ensureIndexesReady() {
  if (indexState.ready) return indexState;
  const records = await loadAllTokensFromDb();
  buildIndexes(records);
  return indexState;
}

function compareRecords(a, b) {
  const aTwitter = a.twitterHandle ? 1 : 0;
  const bTwitter = b.twitterHandle ? 1 : 0;
  if (aTwitter !== bTwitter) return bTwitter - aTwitter;
  if (a.marketCap !== b.marketCap) return b.marketCap - a.marketCap;
  return b.createTime - a.createTime;
}

function pickBest(records) {
  if (!records || !records.length) return null;
  return [...records].sort(compareRecords)[0];
}

async function fetchJson(path, params = {}) {
  const url = new URL(path, DATA_BASE);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error(`API ${response.status} ${url.pathname}`);
  }
  return response.json();
}

async function fetchExtensionMeta() {
  return fetchJson('meta.json');
}

async function fetchExtensionIndex() {
  return fetchJson('og-index.json');
}

async function runSync(reason = 'manual') {
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    await setSyncMeta({
      syncing: true,
      lastError: '',
      lastSyncReason: reason
    });

    try {
      const localMeta = await getSyncMeta();
      const remoteMeta = await fetchExtensionMeta();
      const remoteVersion = remoteMeta.version || '';

      if (remoteVersion && localMeta.dataVersion === remoteVersion) {
        await ensureIndexesReady().catch(() => {});
      }

      if (remoteVersion && localMeta.dataVersion === remoteVersion && indexState.count > 0) {
        const meta = await setSyncMeta({
          syncing: false,
          lastError: '',
          sourcePages: remoteMeta.sourcePages || 1,
          dataVersion: remoteVersion
        });
        return { ok: true, skipped: true, meta };
      }

      const payload = await fetchExtensionIndex();
      const records = (payload.records || []).map(createLookupRecord);
      await replaceAllTokens(records);
      buildIndexes(records);
      const meta = await setSyncMeta({
        syncing: false,
        lastSyncAt: Date.now(),
        lastSyncCount: records.length,
        sourcePages: payload.sourcePages || 1,
        dataVersion: payload.version || remoteVersion || '',
        lastError: ''
      });
      return { ok: true, meta };
    } catch (error) {
      const meta = await setSyncMeta({
        syncing: false,
        lastError: error.message || String(error)
      });
      return { ok: false, error: error.message || String(error), meta };
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

async function maybeSyncOnStartup() {
  const meta = await getSyncMeta();
  const stale = !meta.lastSyncAt || (Date.now() - meta.lastSyncAt > 6 * 60 * 60 * 1000);
  if (stale) {
    runSync('startup').catch(() => {});
  } else {
    ensureIndexesReady().catch(() => {});
  }
}

async function lookupTickets(rawTickets) {
  await ensureIndexesReady();
  const tickets = [...new Set((rawTickets || []).map(normalizeTicket).filter(Boolean))];
  const results = {};

  for (const ticket of tickets) {
    const matches = indexState.ticketMap.get(ticket) || indexState.nameMap.get(ticket) || [];
    const sorted = [...matches].sort(compareRecords);
    const top = pickBest(sorted);
    results[ticket] = {
      matched: !!top,
      count: sorted.length,
      top,
      items: sorted
    };
  }

  return results;
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
  runSync('install').catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES }).catch(() => {});
  maybeSyncOnStartup().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM) {
    runSync('alarm').catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'og:getStatus') {
    Promise.all([getSyncMeta(), ensureIndexesReady().catch(() => indexState)]).then(([meta]) => {
      sendResponse({
        ok: true,
        meta: {
          ...meta,
          indexedCount: indexState.count,
          indexLoadedAt: indexState.loadedAt
        }
      });
    }).catch((error) => {
      sendResponse({ ok: false, error: error.message || String(error) });
    });
    return true;
  }

  if (message.type === 'og:forceSync') {
    runSync('popup').then((result) => {
      sendResponse(result);
    }).catch((error) => {
      sendResponse({ ok: false, error: error.message || String(error) });
    });
    return true;
  }

  if (message.type === 'og:lookupTickets') {
    lookupTickets(message.tickets).then((results) => {
      sendResponse({ ok: true, results });
    }).catch((error) => {
      sendResponse({ ok: false, error: error.message || String(error) });
    });
    return true;
  }

  return false;
});

chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES }).catch(() => {});
maybeSyncOnStartup().catch(() => {});
