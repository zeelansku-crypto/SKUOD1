/**
 * Student Dashboard Frontend Controller
 */
document.addEventListener('DOMContentLoaded', async () => {
  const { apiRequest, escapeHtml, formatINR, formatDate, formatDateTime, renderStatusBadge, showAlert } =
    window.SKUApi;

  const detailModal = new bootstrap.Modal(document.getElementById('appDetailModal'));

  async function loadProfile() {
    try {
      const res = await apiRequest('/api/auth/me');
      const s = res.student;
      document.getElementById('navStudentName').textContent = s.full_name;
      document.getElementById('navStudentLoginId').textContent = s.student_login_id;
      document.getElementById('welcomeName').textContent = s.full_name;
      document.getElementById('badgeLoginId').textContent = s.student_login_id;

      document.getElementById('profLoginId').value = s.student_login_id;
      document.getElementById('profFullName').value = s.full_name;
      document.getElementById('profDob').value = String(s.dob || '').slice(0, 10);
      document.getElementById('profMobile').value = s.mobile;
      document.getElementById('profEmail').value = s.email;
    } catch (err) {
      if (err.status === 401) {
        window.location.href = '/index.html';
      } else {
        showAlert('dashboardAlert', err.message, 'danger');
      }
    }
  }

  async function loadApplications() {
    const tbody = document.getElementById('applicationsTableBody');
    try {
      const res = await apiRequest('/api/student/applications');
      const apps = res.applications || [];
      document.getElementById('appCountBadge').textContent = `${apps.length} Application${apps.length === 1 ? '' : 's'}`;

      if (apps.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" class="text-center py-5">
              <p class="text-muted mb-2">You have not submitted any Original Degree applications yet.</p>
              <a href="/apply.html" class="btn btn-sku btn-sm"><i class="bi bi-plus-circle me-1"></i>Start New OD Application</a>
            </td>
          </tr>`;
        return;
      }

      tbody.innerHTML = apps
        .map((app) => {
          const isPaid = app.payment_status === 'PAYMENT_SUCCESSFUL';
          const isLocked = Number(app.payment_locked) === 1 || isPaid;

          const actionButtons = [];
          actionButtons.push(
            `<button class="btn btn-outline-secondary btn-sm view-app-btn" data-id="${escapeHtml(app.application_id)}"><i class="bi bi-eye"></i> View</button>`
          );
          if (!isLocked) {
            actionButtons.push(
              `<a href="/apply.html?id=${encodeURIComponent(app.application_id)}" class="btn btn-outline-primary btn-sm"><i class="bi bi-pencil"></i> Edit / Pay</a>`
            );
          }
          if (isPaid) {
            actionButtons.push(
              `<a href="/api/applications/${encodeURIComponent(app.application_id)}/pdf" class="btn btn-success btn-sm"><i class="bi bi-file-earmark-pdf"></i> Download PDF</a>`
            );
          }

          return `
            <tr>
              <td class="fw-semibold text-primary">${escapeHtml(app.application_id)}</td>
              <td>${escapeHtml(app.MODE_OF_STUDY)} / <strong>${escapeHtml(app.COURSE)}</strong></td>
              <td>${escapeHtml(app.student_htno)}</td>
              <td>${escapeHtml(app.MONTH_PASS)} ${escapeHtml(app.YEAR_PASS)}</td>
              <td class="fw-bold">${formatINR(app.OD_AMOUNT)}</td>
              <td>${renderStatusBadge(app.payment_status)}</td>
              <td>
                ${renderStatusBadge(app.application_status)}
                ${app.rejection_reason ? `<div class="small text-danger mt-1">Reason: ${escapeHtml(app.rejection_reason)}</div>` : ''}
              </td>
              <td class="text-end">
                <div class="d-inline-flex gap-1 flex-wrap justify-content-end">${actionButtons.join('')}</div>
              </td>
            </tr>`;
        })
        .join('');

      tbody.querySelectorAll('.view-app-btn').forEach((btn) => {
        btn.addEventListener('click', () => openDetailModal(btn.dataset.id));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-danger text-center py-4">${escapeHtml(err.message)}</td></tr>`;
    }
  }

  async function openDetailModal(applicationId) {
    const bodyEl = document.getElementById('appDetailBody');
    bodyEl.innerHTML = '<div class="text-center py-4">Loading application details...</div>';
    detailModal.show();

    try {
      const res = await apiRequest(`/api/student/applications/${encodeURIComponent(applicationId)}`);
      const a = res.application;
      const payments = res.payments || [];
      const history = res.history || [];

      bodyEl.innerHTML = `
        <div class="row g-3 mb-3">
          <div class="col-md-8">
            <h6 class="fw-bold text-primary mb-2">${escapeHtml(a.application_id)} — ${escapeHtml(a.NAME)}</h6>
            <div class="small">
              <div><strong>Mode / Course:</strong> ${escapeHtml(a.MODE_OF_STUDY)} — ${escapeHtml(a.COURSE)}</div>
              <div><strong>Hall Ticket:</strong> ${escapeHtml(a.student_htno)} | <strong>Passing:</strong> ${escapeHtml(a.MONTH_PASS)} ${escapeHtml(a.YEAR_PASS)}</div>
              <div><strong>College:</strong> ${escapeHtml(a.COLLEGE)}</div>
              <div><strong>OD Fee:</strong> ${formatINR(a.OD_AMOUNT)} | <strong>Payment Status:</strong> ${renderStatusBadge(a.payment_status)}</div>
              <div><strong>Application Status:</strong> ${renderStatusBadge(a.application_status)}</div>
              ${a.gateway_payment_id ? `<div><strong>Razorpay Payment ID:</strong> ${escapeHtml(a.gateway_payment_id)} | <strong>Date:</strong> ${formatDateTime(a.payment_date)}</div>` : ''}
            </div>
          </div>
          <div class="col-md-4 text-md-end">
            ${
              a.Student_photo
                ? `<img src="/api/student/files/${encodeURIComponent(a.application_id)}/photo" alt="Student Photo" class="img-thumbnail" style="max-height:130px" />`
                : '<span class="text-muted small">No photo uploaded</span>'
            }
          </div>
        </div>
        <hr />
        <h6 class="fw-bold">Payment Attempts</h6>
        ${
          payments.length === 0
            ? '<p class="text-muted small">No payment attempts yet.</p>'
            : `<div class="table-responsive"><table class="table table-sm table-bordered small">
                <thead><tr><th>Order ID</th><th>Payment ID</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
                <tbody>
                  ${payments
                    .map(
                      (p) => `<tr>
                        <td>${escapeHtml(p.gateway_order_id)}</td>
                        <td>${escapeHtml(p.gateway_payment_id || '-')}</td>
                        <td>${formatINR(p.amount)}</td>
                        <td>${renderStatusBadge(p.status)}</td>
                        <td>${formatDateTime(p.paid_at || p.created_at)}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table></div>`
        }
        <h6 class="fw-bold mt-3">Application Status Timeline</h6>
        <ul class="list-group list-group-flush small">
          ${history
            .map(
              (h) => `<li class="list-group-item px-0 d-flex justify-content-between">
                <span>${renderStatusBadge(h.new_status)} ${escapeHtml(h.remarks || '')}</span>
                <span class="text-muted">${formatDateTime(h.created_at)}</span>
              </li>`
            )
            .join('')}
        </ul>
      `;
    } catch (err) {
      bodyEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
  }

  // Profile update
  document.getElementById('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('profileAlert', '');
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: {
          fullName: document.getElementById('profFullName').value.trim(),
          dob: document.getElementById('profDob').value
        }
      });
      showAlert('profileAlert', res.message, 'success');
      await loadProfile();
    } catch (err) {
      showAlert('profileAlert', err.message, 'danger');
    }
  });

  // Logout
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/index.html';
  });

  await loadProfile();
  await loadApplications();
});
