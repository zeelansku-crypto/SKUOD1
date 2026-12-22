/**
 * Student Login, Registration & Forgot Password Frontend Controller
 */
document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, showAlert } = window.SKUApi;

  // Student Login Form
  const loginForm = document.getElementById('studentLoginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('loginAlert', '');
      const btn = document.getElementById('loginBtn');
      btn.disabled = true;
      try {
        await apiRequest('/api/auth/login', {
          method: 'POST',
          body: {
            identifier: document.getElementById('identifier').value.trim(),
            password: document.getElementById('password').value
          }
        });
        window.location.href = '/student-dashboard.html';
      } catch (err) {
        showAlert('loginAlert', err.message, 'danger');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Student Registration Form
  const registerForm = document.getElementById('studentRegisterForm');
  if (registerForm) {
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('registerAlert', '');
      const btn = document.getElementById('registerBtn');
      btn.disabled = true;
      try {
        const res = await apiRequest('/api/auth/register', {
          method: 'POST',
          body: {
            studentName: document.getElementById('studentName').value.trim(),
            dob: document.getElementById('dob').value,
            mobile: document.getElementById('mobile').value.trim(),
            email: document.getElementById('email').value.trim(),
            password: document.getElementById('password').value,
            confirmPassword: document.getElementById('confirmPassword').value
          }
        });
        showAlert(
          'registerAlert',
          `${res.message} Your Student Login ID is: ${res.student.studentLoginId}`,
          'success'
        );
        setTimeout(() => {
          window.location.href = '/student-dashboard.html';
        }, 1200);
      } catch (err) {
        showAlert('registerAlert', err.message, 'danger');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Forgot Password — 3-Factor Identity Verification (Email + Mobile + DOB)
  const idResetForm = document.getElementById('identityResetForm');
  if (idResetForm) {
    idResetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('forgotAlert', '');
      const btn = document.getElementById('idResetBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await apiRequest('/api/auth/reset-password-identity', {
          method: 'POST',
          body: {
            email: document.getElementById('idResetEmail').value.trim(),
            mobile: document.getElementById('idResetMobile').value.trim(),
            dob: document.getElementById('idResetDob').value,
            newPassword: document.getElementById('idNewPassword').value,
            confirmPassword: document.getElementById('idConfirmNewPassword').value
          }
        });
        showAlert('forgotAlert', res.message, 'success');
        setTimeout(() => {
          window.location.href = '/index.html';
        }, 1500);
      } catch (err) {
        showAlert('forgotAlert', err.message, 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // Forgot Password — Request OTP
  const reqOtpForm = document.getElementById('requestOtpForm');
  if (reqOtpForm) {
    reqOtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('forgotAlert', '');
      const btn = document.getElementById('sendOtpBtn');
      if (btn) btn.disabled = true;
      try {
        const email = document.getElementById('forgotEmail').value.trim();
        const res = await apiRequest('/api/auth/forgot-password', {
          method: 'POST',
          body: { email }
        });
        document.getElementById('resetEmail').value = email;
        showAlert('forgotAlert', res.message, res.smtpConfigured === false ? 'warning' : 'info');
      } catch (err) {
        showAlert('forgotAlert', err.message, 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // Forgot Password — Verify OTP & Reset
  const resetForm = document.getElementById('resetPasswordForm');
  if (resetForm) {
    resetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert('forgotAlert', '');
      try {
        const res = await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: {
            email: document.getElementById('resetEmail').value.trim(),
            otp: document.getElementById('resetOtp').value.trim(),
            newPassword: document.getElementById('newPassword').value,
            confirmPassword: document.getElementById('confirmNewPassword').value
          }
        });
        showAlert('forgotAlert', res.message, 'success');
        setTimeout(() => {
          window.location.href = '/index.html';
        }, 1500);
      } catch (err) {
        showAlert('forgotAlert', err.message, 'danger');
      }
    });
  }
});
