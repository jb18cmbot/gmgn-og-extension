function formatTime(ts) {
  if (!ts) return '-';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '-';
  }
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function setError(message) {
  const element = document.getElementById('lastError');
  if (element) element.textContent = message || '';
}

function runtimeSend(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        reject(new Error(lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

async function renderStatus() {
  setError('');
  const response = await runtimeSend({ type: 'og:getStatus' });
  if (!response || !response.ok) {
    throw new Error(response?.error || '读取状态失败');
  }

  const meta = response.meta || {};
  setText('syncStatus', meta.syncing ? '同步中' : '空闲');
  setText('indexedCount', String(meta.indexedCount || meta.lastSyncCount || 0));
  setText('lastSyncAt', formatTime(meta.lastSyncAt));
  setText('sourcePages', meta.sourcePages ? String(meta.sourcePages) : '-');
  setError(meta.lastError || '');
}

async function forceSync() {
  setText('syncStatus', '同步中');
  setError('');
  const response = await runtimeSend({ type: 'og:forceSync' });
  if (!response || !response.ok) {
    throw new Error(response?.error || '同步失败');
  }
  await renderStatus();
}

document.getElementById('refreshBtn').addEventListener('click', () => {
  forceSync().catch((error) => {
    setError(error.message || String(error));
    renderStatus().catch(() => {});
  });
});

document.getElementById('reloadBtn').addEventListener('click', () => {
  renderStatus().catch((error) => {
    setError(error.message || String(error));
  });
});

renderStatus().catch((error) => {
  setError(error.message || String(error));
});
