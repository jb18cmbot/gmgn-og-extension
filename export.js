const DB_NAME = 'gmgnOgMarker';
const DB_VERSION = 1;
const TOKENS_STORE = 'tokens';

function setLog(message, className = '') {
  const el = document.getElementById('log');
  el.textContent = message;
  el.className = className;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
  });
}

async function loadAllTokens() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TOKENS_STORE, 'readonly');
    const store = tx.objectStore(TOKENS_STORE);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('IndexedDB getAll failed'));
  });
}

function downloadJson(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'gmgn-og-export.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function main() {
  try {
    setLog('正在读取 IndexedDB...');
    const records = await loadAllTokens();
    const payload = {
      version: new Date().toISOString(),
      sourcePages: 1,
      records
    };
    downloadJson(payload);
    setLog(`导出完成，共 ${records.length} 条，已开始下载 gmgn-og-export.json`, 'ok');
  } catch (error) {
    setLog(`导出失败: ${error.message || String(error)}`, 'error');
  }
}

main();
