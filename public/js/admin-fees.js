/**
 * University Admin — OD Fee Structure Management Controller
 */
document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, escapeHtml, formatINR, formatDateTime, showAlert } = window.SKUApi;

  const feeModeSel = document.getElementById('feeMode');
  const feeCourseSel = document.getElementById('feeCourseGroup');

  function syncFeeCourseOptions() {
    if (feeModeSel.value === 'Regular') {
      feeCourseSel.innerHTML = '<option value="UG/PG">UG/PG (Common Regular Schedule for UG, PG, BTECH, BED, MPHIL, PHD)</option>';
    } else {
      feeCourseSel.innerHTML = [
        '<option value="UG">UG</option>',
        '<option value="PG">PG</option>',
        '<option value="BED">BED</option>',
        '<option value="MPHIL">MPHIL</option>'
      ].join('');
    }
  }

  feeModeSel.addEventListener('change', syncFeeCourseOptions);
  syncFeeCourseOptions();

  async function loadFees() {
    const params = new URLSearchParams();
    const mode = document.getElementById('filterFeeMode').value;
    const year = document.getElementById('filterFeeYear').value.trim();
    if (mode) params.set('mode', mode);
    if (year) params.set('passedYear', year);

    const tbody = document.getElementById('feeTableBody');
    try {
      const [feeRes, histRes] = await Promise.all([
        apiRequest(`/api/admin/fees?${params.toString()}`),
        apiRequest('/api/admin/fees/history')
      ]);

      const fees = feeRes.fees || [];
      tbody.innerHTML =
        fees.length === 0
          ? '<tr><td colspan="7" class="text-center py-3 text-muted">No fee records found.</td></tr>'
          : fees
              .map(
                (f) => `<tr>
                  <td>${escapeHtml(f.mode_of_study)}</td>
                  <td><strong>${escapeHtml(f.course_group)}</strong></td>
                  <td>${escapeHtml(f.passed_year)}</td>
                  <td class="fw-bold text-primary">${formatINR(f.od_fee)}</td>
                  <td>${f.is_active ? '<span class="badge bg-success">Active</span>' : '<span class="badge bg-secondary">Inactive</span>'}</td>
                  <td><span class="small text-muted">${escapeHtml(f.source_tag)}</span></td>
                  <td class="text-end">
                    <button class="btn btn-outline-primary btn-sm edit-fee-btn" data-id="${f.id}" data-fee="${f.od_fee}" data-label="${escapeHtml(`${f.mode_of_study} ${f.course_group} ${f.passed_year}`)}">Edit</button>
                    <button class="btn btn-outline-${f.is_active ? 'warning' : 'success'} btn-sm toggle-fee-btn" data-id="${f.id}" data-active="${f.is_active ? 0 : 1}">${f.is_active ? 'Disable' : 'Enable'}</button>
                  </td>
                </tr>`
              )
              .join('');

      tbody.querySelectorAll('.edit-fee-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const newVal = window.prompt(`Enter new OD Fee (₹) for ${btn.dataset.label}:`, btn.dataset.fee);
          if (newVal === null) return;
          const remarks = window.prompt('Enter reason/notification reference for this fee update:', 'University Fee Revision') || '';
          try {
            const resp = await apiRequest(`/api/admin/fees/${btn.dataset.id}`, {
              method: 'PUT',
              body: { od_fee: Number(newVal), remarks }
            });
            showAlert('feeFormAlert', resp.message, 'success');
            loadFees();
          } catch (err) {
            showAlert('feeFormAlert', err.message, 'danger');
          }
        });
      });

      tbody.querySelectorAll('.toggle-fee-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const resp = await apiRequest(`/api/admin/fees/${btn.dataset.id}`, {
              method: 'PUT',
              body: { is_active: Number(btn.dataset.active), remarks: 'Status toggled by Admin' }
            });
            showAlert('feeFormAlert', resp.message, 'success');
            loadFees();
          } catch (err) {
            showAlert('feeFormAlert', err.message, 'danger');
          }
        });
      });

      const histBody = document.getElementById('feeHistoryBody');
      const hist = histRes.history || [];
      histBody.innerHTML =
        hist.length === 0
          ? '<tr><td colspan="5" class="text-center text-muted py-2">No fee modifications recorded yet.</td></tr>'
          : hist
              .map(
                (h) => `<tr>
                  <td>${formatDateTime(h.created_at)}</td>
                  <td>${escapeHtml(h.mode_of_study)} / ${escapeHtml(h.course_group)} (${escapeHtml(h.passed_year)})</td>
                  <td><span class="badge bg-info text-dark">${escapeHtml(h.action_type)}</span></td>
                  <td>${h.old_fee ? formatINR(h.old_fee) : '-'} &rarr; <strong>${formatINR(h.new_fee)}</strong></td>
                  <td>${escapeHtml(h.remarks || '-')}</td>
                </tr>`
              )
              .join('');
    } catch (err) {
      showAlert('feeFormAlert', err.message, 'danger');
    }
  }

  document.getElementById('addFeeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('feeFormAlert', '');
    try {
      const resp = await apiRequest('/api/admin/fees', {
        method: 'POST',
        body: {
          mode_of_study: feeModeSel.value,
          course_group: feeCourseSel.value,
          passed_year: Number(document.getElementById('feeYear').value),
          od_fee: Number(document.getElementById('feeAmount').value),
          remarks: document.getElementById('feeRemarks').value.trim()
        }
      });
      showAlert('feeFormAlert', resp.message, 'success');
      document.getElementById('feeYear').value = '';
      document.getElementById('feeAmount').value = '';
      document.getElementById('feeRemarks').value = '';
      loadFees();
    } catch (err) {
      showAlert('feeFormAlert', err.message, 'danger');
    }
  });

  document.getElementById('searchFeeBtn').addEventListener('click', loadFees);
  document.getElementById('btnTabFees').addEventListener('shown.bs.tab', loadFees);
});
