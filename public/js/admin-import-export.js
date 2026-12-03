/**
 * University Admin — Bulk Excel/CSV Import & Filtered Report Export Controller
 */
document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, escapeHtml, showAlert } = window.SKUApi;

  // Bulk Import Submit
  const importForm = document.getElementById('bulkImportForm');
  if (importForm) {
    importForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('importAlert', '');
      const resultBox = document.getElementById('importResultBox');
      resultBox.innerHTML = '';

      const fileInput = document.getElementById('importFileInput');
      if (!fileInput.files[0]) {
        showAlert('importAlert', 'Please select an .xlsx or .csv file first.', 'warning');
        return;
      }

      const btn = document.getElementById('importSubmitBtn');
      btn.disabled = true;

      try {
        const fd = new FormData();
        fd.append('file', fileInput.files[0]);
        const res = await apiRequest('/api/admin/import/students', {
          method: 'POST',
          body: fd
        });

        const s = res.summary;
        showAlert('importAlert', res.message, 'success');
        resultBox.innerHTML = `
          <div class="border rounded p-3 bg-light small">
            <div class="row text-center mb-2">
              <div class="col-3"><div class="fw-bold fs-5">${s.totalRecords}</div><div class="text-muted">Total</div></div>
              <div class="col-3"><div class="fw-bold fs-5 text-success">${s.importedCount}</div><div class="text-muted">Imported</div></div>
              <div class="col-3"><div class="fw-bold fs-5 text-warning">${s.duplicateCount}</div><div class="text-muted">Duplicates</div></div>
              <div class="col-3"><div class="fw-bold fs-5 text-danger">${s.invalidCount}</div><div class="text-muted">Invalid</div></div>
            </div>
            ${
              s.errors && s.errors.length > 0
                ? `<div class="mt-2"><strong>Row Error Details (first ${s.errors.length}):</strong>
                    <ul class="mb-0 mt-1">${s.errors
                      .map((er) => `<li>Row ${er.row} (${escapeHtml(er.application_id || 'N/A')}): ${escapeHtml(er.error)}</li>`)
                      .join('')}</ul></div>`
                : ''
            }
          </div>`;
        fileInput.value = '';
        if (window.SKUAdminRefreshStats) window.SKUAdminRefreshStats();
      } catch (err) {
        showAlert('importAlert', err.message, 'danger');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Filtered Export Download
  const exportForm = document.getElementById('exportFilterForm');
  if (exportForm) {
    exportForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const params = new URLSearchParams({
        reportType: document.getElementById('expReportType').value,
        format: document.getElementById('expFormat').value
      });
      const mode = document.getElementById('expMode').value;
      const course = document.getElementById('expCourse').value;
      const yearPass = document.getElementById('expYear').value.trim();
      const paymentStatus = document.getElementById('expPaymentStatus').value;
      const fromDate = document.getElementById('expFromDate').value;
      const toDate = document.getElementById('expToDate').value;

      if (mode) params.set('mode', mode);
      if (course) params.set('course', course);
      if (yearPass) params.set('yearPass', yearPass);
      if (paymentStatus) params.set('paymentStatus', paymentStatus);
      if (fromDate) params.set('fromDate', fromDate);
      if (toDate) params.set('toDate', toDate);

      window.location.href = `/api/admin/export/applications?${params.toString()}`;
    });
  }
});
