/**
 * University Admin — Server-Side Paginated Applications Manager, Verification & Post-Payment Correction
 */
document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, escapeHtml, formatINR, formatDateTime, renderStatusBadge } = window.SKUApi;

  const modalEl = document.getElementById('adminAppModal');
  const modal = new bootstrap.Modal(modalEl);
  let currentPage = 1;
  let totalPages = 1;

  async function loadApplications(page = 1) {
    currentPage = page;
    const params = new URLSearchParams({ page: String(page), limit: '25' });

    const search = document.getElementById('appSearchInput').value.trim();
    const mode = document.getElementById('appFilterMode').value;
    const course = document.getElementById('appFilterCourse').value;
    const yearPass = document.getElementById('appFilterYear').value.trim();
    const paymentStatus = document.getElementById('appFilterPayment').value;

    if (search) params.set('search', search);
    if (mode) params.set('mode', mode);
    if (course) params.set('course', course);
    if (yearPass) params.set('yearPass', yearPass);
    if (paymentStatus) params.set('paymentStatus', paymentStatus);

    const tbody = document.getElementById('adminAppsTbody');
    tbody.innerHTML = '<tr><td colspan="9" class="text-center py-4 text-muted">Loading...</td></tr>';

    try {
      const res = await apiRequest(`/api/admin/applications?${params.toString()}`);
      const { pagination, applications } = res;
      totalPages = Math.max(1, pagination.totalPages || 1);

      document.getElementById('appPaginationSummary').textContent = `Total: ${pagination.total.toLocaleString('en-IN')} applications`;
      document.getElementById('pageIndicator').textContent = `Page ${pagination.page} of ${totalPages}`;
      document.getElementById('prevPageBtn').disabled = pagination.page <= 1;
      document.getElementById('nextPageBtn').disabled = pagination.page >= totalPages;

      if (applications.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center py-4 text-muted">No matching applications found.</td></tr>';
        return;
      }

      tbody.innerHTML = applications
        .map(
          (a) => `<tr>
            <td class="fw-semibold text-primary">${escapeHtml(a.application_id)}</td>
            <td>${escapeHtml(a.NAME)}</td>
            <td>${escapeHtml(a.student_htno)}</td>
            <td>${escapeHtml(a.MODE_OF_STUDY)} / <strong>${escapeHtml(a.COURSE)}</strong></td>
            <td>${escapeHtml(a.YEAR_PASS)}</td>
            <td>${formatINR(a.OD_AMOUNT)} ${a.Amount ? `<div class="small text-success">Paid: ${formatINR(a.Amount)}</div>` : ''}</td>
            <td>${renderStatusBadge(a.payment_status)}</td>
            <td>${renderStatusBadge(a.application_status)}</td>
            <td class="text-end">
              <button class="btn btn-outline-primary btn-sm admin-view-btn" data-id="${escapeHtml(a.application_id)}">Manage</button>
              <a href="/api/applications/${encodeURIComponent(a.application_id)}/pdf" class="btn btn-outline-success btn-sm" title="Download PDF"><i class="bi bi-file-pdf"></i></a>
            </td>
          </tr>`
        )
        .join('');

      tbody.querySelectorAll('.admin-view-btn').forEach((btn) => {
        btn.addEventListener('click', () => openApplicationModal(btn.dataset.id));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-danger text-center py-3">${escapeHtml(err.message)}</td></tr>`;
    }
  }

  async function openApplicationModal(applicationId) {
    const bodyEl = document.getElementById('adminAppModalBody');
    document.getElementById('adminAppModalTitle').textContent = `Manage Application — ${applicationId}`;
    bodyEl.innerHTML = '<div class="text-center py-4">Loading complete details...</div>';
    modal.show();

    try {
      const res = await apiRequest(`/api/admin/applications/${encodeURIComponent(applicationId)}`);
      const a = res.application;
      const payments = res.payments || [];
      const history = res.history || [];

      bodyEl.innerHTML = `
        <div id="modalActionAlert"></div>
        <div class="row g-3 mb-3">
          <div class="col-md-9">
            <h5 class="fw-bold text-primary mb-1">${escapeHtml(a.NAME)} (${escapeHtml(a.application_id)})</h5>
            <div class="small mb-2">
              <strong>Mode/Course:</strong> ${escapeHtml(a.MODE_OF_STUDY)} - ${escapeHtml(a.COURSE)} |
              <strong>HT No:</strong> ${escapeHtml(a.student_htno)} |
              <strong>Passing:</strong> ${escapeHtml(a.MONTH_PASS)} ${escapeHtml(a.YEAR_PASS)}
            </div>
            <div class="d-flex flex-wrap gap-2 align-items-center">
              <span>Payment: ${renderStatusBadge(a.payment_status)}</span>
              <span>Status: ${renderStatusBadge(a.application_status)}</span>
              <span class="badge bg-dark">OD Fee: ${formatINR(a.OD_AMOUNT)}</span>
              <a href="/api/applications/${encodeURIComponent(a.application_id)}/pdf" class="btn btn-success btn-sm ms-auto">
                <i class="bi bi-file-earmark-pdf me-1"></i>Download Official PDF
              </a>
            </div>
          </div>
          <div class="col-md-3 text-md-end">
            ${
              a.Student_photo
                ? `<img src="/api/student/files/${encodeURIComponent(a.application_id)}/photo" alt="Photo" class="img-thumbnail" style="max-height:130px" />`
                : '<span class="text-muted small">No Photo</span>'
            }
          </div>
        </div>

        <!-- Verification Action Panel -->
        <div class="card border-primary mb-3">
          <div class="card-header bg-light fw-bold small">University Verification Action</div>
          <div class="card-body">
            <div class="row g-2 align-items-end">
              <div class="col-md-4">
                <label class="form-label small fw-semibold mb-1">Admin Remarks</label>
                <input type="text" id="verifyRemarks" class="form-control form-control-sm" value="${escapeHtml(a.Remarks || '')}" placeholder="Optional remarks" />
              </div>
              <div class="col-md-4">
                <label class="form-label small fw-semibold mb-1">Rejection Reason (required if rejecting)</label>
                <input type="text" id="rejectReason" class="form-control form-control-sm" value="${escapeHtml(a.rejection_reason || '')}" placeholder="Reason for rejection" />
              </div>
              <div class="col-md-4 d-flex gap-1 flex-wrap">
                <button class="btn btn-info btn-sm text-dark fw-semibold status-action-btn" data-status="UNDER_VERIFICATION">Under Verification</button>
                <button class="btn btn-success btn-sm fw-semibold status-action-btn" data-status="APPROVED">Approve</button>
                <button class="btn btn-danger btn-sm fw-semibold status-action-btn" data-status="REJECTED">Reject</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Authorized Post-Payment Correction Form -->
        <div class="card border-warning mb-3">
          <div class="card-header bg-warning bg-opacity-25 fw-bold small">
            Authorized Post-Payment Correction (Audit-Logged; Paid Fee Amounts Cannot Be Modified)
          </div>
          <div class="card-body">
            <form id="adminCorrectForm" class="row g-2 small">
              <div class="col-md-4"><label class="form-label mb-0">Student Name</label><input class="form-control form-control-sm" name="NAME" value="${escapeHtml(a.NAME)}" /></div>
              <div class="col-md-4"><label class="form-label mb-0">Father's Name</label><input class="form-control form-control-sm" name="FATHER_NAME" value="${escapeHtml(a.FATHER_NAME)}" /></div>
              <div class="col-md-4"><label class="form-label mb-0">Hall Ticket No.</label><input class="form-control form-control-sm" name="student_htno" value="${escapeHtml(a.student_htno)}" /></div>
              <div class="col-md-4"><label class="form-label mb-0">College</label><input class="form-control form-control-sm" name="COLLEGE" value="${escapeHtml(a.COLLEGE)}" /></div>
              <div class="col-md-4"><label class="form-label mb-0">Group Name</label><input class="form-control form-control-sm" name="GROUPNAME" value="${escapeHtml(a.GROUPNAME || '')}" /></div>
              <div class="col-md-4"><label class="form-label mb-0">Mobile</label><input class="form-control form-control-sm" name="MOBILE" value="${escapeHtml(a.MOBILE)}" /></div>
              <div class="col-md-8"><label class="form-label mb-0">Postal Address</label><input class="form-control form-control-sm" name="POSTAL_ADDRESS" value="${escapeHtml(a.POSTAL_ADDRESS)}" /></div>
              <div class="col-md-4"><label class="form-label mb-0 text-danger fw-bold">Mandatory Correction Reason *</label><input class="form-control form-control-sm" name="correctionReason" required placeholder="e.g. Verified spelling per memo" /></div>
              <div class="col-12 text-end mt-2">
                <button type="submit" class="btn btn-warning btn-sm fw-semibold text-dark">Save Audited Correction</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Payments & Status History -->
        <div class="row g-3 small">
          <div class="col-md-6">
            <h6 class="fw-bold">Payment Ledger</h6>
            ${
              payments.length === 0
                ? '<p class="text-muted">No payment records.</p>'
                : `<table class="table table-sm table-bordered">
                    <thead><tr><th>Order</th><th>Payment</th><th>Amt</th><th>Status</th></tr></thead>
                    <tbody>${payments
                      .map(
                        (p) => `<tr><td>${escapeHtml(p.gateway_order_id)}</td><td>${escapeHtml(p.gateway_payment_id || '-')}</td><td>${formatINR(p.amount)}</td><td>${renderStatusBadge(p.status)}</td></tr>`
                      )
                      .join('')}</tbody>
                  </table>`
            }
          </div>
          <div class="col-md-6">
            <h6 class="fw-bold">Status History</h6>
            <ul class="list-group list-group-flush">
              ${history
                .map(
                  (h) => `<li class="list-group-item px-0 py-1 d-flex justify-content-between">
                    <span>${renderStatusBadge(h.new_status)} ${escapeHtml(h.remarks || '')}</span>
                    <span class="text-muted">${formatDateTime(h.created_at)}</span>
                  </li>`
                )
                .join('')}
            </ul>
          </div>
        </div>
      `;

      // Bind status action buttons
      bodyEl.querySelectorAll('.status-action-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const resp = await apiRequest(`/api/admin/applications/${encodeURIComponent(applicationId)}/status`, {
              method: 'PATCH',
              body: {
                status: btn.dataset.status,
                remarks: document.getElementById('verifyRemarks').value.trim(),
                rejectionReason: document.getElementById('rejectReason').value.trim()
              }
            });
            window.SKUApi.showAlert('modalActionAlert', resp.message, 'success');
            loadApplications(currentPage);
            if (window.SKUAdminRefreshStats) window.SKUAdminRefreshStats();
          } catch (err) {
            window.SKUApi.showAlert('modalActionAlert', err.message, 'danger');
          }
        });
      });

      // Bind post-payment correction form
      document.getElementById('adminCorrectForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = {};
        for (const [k, v] of fd.entries()) payload[k] = v;
        try {
          const resp = await apiRequest(`/api/admin/applications/${encodeURIComponent(applicationId)}/correct`, {
            method: 'PUT',
            body: payload
          });
          window.SKUApi.showAlert('modalActionAlert', resp.message, 'success');
          loadApplications(currentPage);
        } catch (err) {
          window.SKUApi.showAlert('modalActionAlert', err.message, 'danger');
        }
      });
    } catch (err) {
      bodyEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
  }

  document.getElementById('btnTabApplications').addEventListener('shown.bs.tab', () => loadApplications(1));
  document.getElementById('appSearchBtn').addEventListener('click', () => loadApplications(1));
  document.getElementById('appResetBtn').addEventListener('click', () => {
    ['appSearchInput', 'appFilterMode', 'appFilterCourse', 'appFilterYear', 'appFilterPayment'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    loadApplications(1);
  });
  document.getElementById('prevPageBtn').addEventListener('click', () => {
    if (currentPage > 1) loadApplications(currentPage - 1);
  });
  document.getElementById('nextPageBtn').addEventListener('click', () => {
    if (currentPage < totalPages) loadApplications(currentPage + 1);
  });
});
