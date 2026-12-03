/**
 * University Admin Dashboard — Auth Guard, Live KPIs, Chart.js Analytics, Settings & Audit Logs
 */
document.addEventListener('DOMContentLoaded', async () => {
  const { apiRequest, escapeHtml, formatINR, formatDateTime, showAlert } = window.SKUApi;

  const charts = {};

  // Verify Admin Session
  try {
    const me = await apiRequest('/api/admin/auth/me');
    document.getElementById('navAdminName').textContent = me.admin.fullName || me.admin.username;
    document.getElementById('navAdminEmail').textContent = me.admin.email;
  } catch (_err) {
    window.location.href = '/admin-login.html';
    return;
  }

  // Logout
  document.getElementById('adminLogoutBtn').addEventListener('click', async () => {
    await apiRequest('/api/admin/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/admin-login.html';
  });

  function upsertChart(canvasId, type, labels, data, label, colors) {
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;
    if (charts[canvasId]) {
      charts[canvasId].destroy();
    }
    charts[canvasId] = new window.Chart(ctx, {
      type,
      data: {
        labels,
        datasets: [
          {
            label,
            data,
            backgroundColor: colors,
            borderWidth: 1
          }
        ]
      },
      options: {
        responsive: true,
        plugins: {
          legend: { display: type === 'pie' || type === 'doughnut' }
        }
      }
    });
  }

  async function loadDashboardStats() {
    const params = new URLSearchParams();
    const fromDate = document.getElementById('statFromDate').value;
    const toDate = document.getElementById('statToDate').value;
    const mode = document.getElementById('statMode').value;
    const course = document.getElementById('statCourse').value;
    const paymentStatus = document.getElementById('statPayStatus').value;

    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    if (mode) params.set('mode', mode);
    if (course) params.set('course', course);
    if (paymentStatus) params.set('paymentStatus', paymentStatus);

    try {
      const res = await apiRequest(`/api/admin/dashboard-stats?${params.toString()}`);
      const s = res.summary;
      document.getElementById('kpiStudents').textContent = s.totalRegisteredStudents.toLocaleString('en-IN');
      document.getElementById('kpiTotalApps').textContent = s.totalApplications.toLocaleString('en-IN');
      document.getElementById('kpiPaid').textContent = s.paidApplications.toLocaleString('en-IN');
      document.getElementById('kpiPending').textContent = s.pendingPayments.toLocaleString('en-IN');
      document.getElementById('kpiFailed').textContent = s.failedPayments.toLocaleString('en-IN');
      document.getElementById('kpiCollection').textContent = formatINR(s.totalFeeCollection);
      document.getElementById('kpiVerify').textContent = s.underVerification.toLocaleString('en-IN');
      document.getElementById('kpiApproved').textContent = s.approvedApplications.toLocaleString('en-IN');
      document.getElementById('kpiRejected').textContent = s.rejectedApplications.toLocaleString('en-IN');

      const palette = ['#1b365d', '#7a1c1c', '#d4a017', '#198754', '#0d6efd', '#6f42c1'];
      const b = res.breakdowns;

      upsertChart(
        'chartCourse',
        'bar',
        b.courseWise.map((x) => x.label),
        b.courseWise.map((x) => x.count),
        'Applications',
        palette
      );
      upsertChart(
        'chartMode',
        'pie',
        b.modeWise.map((x) => x.label),
        b.modeWise.map((x) => x.count),
        'Mode of Study',
        ['#1b365d', '#d4a017']
      );
      upsertChart(
        'chartYear',
        'bar',
        b.yearWise.map((x) => String(x.label)),
        b.yearWise.map((x) => x.count),
        'Applications by Passing Year',
        '#1b365d'
      );
      upsertChart(
        'chartDate',
        'bar',
        b.dateWise.map((x) => x.label),
        b.dateWise.map((x) => x.count),
        'Daily Applications',
        '#7a1c1c'
      );
    } catch (err) {
      showAlert('adminGlobalAlert', err.message, 'danger');
    }
  }

  document.getElementById('applyStatFiltersBtn').addEventListener('click', loadDashboardStats);
  document.getElementById('resetStatFiltersBtn').addEventListener('click', () => {
    ['statFromDate', 'statToDate', 'statMode', 'statCourse', 'statPayStatus'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    loadDashboardStats();
  });

  // Settings & Audit Logs
  async function loadSettingsAndAudits() {
    try {
      const [setRes, auditRes] = await Promise.all([
        apiRequest('/api/admin/settings'),
        apiRequest('/api/admin/audit-logs?limit=50')
      ]);

      const map = {};
      (setRes.settings || []).forEach((s) => {
        map[s.setting_key] = s.setting_value;
      });
      document.getElementById('setPortalOpen').checked = map.portal_accepting_applications !== 'false';
      document.getElementById('setRequireAadhaar').checked = map.require_aadhaar === 'true';
      document.getElementById('setRequireSignature').checked = map.require_signature === 'true';
      document.getElementById('setYearMin').value = map.allowed_passing_year_min || '1980';
      document.getElementById('setYearMax').value = map.allowed_passing_year_max || '2026';

      const tbody = document.getElementById('auditLogsTbody');
      const logs = auditRes.logs || [];
      tbody.innerHTML =
        logs.length === 0
          ? '<tr><td colspan="4" class="text-center text-muted py-3">No audit entries yet.</td></tr>'
          : logs
              .map(
                (l) => `<tr>
                  <td>${formatDateTime(l.created_at)}</td>
                  <td><span class="badge bg-secondary">${escapeHtml(l.action)}</span></td>
                  <td>${escapeHtml(l.entity_type)} #${escapeHtml(l.entity_id)}</td>
                  <td>${escapeHtml(l.reason || '-')}</td>
                </tr>`
              )
              .join('');
    } catch (err) {
      showAlert('settingsAlert', err.message, 'danger');
    }
  }

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('settingsAlert', '');
    try {
      const res = await apiRequest('/api/admin/settings', {
        method: 'PUT',
        body: {
          settings: {
            portal_accepting_applications: document.getElementById('setPortalOpen').checked ? 'true' : 'false',
            require_aadhaar: document.getElementById('setRequireAadhaar').checked ? 'true' : 'false',
            require_signature: document.getElementById('setRequireSignature').checked ? 'true' : 'false',
            allowed_passing_year_min: document.getElementById('setYearMin').value,
            allowed_passing_year_max: document.getElementById('setYearMax').value
          }
        }
      });
      showAlert('settingsAlert', res.message, 'success');
      loadSettingsAndAudits();
    } catch (err) {
      showAlert('settingsAlert', err.message, 'danger');
    }
  });

  document.getElementById('btnTabSettings').addEventListener('shown.bs.tab', loadSettingsAndAudits);

  // Expose refresh hook for other modules
  window.SKUAdminRefreshStats = loadDashboardStats;

  await loadDashboardStats();
});
