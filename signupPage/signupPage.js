const form = document.getElementById('register-form');
const studentNumberInput = document.getElementById('studentNumber');
const passwordInput = document.getElementById('password');
const confirmPasswordInput = document.getElementById('confirmPassword');
const message = document.getElementById('message');
const togglePassword = document.getElementById('toggle-password');
const toggleConfirm = document.getElementById('toggle-confirm');
const signupRoleLine = document.getElementById('signup-role-line');
const signupIdLabel = document.getElementById('signup-id-label');
const portalToggle = document.getElementById('signup-portal-toggle');
const tabStudent = document.getElementById('signup-tab-student');
const tabStaff = document.getElementById('signup-tab-staff');
const verifyBtn = document.getElementById('verify-btn');
const verificationFeedback = document.getElementById('verification-feedback');
const verificationMessage = document.getElementById('verification-message');
const verifiedInfo = document.getElementById('verified-info');
const stageVerify = document.getElementById('stage-verify');
const stagePassword = document.getElementById('stage-password');
const firstNameInput = document.getElementById('firstName');
const surnameInput = document.getElementById('surname');

const STUDENT_ID = /^\d{6,12}$/;
const STAFF_ID = /^[a-zA-Z0-9._-]{3,32}$/;
const params = new URLSearchParams(window.location.search);

let signupPortal = params.get('portal') === 'staff' ? 'staff' : 'student';
let verifiedData = null;

function signupRoleForApi() {
  return signupPortal === 'staff' ? 'admin' : 'student';
}

function setSignupPortal(mode) {
  signupPortal = mode === 'staff' ? 'staff' : 'student';
  if (portalToggle) portalToggle.setAttribute('data-active', signupPortal);
  if (tabStudent) {
    tabStudent.classList.toggle('is-active', signupPortal === 'student');
    tabStudent.setAttribute('aria-selected', String(signupPortal === 'student'));
  }
  if (tabStaff) {
    tabStaff.classList.toggle('is-active', signupPortal === 'staff');
    tabStaff.setAttribute('aria-selected', String(signupPortal === 'staff'));
  }
  syncSignupRole();
}

function syncSignupRole() {
  if (signupRoleLine) {
    signupRoleLine.textContent = signupPortal === 'staff' ? 'STAFF SIGN UP' : 'STUDENT SIGN UP';
  }
  if (signupIdLabel) {
    signupIdLabel.textContent = signupPortal === 'staff' ? 'Employee ID' : 'Student ID';
  }
}

function showMessage(text, isError = false) {
  if (!message) return;
  message.textContent = text;
  message.style.color = isError ? '#b3261e' : '#1b5e20';
}

function showFeedback(text) {
  if (verificationFeedback && verificationMessage) {
    verificationMessage.textContent = text;
    verificationMessage.style.color = '#666';
    if (verificationFeedback.querySelector('.spinner')) {
      verificationFeedback.querySelector('.spinner').style.display = 'inline-block';
    }
    verificationFeedback.style.display = 'block';
  }
}

function hideFeedback() {
  if (verificationFeedback) {
    verificationFeedback.style.display = 'none';
  }
}

function showVerificationError(text) {
  if (verificationFeedback && verificationMessage) {
    verificationMessage.textContent = text;
    verificationMessage.style.color = '#c62828';
    const spinner = verificationFeedback.querySelector('.spinner');
    if (spinner) {
      spinner.style.display = 'none';
    }
    verificationFeedback.style.display = 'block';
  } else {
    showMessage(text, true);
  }
}

function showVerifiedInfo(verified) {
  if (!verifiedInfo) return;
  
  const nameEl = document.getElementById('verified-name');
  const deptEl = document.getElementById('verified-department');
  const roleEl = document.getElementById('verified-role');
  const msgEl = document.getElementById('verified-message');
  
  if (nameEl) nameEl.textContent = verified.name || `${verified.firstName} ${verified.lastName}`;
  if (deptEl) deptEl.textContent = verified.department || '—';
  if (roleEl) roleEl.textContent = verified.role || 'Student';
  if (msgEl) msgEl.textContent = verified.message || 'Verified!';
  
  verifiedInfo.classList.add('is-shown');
}

function splitVerifiedName(verified) {
  var firstName = String(verified && verified.firstName ? verified.firstName : '').trim();
  var lastName = String(verified && verified.lastName ? verified.lastName : '').trim();
  var rawName = String(verified && verified.name ? verified.name : '').trim();

  if ((!firstName || !lastName) && rawName) {
    if (rawName.indexOf(',') !== -1) {
      var parts = rawName.split(',');
      lastName = String(parts[0] || '').trim();
      firstName = String(parts.slice(1).join(',') || '').trim();
    } else {
      var tokens = rawName.split(/\s+/);
      if (tokens.length > 1) {
        firstName = String(tokens[0] || '').trim();
        lastName = tokens.slice(1).join(' ').trim();
      } else if (!firstName) {
        firstName = rawName;
      }
    }
  }

  return {
    firstName: firstName,
    lastName: lastName,
  };
}

function populateOfficialNameFields(verified) {
  var splitName = splitVerifiedName(verified);
  var officialFirstName = splitName.firstName || '';
  var officialLastName = splitName.lastName || '';

  if (firstNameInput) {
    firstNameInput.value = officialFirstName;
    firstNameInput.readOnly = true;
  }
  if (surnameInput) {
    surnameInput.value = officialLastName;
    surnameInput.readOnly = true;
  }
}

function switchToPasswordStage() {
  if (stageVerify) stageVerify.classList.remove('is-active');
  if (stagePassword) stagePassword.classList.add('is-active');
}

function wireToggle(button, input) {
  if (!button || !input) return;
  button.type = 'button';
  button.setAttribute('aria-label', 'Show password');
  button.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-pressed', show ? 'true' : 'false');
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
}

wireToggle(togglePassword, passwordInput);
wireToggle(toggleConfirm, confirmPasswordInput);

if (tabStudent) tabStudent.addEventListener('click', () => setSignupPortal('student'));
if (tabStaff) tabStaff.addEventListener('click', () => setSignupPortal('staff'));
setSignupPortal(signupPortal);

/**
 * VERIFY ID BUTTON - Step A & B Verification
 */
if (verifyBtn) {
  verifyBtn.addEventListener('click', async (event) => {
    event.preventDefault();

    const gcId = studentNumberInput.value.trim();

    if (!gcId) {
      showMessage('Please enter your ID.', true);
      return;
    }

    // Validate ID format
    if (signupPortal === 'student' && !STUDENT_ID.test(gcId)) {
      showMessage('Student number must be 6–12 digits.', true);
      return;
    }
    if (signupPortal === 'staff' && !STAFF_ID.test(gcId)) {
      showMessage('Employee ID must be 3–32 characters.', true);
      return;
    }

    // Show spinner
    showFeedback('Verifying...');
    verifyBtn.disabled = true;

    try {
      const selectedRole = signupPortal === 'staff' ? 'Staff' : 'Student';
      const payload = JSON.stringify({
        gc_id: gcId,
        selectedRole: selectedRole,
        currentPortal: selectedRole,
      });

      const verifyPath = '/auth/verify-id?selectedRole=' + encodeURIComponent(selectedRole) + '&currentPortal=' + encodeURIComponent(selectedRole);
      const response = await window.GCECCApi.request(verifyPath, {
        method: 'POST',
        body: payload,
      });

      hideFeedback();
      verifyBtn.disabled = false;

      // Verification successful - store verified data
      verifiedData = response;

      populateOfficialNameFields(response);
      
      // Show verified info
      showVerifiedInfo(response);
      
        // Populate hidden official fields so frontend cannot override them
        try {
          const gcIdEl = document.getElementById('gc_id');
          const firstHidden = document.getElementById('firstName_hidden');
          const lastHidden = document.getElementById('lastName_hidden');
          const deptHidden = document.getElementById('department_hidden');
          if (gcIdEl) gcIdEl.value = response.gc_id || gcId;
          if (firstHidden) firstHidden.value = response.firstName || '';
          if (lastHidden) lastHidden.value = response.lastName || '';
          if (deptHidden) deptHidden.value = response.department || '';
        } catch (e) {
          // ignore
        }

        // Auto-toggle to Staff if registry says Staff/Admin, then lock toggles
        try {
          const registryRole = String(response.role || '').toLowerCase();
          if (registryRole === 'staff' || registryRole === 'admin') {
            setSignupPortal('staff');
          } else {
            setSignupPortal('student');
          }
            // Disable manual switching after verification
            if (tabStudent) tabStudent.disabled = true;
            if (tabStaff) tabStaff.disabled = true;
            if (portalToggle) portalToggle.classList.add('field--disabled');
            // Lock the ID input so it cannot be changed after verification
            if (studentNumberInput) studentNumberInput.readOnly = true;
        } catch (e) {
          // ignore
        }
      
      // Switch to password stage after brief delay
      window.setTimeout(() => {
        switchToPasswordStage();
      }, 500);

      showMessage('');
    } catch (err) {
      verifyBtn.disabled = false;
      showVerificationError(err.message || 'Verification failed.');
    }
  });
}

/**
 * FORM SUBMIT - Account Creation
 */
if (form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    // Ensure we have verified data
    if (!verifiedData) {
      showMessage('Please verify your ID first.', true);
      return;
    }

    const password = passwordInput.value;
    const confirmPassword = confirmPasswordInput.value;

    if (!password || !confirmPassword) {
      showMessage('Please enter and confirm your password.', true);
      return;
    }

    if (password.length < 6) {
      showMessage('Password must be at least 6 characters.', true);
      return;
    }

    if (password !== confirmPassword) {
      showMessage('Password and confirmation do not match.', true);
      return;
    }

    try {
      var verifiedName = splitVerifiedName(verifiedData);
      const payload = JSON.stringify({
        gc_id: verifiedData.gc_id,
        firstName: firstNameInput ? String(firstNameInput.value || verifiedName.firstName || '').trim() : String(verifiedName.firstName || '').trim(),
        lastName: surnameInput ? String(surnameInput.value || verifiedName.lastName || '').trim() : String(verifiedName.lastName || '').trim(),
        department: (document.getElementById('department_hidden') || {}).value || '',
        currentPortal: signupPortal === 'staff' ? 'Staff' : 'Student',
        password,
      });

      const signupPath = '/auth/signup?currentPortal=' + encodeURIComponent(signupPortal === 'staff' ? 'Staff' : 'Student');
      await window.GCECCApi.request(signupPath, {
        method: 'POST',
        body: payload,
      });

      showMessage('Account created successfully. Redirecting to login...');
      form.reset();
      verifiedData = null;
      
      window.setTimeout(() => {
        window.location.href = '../loginPage/loginPage.html';
      }, 1000);
    } catch (err) {
      showMessage(err.message || 'Registration failed.', true);
    }
  });
}
