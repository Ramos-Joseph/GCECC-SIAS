const form = document.getElementById('login-form');
const studentNumberInput = document.getElementById('studentNumber');
const passwordInput = document.getElementById('password');
const message = document.getElementById('message');
const togglePasswordButton = document.getElementById('toggle-password');
const roleLine = document.getElementById('auth-role-line');
const portalToggle = document.getElementById('login-portal-toggle');
const tabStudent = document.getElementById('tab-student');
const tabStaff = document.getElementById('tab-staff');
const signupNavLink = document.querySelector('a.signup-link');
const changePasswordLink = document.getElementById('change-password-link');
const changePasswordModal = document.getElementById('change-password-modal');
const changePasswordForm = document.getElementById('change-password-form');
const cpIdentifierLabel = document.getElementById('cp-identifier-label');
const cpIdentifierInput = document.getElementById('cp-identifier');
const cpCurrentPasswordInput = document.getElementById('cp-current-password');
const cpNewPasswordInput = document.getElementById('cp-new-password');
const cpConfirmPasswordInput = document.getElementById('cp-confirm-password');
const cpBackBtn = document.getElementById('cp-back-btn');
const cpMessage = document.getElementById('cp-message');
const cpToggleCurrent = document.getElementById('cp-toggle-current');
const cpToggleNew = document.getElementById('cp-toggle-new');
const cpToggleConfirm = document.getElementById('cp-toggle-confirm');

let loginMode = 'student';

function showMessage(text, isError = false) {
  if (!message) return;
  message.textContent = text;
  message.style.color = isError ? '#b3261e' : '#1b5e20';
}

function showChangePasswordMessage(text, isError = false) {
  if (!cpMessage) return;
  cpMessage.textContent = text;
  cpMessage.style.color = isError ? '#b3261e' : '#1b5e20';
}

function apiBase() {
  const o = window.location && window.location.origin;
  if (o && o !== 'null' && /^https?:/i.test(o)) {
    return `${o.replace(/\/$/, '')}/api`;
  }
  return 'http://localhost:4100/api';
}

function changePasswordUrl() {
  return `${apiBase()}/change-password`;
}

function changePasswordUrlFallback() {
  const base = apiBase().replace(/\/api$/, '');
  return `${base}/change-password`;
}

function setLoginMode(mode) {
  loginMode = mode === 'staff' ? 'staff' : 'student';
  if (portalToggle) portalToggle.setAttribute('data-active', loginMode);
  tabStudent.classList.toggle('is-active', loginMode === 'student');
  tabStaff.classList.toggle('is-active', loginMode === 'staff');
  tabStudent.setAttribute('aria-selected', String(loginMode === 'student'));
  tabStaff.setAttribute('aria-selected', String(loginMode === 'staff'));
  roleLine.textContent = loginMode === 'staff' ? 'STAFF LOGIN' : 'STUDENT LOGIN';
  studentNumberInput.placeholder = loginMode === 'staff' ? 'Employee ID' : 'Student Number';
  if (signupNavLink) {
    signupNavLink.href =
      loginMode === 'staff'
        ? '../signupPage/signupPage.html?portal=staff'
        : '../signupPage/signupPage.html';
  }
  syncChangePasswordIdentifierText();
}

function syncChangePasswordIdentifierText() {
  const isStaff = loginMode === 'staff';
  if (cpIdentifierLabel) cpIdentifierLabel.textContent = isStaff ? 'Employee ID' : 'Student ID';
}

tabStudent.addEventListener('click', () => setLoginMode('student'));
tabStaff.addEventListener('click', () => setLoginMode('staff'));
setLoginMode('student');

function wireEyeToggle(button, input) {
  if (!button || !input) return;
  button.addEventListener('click', () => {
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    button.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    button.setAttribute('title', isHidden ? 'Hide password' : 'Show password');
  });
}

wireEyeToggle(togglePasswordButton, passwordInput);
wireEyeToggle(cpToggleCurrent, cpCurrentPasswordInput);
wireEyeToggle(cpToggleNew, cpNewPasswordInput);
wireEyeToggle(cpToggleConfirm, cpConfirmPasswordInput);

function openChangePasswordModal() {
  if (!changePasswordModal) return;
  if (changePasswordForm) changePasswordForm.reset();
  syncChangePasswordIdentifierText();
  showChangePasswordMessage('', false);
  if (studentNumberInput && cpIdentifierInput) {
    cpIdentifierInput.value = studentNumberInput.value.trim();
  }
  changePasswordModal.hidden = false;
  changePasswordModal.setAttribute('aria-hidden', 'false');
  if (cpIdentifierInput) cpIdentifierInput.focus();
}

function closeChangePasswordModal() {
  if (!changePasswordModal) return;
  changePasswordModal.hidden = true;
  changePasswordModal.setAttribute('aria-hidden', 'true');
}

if (changePasswordLink) {
  changePasswordLink.addEventListener('click', () => {
    openChangePasswordModal();
  });
}

if (cpBackBtn) {
  cpBackBtn.addEventListener('click', () => {
    closeChangePasswordModal();
  });
}

if (changePasswordModal) {
  changePasswordModal.addEventListener('click', (event) => {
    if (event.target === changePasswordModal) {
      closeChangePasswordModal();
    }
  });
}

if (changePasswordForm) {
  changePasswordForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const studentId = cpIdentifierInput ? cpIdentifierInput.value.trim() : '';
    const currentPassword = cpCurrentPasswordInput ? cpCurrentPasswordInput.value : '';
    const newPassword = cpNewPasswordInput ? cpNewPasswordInput.value : '';
    const confirmPassword = cpConfirmPasswordInput ? cpConfirmPasswordInput.value : '';

    if (!studentId) {
      showChangePasswordMessage('Please enter your Student/Staff ID.', true);
      return;
    }
    if (!currentPassword || !newPassword || !confirmPassword) {
      showChangePasswordMessage('Please complete all fields.', true);
      return;
    }
    if (newPassword.length < 8) {
      showChangePasswordMessage('New password must be at least 8 characters.', true);
      return;
    }
    if (newPassword !== confirmPassword) {
      showChangePasswordMessage('New passwords do not match.', true);
      return;
    }
    if (newPassword === currentPassword) {
      showChangePasswordMessage('New password must be different from current password.', true);
      return;
    }

    const submitButton = changePasswordForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    showChangePasswordMessage('Updating password…', false);

    const payload = JSON.stringify({
      identifier: studentId,
      student_id: studentId,
      currentPassword,
      newPassword,
      confirmNewPassword: confirmPassword,
    });

    try {
      let res = await fetch(changePasswordUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      if (!res.ok && res.status === 404) {
        res = await fetch(changePasswordUrlFallback(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showChangePasswordMessage(data.error || 'Could not update password.', true);
        return;
      }

      showChangePasswordMessage('Password changed successfully. You can now log in.', false);
      if (passwordInput) passwordInput.value = '';
      window.setTimeout(() => {
        closeChangePasswordModal();
      }, 500);
    } catch (err) {
      showChangePasswordMessage('Cannot reach server. Ensure the API is running and try again.', true);
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

if (form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const identifier = studentNumberInput.value.trim();
    const password = passwordInput.value;

    if (!identifier || !password) {
      showMessage('Please enter your credentials.', true);
      return;
    }

    try {
      const data = await window.GCECCApi.request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          studentId: identifier,
          role: loginMode === 'staff' ? 'admin' : 'student',
          password,
        }),
      });
      window.GCECCApi.setSession(data.token, data.user);
      if (loginMode === 'staff' || data.user.role === 'admin') {
        const cfg = await window.GCECCApi.request('/time-config');
        window.location.replace(
          cfg.isInitialized ? '../adminPortal/dashboard.html' : '../adminInitialSetupPage/adminInitialSetupPage.html'
        );
        return;
      }
      window.location.replace('../dashboardPage/dashboardPage.html');
    } catch (err) {
      showMessage(err.message || 'Invalid credentials.', true);
    }
  });
}
