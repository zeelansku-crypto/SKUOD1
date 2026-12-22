/**
 * University Admin Login Controller
 */
document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, showAlert } = window.SKUApi;
  const form = document.getElementById('adminLoginForm');
  if (!form) return;

  const toggleBtn = document.getElementById('toggleAdminPwd');
  const pwdInput = document.getElementById('adminPassword');
  if (toggleBtn && pwdInput) {
    toggleBtn.addEventListener('click', () => {
      const isPwd = pwdInput.type === 'password';
      pwdInput.type = isPwd ? 'text' : 'password';
      toggleBtn.innerHTML = isPwd ? '<i class="bi bi-eye-slash"></i>' : '<i class="bi bi-eye"></i>';
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('adminLoginAlert', '');
    const btn = document.getElementById('adminLoginBtn');
    btn.disabled = true;
    try {
      await apiRequest('/api/admin/auth/login', {
        method: 'POST',
        body: {
          username: document.getElementById('adminUsername').value.trim(),
          password: document.getElementById('adminPassword').value
        }
      });
      window.location.href = '/admin-dashboard.html';
    } catch (err) {
      showAlert('adminLoginAlert', err.message, 'danger');
    } finally {
      btn.disabled = false;
    }
  });
});
