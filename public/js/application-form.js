/**
 * Student OD Application Form, Automatic Fee Engine, Photo Upload, Preview & Razorpay Checkout
 */
document.addEventListener('DOMContentLoaded', async () => {
  const { apiRequest, escapeHtml, formatINR, renderStatusBadge, showAlert } = window.SKUApi;

  const state = {
    formOptions: null,
    currentApplicationId: new URLSearchParams(window.location.search).get('id') || null,
    currentApp: null,
    calculatedFee: null,
    pendingPhotoFile: null,
    pendingSignatureFile: null
  };

  const modeSel = document.getElementById('MODE_OF_STUDY');
  const courseSel = document.getElementById('COURSE');
  const monthSel = document.getElementById('MONTH_PASS');
  const yearSel = document.getElementById('YEAR_PASS');
  const feeBox = document.getElementById('feeResultBox');
  const remainingSection = document.getElementById('remainingDetailsSection');
  const formEl = document.getElementById('odApplicationForm');
  const previewPanel = document.getElementById('previewPanel');
  const successPanel = document.getElementById('paymentSuccessPanel');

  function setStep(stepNum) {
    for (let i = 1; i <= 4; i++) {
      const el = document.getElementById(`stepInd${i}`);
      el.classList.remove('active', 'completed');
      if (i < stepNum) el.classList.add('completed');
      else if (i === stepNum) el.classList.add('active');
    }
  }

  // 1. Load Modes, Courses, Months, Policy & Student Profile defaults
  async function init() {
    try {
      const [optionsRes, meRes] = await Promise.all([
        apiRequest('/api/student/form-options'),
        apiRequest('/api/auth/me')
      ]);

      state.formOptions = optionsRes;
      const student = meRes.student;

      // Populate Mode of Study dropdown from MySQL (MODE OF STUDY sheet)
      modeSel.innerHTML =
        '<option value="">-- Select Mode --</option>' +
        optionsRes.modes
          .map((m) => `<option value="${escapeHtml(m.mode_name)}">${escapeHtml(m.mode_name)}</option>`)
          .join('');

      // Populate Month of Passing (Jan - Dec)
      monthSel.innerHTML =
        '<option value="">-- Select Month --</option>' +
        optionsRes.months.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');

      // Populate Year of Passing (descending)
      const years = [];
      for (let y = optionsRes.yearMax; y >= optionsRes.yearMin; y--) {
        years.push(`<option value="${y}">${y}</option>`);
      }
      yearSel.innerHTML = '<option value="">-- Select Year --</option>' + years.join('');

      // Apply University Policy flags
      if (optionsRes.requireAadhaar) {
        document.getElementById('aadhaarReqMark').classList.remove('d-none');
        document.getElementById('STUDENT_AADHAR').placeholder = '12-digit Aadhaar (required)';
      }
      if (optionsRes.requireSignature) {
        document.getElementById('signatureUploadWrapper').classList.remove('d-none');
      }

      // Pre-fill student profile fields for new applications
      if (!state.currentApplicationId) {
        document.getElementById('NAME').value = student.full_name || '';
        document.getElementById('DOB').value = String(student.dob || '').slice(0, 10);
        document.getElementById('MOBILE').value = student.mobile || '';
        document.getElementById('MAILID').value = student.email || '';
      } else {
        await loadExistingApplication(state.currentApplicationId);
      }
    } catch (err) {
      if (err.status === 401) {
        window.location.href = '/index.html';
      } else {
        showAlert('formAlert', err.message, 'danger');
      }
    }
  }

  function populateCoursesForMode(modeName) {
    const supported = (state.formOptions.courses || []).filter(
      (c) => c.mode_name.toLowerCase() === String(modeName || '').toLowerCase()
    );
    if (supported.length === 0) {
      courseSel.innerHTML = '<option value="">-- Select Mode First --</option>';
      courseSel.disabled = true;
      return;
    }
    courseSel.innerHTML =
      '<option value="">-- Select Course --</option>' +
      supported
        .map(
          (c) =>
            `<option value="${escapeHtml(c.course_code)}">${escapeHtml(c.course_code)} — ${escapeHtml(c.course_label)}</option>`
        )
        .join('');
    courseSel.disabled = false;
  }

  function updateConditionalCourseMarkers(courseCode) {
    const isUg = String(courseCode || '').toUpperCase() === 'UG';
    document.getElementById('groupReqMark').classList.toggle('d-none', !isUg);
    document.querySelectorAll('.ug-req').forEach((el) => el.classList.toggle('d-none', !isUg));
  }

  // Trigger Backend Fee Calculation when all 4 initial fields are selected
  async function triggerFeeCalculation() {
    const modeOfStudy = modeSel.value;
    const course = courseSel.value;
    const monthPass = monthSel.value;
    const yearPass = yearSel.value;

    updateConditionalCourseMarkers(course);

    if (!modeOfStudy || !course || !monthPass || !yearPass) {
      state.calculatedFee = null;
      feeBox.classList.add('d-none');
      remainingSection.classList.add('d-none');
      setStep(1);
      return;
    }

    feeBox.classList.remove('d-none');
    feeBox.innerHTML = '<div class="alert alert-secondary mb-0">Calculating authoritative OD fee from University database...</div>';

    try {
      const res = await apiRequest('/api/student/calculate-fee', {
        method: 'POST',
        body: { modeOfStudy, course, monthPass, yearPass }
      });

      state.calculatedFee = res.fee;
      feeBox.innerHTML = `
        <div class="fee-banner d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div>
            <div class="small text-uppercase fw-bold text-primary">University Approved Fee Structure</div>
            <div class="fw-semibold">
              ${escapeHtml(res.fee.modeOfStudy)} — ${escapeHtml(res.fee.course)} (${escapeHtml(monthPass)} ${escapeHtml(res.fee.yearPass)})
            </div>
          </div>
          <div class="text-end">
            <div class="small text-muted">Original Degree Application Fee</div>
            <div class="fee-amount-lg">${formatINR(res.fee.odFee)}</div>
          </div>
        </div>`;
      remainingSection.classList.remove('d-none');
      setStep(2);
    } catch (err) {
      state.calculatedFee = null;
      feeBox.innerHTML = `
        <div class="alert alert-danger mb-0 fw-semibold">
          <i class="bi bi-exclamation-triangle-fill me-2"></i>${escapeHtml(err.message)}
        </div>`;
      remainingSection.classList.add('d-none');
      setStep(1);
    }
  }

  modeSel.addEventListener('change', () => {
    populateCoursesForMode(modeSel.value);
    triggerFeeCalculation();
  });
  courseSel.addEventListener('change', triggerFeeCalculation);
  monthSel.addEventListener('change', triggerFeeCalculation);
  yearSel.addEventListener('change', triggerFeeCalculation);

  // Load existing unlocked application for editing
  async function loadExistingApplication(appId) {
    const res = await apiRequest(`/api/student/applications/${encodeURIComponent(appId)}`);
    const a = res.application;

    if (Number(a.payment_locked) === 1 || a.payment_status === 'PAYMENT_SUCCESSFUL') {
      showLockedSuccess(a.application_id);
      return;
    }

    state.currentApp = a;
    showAppIdBanner(a);

    modeSel.value = a.MODE_OF_STUDY;
    populateCoursesForMode(a.MODE_OF_STUDY);
    courseSel.value = a.COURSE;
    monthSel.value = a.MONTH_PASS;
    yearSel.value = String(a.YEAR_PASS);

    await triggerFeeCalculation();

    const fieldNames = [
      'student_htno', 'NAME', 'GENDER', 'DOB', 'FATHER_NAME', 'CATEGORY',
      'MOBILE', 'MAILID', 'POSTAL_ADDRESS', 'COLLEGE', 'GROUPNAME',
      'SECOND_LANGUAGE', 'MEDIUM',
      'PART1_CLASS', 'PART1_MONTH', 'PART1_YEAR', 'PART1_GRADE',
      'PART2_CLASS', 'PART2_MONTH', 'PART2_YEAR', 'PART2_GRADE',
      'PART3_CLASS', 'PART3_MONTH', 'PART3_YEAR', 'PART3_GRADE'
    ];
    for (const f of fieldNames) {
      const el = document.getElementById(f);
      if (el && a[f] !== null && a[f] !== undefined) {
        el.value = f === 'DOB' ? String(a[f]).slice(0, 10) : a[f];
      }
    }

    if (a.Student_photo) {
      document.getElementById('photoPreviewBox').innerHTML = `<img src="/api/student/files/${encodeURIComponent(a.application_id)}/photo?t=${Date.now()}" alt="Student Photo" />`;
    }
  }

  function showAppIdBanner(app) {
    document.getElementById('appIdBanner').classList.remove('d-none');
    document.getElementById('displayAppId').textContent = app.application_id;
    document.getElementById('displayAppStatus').innerHTML = renderStatusBadge(app.application_status);
  }

  // Photo live preview & client-side size validation
  document.getElementById('photoInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      showAlert('formAlert', 'Only JPG, JPEG, or PNG images are allowed for student photograph.', 'danger');
      e.target.value = '';
      return;
    }
    if (file.size > 500 * 1024) {
      showAlert('formAlert', 'Photograph size must not exceed 500 KB.', 'danger');
      e.target.value = '';
      return;
    }
    state.pendingPhotoFile = file;
    const reader = new FileReader();
    reader.onload = (ev) => {
      document.getElementById('photoPreviewBox').innerHTML = `<img src="${ev.target.result}" alt="Preview" />`;
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('signatureInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 500 * 1024) {
      showAlert('formAlert', 'Signature must be JPG or PNG and under 500 KB.', 'danger');
      e.target.value = '';
      return;
    }
    state.pendingSignatureFile = file;
  });

  function collectFormPayload(saveAs) {
    const fd = new FormData(formEl);
    const payload = { saveAs };
    for (const [k, v] of fd.entries()) {
      payload[k] = typeof v === 'string' ? v.trim() : v;
    }
    return payload;
  }

  async function saveApplication(saveAs) {
    showAlert('formAlert', '');
    if (!state.calculatedFee) {
      showAlert('formAlert', 'Please select a valid Mode of Study, Course, Month and Year of Passing with a configured OD fee.', 'danger');
      return null;
    }

    const payload = collectFormPayload(saveAs);
    let res;
    if (!state.currentApplicationId) {
      res = await apiRequest('/api/student/applications', { method: 'POST', body: payload });
      state.currentApplicationId = res.application.application_id;
      const newUrl = `${window.location.pathname}?id=${encodeURIComponent(state.currentApplicationId)}`;
      window.history.replaceState({}, '', newUrl);
    } else {
      res = await apiRequest(`/api/student/applications/${encodeURIComponent(state.currentApplicationId)}`, {
        method: 'PUT',
        body: payload
      });
    }

    state.currentApp = res.application;
    showAppIdBanner(state.currentApp);

    // Upload pending photo if chosen
    if (state.pendingPhotoFile) {
      const pForm = new FormData();
      pForm.append('photo', state.pendingPhotoFile);
      const upRes = await apiRequest(
        `/api/student/applications/${encodeURIComponent(state.currentApplicationId)}/photo`,
        { method: 'POST', body: pForm }
      );
      state.currentApp.Student_photo = upRes.filePath;
      state.pendingPhotoFile = null;
    }

    // Upload pending signature if chosen
    if (state.pendingSignatureFile) {
      const sForm = new FormData();
      sForm.append('signature', state.pendingSignatureFile);
      const upSig = await apiRequest(
        `/api/student/applications/${encodeURIComponent(state.currentApplicationId)}/signature`,
        { method: 'POST', body: sForm }
      );
      state.currentApp.student_signature = upSig.filePath;
      state.pendingSignatureFile = null;
    }

    return state.currentApp;
  }

  // Save Draft Button
  document.getElementById('saveDraftBtn').addEventListener('click', async () => {
    const btn = document.getElementById('saveDraftBtn');
    btn.disabled = true;
    try {
      const app = await saveApplication('DRAFT');
      if (app) {
        showAlert('formAlert', `Draft saved! Your Application ID is ${app.application_id}.`, 'success');
      }
    } catch (err) {
      showAlert('formAlert', err.message, 'danger');
    } finally {
      btn.disabled = false;
    }
  });

  // Save & Preview Button
  document.getElementById('previewAppBtn').addEventListener('click', async () => {
    const btn = document.getElementById('previewAppBtn');
    btn.disabled = true;
    try {
      const app = await saveApplication('SUBMITTED');
      if (!app) return;
      if (!app.Student_photo) {
        showAlert('formAlert', 'Please upload your passport photograph before proceeding to preview & payment.', 'warning');
        return;
      }
      renderPreview(app);
      formEl.classList.add('d-none');
      previewPanel.classList.remove('d-none');
      setStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showAlert('formAlert', err.message, 'danger');
    } finally {
      btn.disabled = false;
    }
  });

  function renderPreview(a) {
    document.getElementById('payBtnAmount').textContent = formatINR(a.OD_AMOUNT);
    document.getElementById('previewContent').innerHTML = `
      <div class="row g-3 align-items-start mb-4">
        <div class="col-md-9">
          <h5 class="fw-bold text-primary mb-1">Application ID: ${escapeHtml(a.application_id)}</h5>
          <div class="text-muted small mb-2">Mode: <strong>${escapeHtml(a.MODE_OF_STUDY)}</strong> | Course: <strong>${escapeHtml(a.COURSE)}</strong> | Passing: <strong>${escapeHtml(a.MONTH_PASS)} ${escapeHtml(a.YEAR_PASS)}</strong></div>
          <div class="fee-banner d-inline-block">
            <span class="fw-semibold">Original Degree Application Fee:</span>
            <span class="fs-4 fw-bold text-danger ms-2">${formatINR(a.OD_AMOUNT)}</span>
          </div>
        </div>
        <div class="col-md-3 text-md-end">
          <img src="/api/student/files/${encodeURIComponent(a.application_id)}/photo?t=${Date.now()}" alt="Student Photo" class="img-thumbnail" style="max-height:145px" />
        </div>
      </div>
      <div class="table-responsive">
        <table class="table table-bordered table-sm small">
          <tbody>
            <tr><th class="table-light" style="width:22%">Hall Ticket No.</th><td>${escapeHtml(a.student_htno)}</td><th class="table-light" style="width:22%">Student Name</th><td>${escapeHtml(a.NAME)}</td></tr>
            <tr><th class="table-light">Father's Name</th><td>${escapeHtml(a.FATHER_NAME)}</td><th class="table-light">Gender / DOB</th><td>${escapeHtml(a.GENDER)} / ${escapeHtml(String(a.DOB || '').slice(0, 10))}</td></tr>
            <tr><th class="table-light">Category</th><td>${escapeHtml(a.CATEGORY)}</td><th class="table-light">Aadhaar</th><td>${escapeHtml(a.aadhaar_masked || 'Not Provided')}</td></tr>
            <tr><th class="table-light">Mobile</th><td>${escapeHtml(a.MOBILE)}</td><th class="table-light">Email</th><td>${escapeHtml(a.MAILID)}</td></tr>
            <tr><th class="table-light">College</th><td colspan="3">${escapeHtml(a.COLLEGE)}</td></tr>
            <tr><th class="table-light">Postal Address</th><td colspan="3">${escapeHtml(a.POSTAL_ADDRESS)}</td></tr>
            <tr><th class="table-light">Group Name</th><td>${escapeHtml(a.GROUPNAME || '-')}</td><th class="table-light">Second Language / Medium</th><td>${escapeHtml(a.SECOND_LANGUAGE || '-')} / ${escapeHtml(a.MEDIUM || '-')}</td></tr>
            <tr><th class="table-light">Part I</th><td colspan="3">${escapeHtml(a.PART1_CLASS || '-')} | ${escapeHtml(a.PART1_MONTH || '-')} ${escapeHtml(a.PART1_YEAR || '-')} | Grade: ${escapeHtml(a.PART1_GRADE || '-')}</td></tr>
            <tr><th class="table-light">Part II</th><td colspan="3">${escapeHtml(a.PART2_CLASS || '-')} | ${escapeHtml(a.PART2_MONTH || '-')} ${escapeHtml(a.PART2_YEAR || '-')} | Grade: ${escapeHtml(a.PART2_GRADE || '-')}</td></tr>
            <tr><th class="table-light">Part III</th><td colspan="3">${escapeHtml(a.PART3_CLASS || '-')} | ${escapeHtml(a.PART3_MONTH || '-')} ${escapeHtml(a.PART3_YEAR || '-')} | Grade: ${escapeHtml(a.PART3_GRADE || '-')}</td></tr>
          </tbody>
        </table>
      </div>
    `;
  }

  // Edit Details from Preview
  document.getElementById('editDetailsBtn').addEventListener('click', () => {
    previewPanel.classList.add('d-none');
    formEl.classList.remove('d-none');
    setStep(2);
  });

  // Proceed to Razorpay Payment
  async function initiateRazorpayPayment(confirmFeeChange = false) {
    const payBtn = document.getElementById('proceedPaymentBtn');
    payBtn.disabled = true;
    showAlert('formAlert', '');

    try {
      const orderRes = await apiRequest('/api/payments/create-order', {
        method: 'POST',
        body: {
          applicationId: state.currentApplicationId,
          confirmFeeChange
        }
      });

      const order = orderRes.order;
      setStep(4);

      const options = {
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'Sri Krishnadevaraya University',
        description: `Original Degree Fee — ${order.applicationId}`,
        image: '/assets/sku-emblem.jpg',
        order_id: order.orderId,
        prefill: order.prefill,
        theme: { color: '#1b365d' },
        handler: async function (response) {
          try {
            showAlert('formAlert', 'Verifying your payment with Razorpay and locking your application...', 'info');
            await apiRequest('/api/payments/verify', {
              method: 'POST',
              body: {
                applicationId: order.applicationId,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature
              }
            });
            showLockedSuccess(order.applicationId);
          } catch (verifyErr) {
            showAlert('formAlert', verifyErr.message, 'danger');
            payBtn.disabled = false;
          }
        },
        modal: {
          ondismiss: async function () {
            await apiRequest('/api/payments/failure', {
              method: 'POST',
              body: {
                applicationId: order.applicationId,
                razorpay_order_id: order.orderId,
                reason: 'Checkout window closed before completing payment'
              }
            }).catch(() => {});
            showAlert('formAlert', 'Payment was not completed. You may retry payment anytime without creating a duplicate application.', 'warning');
            payBtn.disabled = false;
          }
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', async function (resp) {
        const reason = (resp && resp.error && resp.error.description) || 'Payment failed at gateway';
        await apiRequest('/api/payments/failure', {
          method: 'POST',
          body: {
            applicationId: order.applicationId,
            razorpay_order_id: order.orderId,
            reason
          }
        }).catch(() => {});
        showAlert('formAlert', `Payment failed: ${reason}. You can retry payment for the same application.`, 'danger');
        payBtn.disabled = false;
      });

      rzp.open();
    } catch (err) {
      // Handle University fee change confirmation
      if (err.status === 409 && err.data && err.data.feeChanged) {
        const confirmed = window.confirm(
          `The University OD fee has changed from ${formatINR(err.data.oldFee)} to ${formatINR(err.data.newFee)}. Click OK to confirm and proceed with ${formatINR(err.data.newFee)}.`
        );
        if (confirmed) {
          return initiateRazorpayPayment(true);
        }
      } else {
        showAlert('formAlert', err.message, 'danger');
      }
      payBtn.disabled = false;
    }
  }

  document.getElementById('proceedPaymentBtn').addEventListener('click', () => initiateRazorpayPayment(false));

  function showLockedSuccess(applicationId) {
    formEl.classList.add('d-none');
    previewPanel.classList.add('d-none');
    document.getElementById('appIdBanner').classList.add('d-none');
    successPanel.classList.remove('d-none');
    document.getElementById('successAppId').textContent = applicationId;
    document.getElementById('downloadPdfBtn').href = `/api/applications/${encodeURIComponent(applicationId)}/pdf`;
    setStep(4);
    showAlert('formAlert', '');
  }

  await init();
});
