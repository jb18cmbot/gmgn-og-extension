(function () {
  const TOKEN_BASE_INFO_SELECTOR = '[data-sentry-component="TokenBaseInfo"][data-sentry-source-file="TokenBaseInfo.tsx"]';
  const PRIMARY_NAME_SELECTOR = ':scope > span[data-sentry-component="TooltipCopy"]';
  const FALLBACK_NAME_SELECTOR = 'span.whitespace-nowrap.font-medium';
  const BADGE_CLASS = 'gmgn-og-badge';
  const POPOVER_CLASS = 'gmgn-og-popover';
  const TICKET_ATTR = 'data-og-ticket-key';
  const STATE_ATTR = 'data-og-marked';
  const LOOKUP_DELAY_MS = 180;

  const resultCache = new Map();
  const waitingByTicket = new Map();
  const pendingTickets = new Set();
  let flushTimer = null;
  let activePopover = null;
  let activePopoverBadge = null;

  function normalizeTicket(value) {
    return String(value || '')
      .trim()
      .replace(/^[#$@]+/, '')
      .normalize('NFKC')
      .toUpperCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function ensureStyle() {
    if (document.getElementById('gmgn-og-marker-style')) return;
    const style = document.createElement('style');
    style.id = 'gmgn-og-marker-style';
    style.textContent = `
      .${BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: 6px;
        padding: 1px 7px;
        border-radius: 999px;
        background: linear-gradient(135deg, rgba(255, 197, 61, 0.18), rgba(247, 128, 35, 0.28));
        border: 1px solid rgba(255, 196, 56, 0.45);
        color: #ffcf5a;
        font-size: 10px;
        font-weight: 700;
        line-height: 1.6;
        vertical-align: middle;
        white-space: nowrap;
        cursor: pointer;
        user-select: none;
      }
      .${BADGE_CLASS}:hover {
        filter: brightness(1.08);
      }
      .${BADGE_CLASS}:focus-visible {
        outline: 2px solid rgba(255, 207, 90, 0.7);
        outline-offset: 2px;
      }
      .${BADGE_CLASS}[data-count]:after {
        content: attr(data-count);
        display: inline-block;
        min-width: 14px;
        padding: 0 4px;
        border-radius: 999px;
        background: rgba(255,255,255,0.08);
        color: #ffe7a4;
        font-size: 9px;
        text-align: center;
      }
      .${POPOVER_CLASS} {
        position: fixed;
        z-index: 2147483647;
        width: min(320px, calc(100vw - 24px));
        padding: 12px;
        border-radius: 14px;
        border: 1px solid rgba(255, 196, 56, 0.22);
        background:
          linear-gradient(180deg, rgba(37, 33, 24, 0.98), rgba(21, 20, 17, 0.98)),
          rgba(18, 18, 18, 0.98);
        box-shadow: 0 18px 44px rgba(0, 0, 0, 0.35);
        color: #f3ede2;
        backdrop-filter: blur(12px);
      }
      .${POPOVER_CLASS} * {
        box-sizing: border-box;
      }
      .gmgn-og-popover-header {
        display: flex;
        align-items: center;
        gap: 10px;
        justify-content: space-between;
        margin-bottom: 8px;
      }
      .gmgn-og-popover-heading {
        font-size: 13px;
        font-weight: 700;
        color: #fff2cb;
      }
      .gmgn-og-popover-count {
        color: rgba(255, 227, 164, 0.72);
        font-size: 11px;
      }
      .gmgn-og-popover-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .gmgn-og-popover-item {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-width: 0;
        padding: 8px;
        border: 1px solid rgba(255, 196, 56, 0.12);
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.03);
        color: inherit;
        cursor: pointer;
        text-align: left;
      }
      .gmgn-og-popover-item:hover {
        background: rgba(255, 196, 56, 0.08);
        border-color: rgba(255, 196, 56, 0.22);
      }
      .gmgn-og-popover-image,
      .gmgn-og-popover-image-fallback {
        width: 42px;
        height: 42px;
        border-radius: 10px;
        flex: 0 0 auto;
      }
      .gmgn-og-popover-image {
        object-fit: cover;
        background: rgba(255, 255, 255, 0.04);
      }
      .gmgn-og-popover-image-fallback {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: linear-gradient(135deg, rgba(255, 197, 61, 0.22), rgba(247, 128, 35, 0.34));
        color: #ffd477;
        font-size: 13px;
        font-weight: 700;
      }
      .gmgn-og-popover-title {
        min-width: 0;
        flex: 1 1 auto;
      }
      .gmgn-og-popover-meta {
        flex: 0 0 auto;
        color: rgba(255, 227, 164, 0.78);
        font-size: 11px;
        line-height: 1.2;
        white-space: nowrap;
      }
      .gmgn-og-popover-ticker {
        font-size: 15px;
        font-weight: 700;
        line-height: 1.2;
        color: #fff2cb;
      }
      .gmgn-og-popover-name {
        margin-top: 2px;
        font-size: 12px;
        line-height: 1.3;
        color: rgba(243, 237, 226, 0.72);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `;
    document.documentElement.appendChild(style);
  }

  function runtimeSend(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const lastError = chrome.runtime.lastError;
          if (lastError) {
            reject(new Error(lastError.message));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function getPrimaryNameNode(baseInfo) {
    return baseInfo.querySelector(PRIMARY_NAME_SELECTOR) || baseInfo.querySelector(FALLBACK_NAME_SELECTOR);
  }

  function removeBadge(node) {
    const next = node.nextElementSibling;
    if (next && next.classList.contains(BADGE_CLASS)) {
      if (activePopoverBadge === next) {
        closePopover();
      }
      next.remove();
    }
    node.removeAttribute(STATE_ATTR);
  }

  function closePopover() {
    if (activePopover) {
      activePopover.remove();
      activePopover = null;
    }
    activePopoverBadge = null;
  }

  function formatDaysAgo(value) {
    const time = Number(value) || 0;
    if (!time) return '-';
    const diffMs = Date.now() - time;
    if (diffMs <= 0) return '今天';
    const dayMs = 24 * 60 * 60 * 1000;
    const days = Math.floor(diffMs / dayMs);
    if (days <= 0) return '今天';
    if (days < 30) return `${days}天前`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}个月前`;
    const years = Math.floor(days / 365);
    return `${years}年前`;
  }

  function compareByAge(a, b) {
    const aTime = Number(a?.createTime) || 0;
    const bTime = Number(b?.createTime) || 0;
    if (!aTime && !bTime) return 0;
    if (!aTime) return 1;
    if (!bTime) return -1;
    return aTime - bTime;
  }

  function trySpaNavigation(path) {
    const targetUrl = new URL(path, location.origin);
    const targetPath = targetUrl.pathname + targetUrl.search + targetUrl.hash;
    const routerCandidates = [
      ['next.router', window.next?.router],
      ['__NEXT_ROUTER__', window.__NEXT_ROUTER__],
      ['__NEXT_ROUTER__.router', window.__NEXT_ROUTER__?.router]
    ];

    for (const [, router] of routerCandidates) {
      if (!router || typeof router.push !== 'function') continue;
      try {
        const result = router.push(targetPath);
        if (result === false) continue;
        if (result && typeof result.then === 'function') {
          result.catch(() => {
            location.assign(targetUrl.href);
          });
        }
        return true;
      } catch {}
    }

    if (window.navigation && typeof window.navigation.navigate === 'function') {
      try {
        window.navigation.navigate(targetUrl.href, { history: 'auto' });
        return true;
      } catch {}
    }

    try {
      const pushStateSource = Function.prototype.toString.call(history.pushState);
      const hasPatchedPushState = !pushStateSource.includes('[native code]');
      if (hasPatchedPushState) {
        history.pushState(null, '', targetPath);
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        window.dispatchEvent(new Event('locationchange'));
        return true;
      }
    } catch {}

    return false;
  }

  function navigateSpa(path) {
    if (!path) return;
    const targetUrl = new URL(path, location.origin);
    const targetPath = targetUrl.pathname + targetUrl.search + targetUrl.hash;
    if ((window.location.pathname + window.location.search + window.location.hash) === targetPath) {
      closePopover();
      return;
    }

    const navigated = trySpaNavigation(targetPath);
    closePopover();
    if (!navigated) {
      location.assign(targetUrl.href);
    }
  }

  function positionPopover(popover, badge) {
    const rect = badge.getBoundingClientRect();
    const margin = 12;
    const width = Math.min(320, window.innerWidth - margin * 2);
    popover.style.width = `${width}px`;

    const popoverRect = popover.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom + 10;

    if (left + popoverRect.width > window.innerWidth - margin) {
      left = window.innerWidth - popoverRect.width - margin;
    }
    if (left < margin) left = margin;

    if (top + popoverRect.height > window.innerHeight - margin) {
      top = rect.top - popoverRect.height - 10;
    }
    if (top < margin) top = margin;

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function openPopover(badge, lookup) {
    closePopover();
    const items = Array.isArray(lookup?.items) ? [...lookup.items].sort(compareByAge) : [];
    if (!items.length) return;

    const popover = document.createElement('div');
    popover.className = POPOVER_CLASS;

    const header = document.createElement('div');
    header.className = 'gmgn-og-popover-header';

    const heading = document.createElement('div');
    heading.className = 'gmgn-og-popover-heading';
    heading.textContent = 'OG 命中列表';

    const count = document.createElement('div');
    count.className = 'gmgn-og-popover-count';
    count.textContent = `${items.length} 条`;

    header.append(heading, count);

    const list = document.createElement('div');
    list.className = 'gmgn-og-popover-list';

    for (const item of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'gmgn-og-popover-item';
      row.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        navigateSpa(item.ca ? `/bsc/token/${item.ca}` : '');
      });

      if (item.image) {
        const image = document.createElement('img');
        image.className = 'gmgn-og-popover-image';
        image.src = item.image;
        image.alt = item.ticker || item.name || 'OG';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => {
          image.replaceWith(createImageFallback(item));
        }, { once: true });
        row.appendChild(image);
      } else {
        row.appendChild(createImageFallback(item));
      }

      const title = document.createElement('div');
      title.className = 'gmgn-og-popover-title';

      const tickerNode = document.createElement('div');
      tickerNode.className = 'gmgn-og-popover-ticker';
      tickerNode.textContent = item.ticker || '-';

      const nameNode = document.createElement('div');
      nameNode.className = 'gmgn-og-popover-name';
      nameNode.textContent = item.name || item.ticker || 'OG token';

      const metaNode = document.createElement('div');
      metaNode.className = 'gmgn-og-popover-meta';
      metaNode.textContent = formatDaysAgo(item.createTime);

      title.append(tickerNode, nameNode);
      row.appendChild(title);
      row.appendChild(metaNode);
      list.appendChild(row);
    }

    popover.append(header, list);
    document.body.appendChild(popover);
    positionPopover(popover, badge);
    activePopover = popover;
    activePopoverBadge = badge;
  }

  function createImageFallback(top) {
    const fallback = document.createElement('div');
    fallback.className = 'gmgn-og-popover-image-fallback';
    fallback.textContent = (top.ticker || top.name || 'OG').slice(0, 2).toUpperCase();
    return fallback;
  }

  function togglePopover(badge, lookup) {
    if (activePopoverBadge === badge) {
      closePopover();
      return;
    }
    openPopover(badge, lookup);
  }

  function upsertBadge(node, lookup) {
    removeBadge(node);
    if (!lookup || !lookup.matched || !lookup.top) return;

    const badge = document.createElement('span');
    badge.className = BADGE_CLASS;
    badge.textContent = 'OG';
    if (lookup.count > 1) {
      badge.dataset.count = String(lookup.count);
    }

    const parts = [
      lookup.top.ticker || '',
      lookup.count > 1 ? `${lookup.count} matches` : ''
    ].filter(Boolean);
    if (parts.length) {
      badge.title = parts.join(' | ');
    }
    badge.tabIndex = 0;
    badge.setAttribute('role', 'button');
    badge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      togglePopover(badge, lookup);
    });
    badge.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      togglePopover(badge, lookup);
    });

    node.insertAdjacentElement('afterend', badge);
    node.setAttribute(STATE_ATTR, '1');
  }

  function applyLookup(ticketKey, lookup) {
    resultCache.set(ticketKey, lookup);
    const nodes = waitingByTicket.get(ticketKey);
    if (!nodes) return;
    waitingByTicket.delete(ticketKey);
    for (const node of nodes) {
      if (!node.isConnected) continue;
      upsertBadge(node, lookup);
    }
  }

  async function flushPending() {
    flushTimer = null;
    const tickets = [...pendingTickets];
    pendingTickets.clear();
    if (!tickets.length) return;

    try {
      const response = await runtimeSend({
        type: 'og:lookupTickets',
        tickets
      });
      if (!response || !response.ok) return;
      for (const [ticketKey, lookup] of Object.entries(response.results || {})) {
        applyLookup(ticketKey, lookup);
      }
    } catch (error) {
      console.warn('[GMGN OG Marker] lookup failed', error);
    }
  }

  function queueLookup(node, ticketKey) {
    const existing = waitingByTicket.get(ticketKey) || new Set();
    existing.add(node);
    waitingByTicket.set(ticketKey, existing);
    pendingTickets.add(ticketKey);

    if (!flushTimer) {
      flushTimer = window.setTimeout(flushPending, LOOKUP_DELAY_MS);
    }
  }

  function processTicketNode(node) {
    const ticketKey = normalizeTicket(node.textContent || '');
    if (!ticketKey) return;

    node.setAttribute(TICKET_ATTR, ticketKey);

    if (resultCache.has(ticketKey)) {
      upsertBadge(node, resultCache.get(ticketKey));
      return;
    }

    queueLookup(node, ticketKey);
  }

  function processBaseInfo(baseInfo) {
    const node = getPrimaryNameNode(baseInfo);
    if (!node) return;
    processTicketNode(node);
  }

  function initialScan() {
    document.querySelectorAll(TOKEN_BASE_INFO_SELECTOR).forEach(processBaseInfo);
  }

  function observeCards() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          if (!(addedNode instanceof Element)) continue;
          if (addedNode.matches(TOKEN_BASE_INFO_SELECTOR)) {
            processBaseInfo(addedNode);
          }
          addedNode.querySelectorAll?.(TOKEN_BASE_INFO_SELECTOR).forEach(processBaseInfo);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function bindDismiss() {
    document.addEventListener('click', (event) => {
      if (!activePopover) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (activePopover.contains(target)) return;
      if (activePopoverBadge?.contains?.(target)) return;
      closePopover();
    }, true);

    window.addEventListener('scroll', () => {
      if (activePopover) closePopover();
    }, true);

    window.addEventListener('resize', () => {
      if (activePopover) closePopover();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePopover();
    });
  }

  function boot() {
    ensureStyle();
    bindDismiss();
    initialScan();
    observeCards();
  }

  if (document.body) {
    boot();
  } else {
    window.addEventListener('DOMContentLoaded', boot, { once: true });
  }
})();
