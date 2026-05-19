(function () {
  var form = document.getElementById('change-password-form');
  var currentPasswordInput = document.getElementById('currentPassword');
  var newPasswordInput = document.getElementById('newPassword');
  var confirmPasswordInput = document.getElementById('confirmPassword');
  var message = document.getElementById('message');
  var toggleCurrentButton = document.getElementById('toggle-current-password');
  var toggleNewButton = document.getElementById('toggle-new-password');
  var toggleConfirmButton = document.getElementById('toggle-confirm-password');

  function showMessage(text, isError) {
    if (!message) return;
    message.textContent = text || '';
    message.classList.toggle('is-error', !!isError);
    message.classList.toggle('is-success', !isError && !!text);
    if (!text) {
      message.classList.remove('is-error', 'is-success');
      message.style.color = '';
      return;
    }
    if (isError) {
      message.style.color = '';
    } else {
      message.style.color = '';
    }
  }

  function wireToggle(button, input) {
    if (!button || !input) return;
    button.addEventListener('click', function () {
      var hidden = input.type === 'password';
      input.type = hidden ? 'text' : 'password';
      button.setAttribute('aria-label', hidden ? 'Hide password' : 'Show password');
    });
  }

  function resolveStudentId() {
    if (
      window.GCECCApi &&
      typeof window.GCECCApi.getUser === 'function'
    ) {
      var u = window.GCECCApi.getUser() || {};
      if (u.studentNumber) return String(u.studentNumber).trim();
      if (u.studentId) return String(u.studentId).trim();
    }
    var params = new URLSearchParams(window.location.search);
    return String(params.get('student') || '').trim();
  }

  /** Same API host as shared/api.js; append path for change-password. */
  function apiBase() {
    var o = window.location && window.location.origin;
    if (o && o !== 'null' && /^https?:/i.test(o)) {
      return o.replace(/\/$/, '') + '/api';
    }
    return 'http://localhost:4100/api';
  }

  function changePasswordUrl() {
    return apiBase() + '/change-password';
  }

  function changePasswordUrlFallback() {
    var base = apiBase().replace(/\/api$/, '');
    return base + '/change-password';
  }

  wireToggle(toggleCurrentButton, currentPasswordInput);
  wireToggle(toggleNewButton, newPasswordInput);
  wireToggle(toggleConfirmButton, confirmPasswordInput);

  if (!form) return;

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    var studentId = resolveStudentId();
    var currentPassword = String(currentPasswordInput.value || '');
    var newPassword = String(newPasswordInput.value || '');
    var confirmPassword = String(confirmPasswordInput.value || '');

    if (!studentId) {
      showMessage('Enter your student number on the login page, then open Change password again.', true);
      return;
    }
    if (!currentPassword || !newPassword || !confirmPassword) {
      showMessage('Please complete all required fields.', true);
      return;
    }
    if (newPassword.length < 8) {
      showMessage('New password must be at least 8 characters.', true);
      return;
    }
    if (newPassword !== confirmPassword) {
      showMessage('New passwords do not match.', true);
      return;
    }

    try {
      var payload = JSON.stringify({
        student_id: studentId,
        currentPassword: currentPassword,
        newPassword: newPassword,
        confirmNewPassword: confirmPassword,
      });
      var res = await fetch(changePasswordUrl(), {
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
      var body = await res.json().catch(function () {
        return {};
      });
      if (!res.ok) {
        var errText =
          body.error ||
          (res.status === 400
            ? 'Current password incorrect.'
            : 'Failed to update password.');
        throw new Error(errText);
      }

      showMessage('Password updated. Redirecting to login…', false);
      setTimeout(function () {
        window.location.replace('loginPage.html');
      }, 900);
    } catch (err) {
      showMessage(err.message || 'Failed to update password.', true);
    }
  });
})();
