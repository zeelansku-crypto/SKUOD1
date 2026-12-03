/**
 * Shared Frontend API Wrapper (CSRF-aware), Escaping & Formatting Helpers
 */
(function (global) {
  let cachedCsrfToken = null;

  async function getCsrfToken(forceRefresh = false) {
    if (cachedCsrfToken && !forceRefresh) return cachedCsrfToken;
    const res = await fetch('/api/csrf-token', { credentials: 'same-origin' });
    const data = await res.json();
    if (data && data.csrfToken) {
      cachedCsrfToken = data.csrfToken;
    }
    return cachedCsrfToken;
  }

  async function apiRequest(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;

    if (!isFormData && options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const token = await getCsrfToken();
      if (token) headers.set('X-CSRF-Token', token);
    }

    const fetchOpts = {
      method,
      credentials: 'same-origin',
      headers,
      body: isFormData
        ? options.body
        : options.body && typeof options.body === 'object'
          ? JSON.stringify(options.body)
          : options.body
    };

    let res = await fetch(url, fetchOpts);

    // Retry once if CSRF token expired/rotated after session regeneration
    if (res.status === 403 && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const cloneData = await res.clone().json().catch(() => ({}));
      if (cloneData.message && cloneData.message.toLowerCase().includes('csrf')) {
        const freshToken = await getCsrfToken(true);
        headers.set('X-CSRF-Token', freshToken);
        res = await fetch(url, { ...fetchOpts, headers });
      }
    }

    const data = await res.json().catch(() => ({ success: false, message: 'Unexpected server response.' }));
    if (!res.ok) {
      const err = new Error(data.message || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(amount) {
    const n = Number(amount || 0);
    return `₹${n.toLocaleString('en-IN')}`;
  }

  function formatDate(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val);
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  }

  function renderStatusBadge(status) {
    const s = String(status || 'DRAFT').toUpperCase();
    const map = {
      DRAFT: 'bg-secondary',
      SUBMITTED: 'bg-info text-dark',
      PENDING: 'bg-warning text-dark',
      PAYMENT_PENDING: 'bg-warning text-dark',
      PAYMENT_FAILED: 'bg-danger',
      PAYMENT_SUCCESSFUL: 'bg-success',
      APPLICATION_LOCKED: 'bg-primary',
      UNDER_VERIFICATION: 'bg-info text-dark',
      APPROVED: 'bg-success',
      REJECTED: 'bg-danger'
    };
    const cls = map[s] || 'bg-secondary';
    return `<span class="badge ${cls}">${escapeHtml(s.replace(/_/g, ' '))}</span>`;
  }

  function showAlert(containerId, message, type = 'danger') {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!message) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = `
      <div class="alert alert-${escapeHtml(type)} alert-dismissible fade show" role="alert">
        ${escapeHtml(message)}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
      </div>`;
  }

  global.SKUApi = {
    getCsrfToken,
    apiRequest,
    escapeHtml,
    formatINR,
    formatDate,
    formatDateTime,
    renderStatusBadge,
    showAlert
  };
})(window);
