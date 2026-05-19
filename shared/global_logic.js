(function () {
  var TODAY_LOCK = new Date();
  TODAY_LOCK.setHours(0, 0, 0, 0);
  var SELECTION_KEY = 'gcecc.currentSelection';

  function q(sel, root) { return (root || document).querySelector(sel); }
  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function formatStatusPill(el, value) {
    el.className = 'status-pill';
    if (value === 'pending') {
      el.classList.add('status-pending');
      el.textContent = 'Pending';
    } else if (value === 'completed') {
      el.classList.add('status-instock');
      el.textContent = 'Completed';
    } else if (value === 'cancelled') {
      el.classList.add('status-lowstock');
      el.textContent = 'Cancelled';
    } else if (value === 'instock') {
      el.classList.add('status-instock');
      el.textContent = 'In-Stock';
    } else if (value === 'lowstock') {
      el.classList.add('status-lowstock');
      el.textContent = 'Low-Stock';
    } else if (value === 'nostock') {
      el.classList.add('status-nostock');
      el.textContent = 'No-Stock';
    }
  }

  function parseDateTime(dateText, timeRange) {
    var d = new Date(String(dateText || '') + 'T00:00:00');
    if (isNaN(d.getTime())) return null;
    var m = String(timeRange || '').match(/-\s*(\d{1,2}):(\d{2})\s*(am|pm)/i);
    if (!m) return d;
    var h = parseInt(m[1], 10);
    var mi = parseInt(m[2], 10);
    var ap = m[3].toLowerCase();
    if (h === 12) h = 0;
    if (ap === 'pm') h += 12;
    d.setHours(h, mi, 0, 0);
    return d;
  }

  function bindStatusMenus() {
    var root = q('[data-status-root]');
    if (!root) return;
    var active;
    root.addEventListener('click', function (e) {
      var trig = e.target.closest('.status-trigger');
      if (trig) {
        e.stopPropagation();
        var menu = q('.status-menu', trig.parentElement || trig.closest('td') || root);
        if (!menu) return;
        if (active && active !== menu) active.classList.remove('is-open');
        menu.classList.toggle('is-open');
        active = menu.classList.contains('is-open') ? menu : null;
        return;
      }

      var opt = e.target.closest('.status-option');
      if (!opt) return;
      var row = opt.closest('tr');
      var pill = row ? q('.status-pill', row) : null;
      if (!pill) return;

      var next = opt.getAttribute('data-status');
      var end = row ? parseDateTime(row.getAttribute('data-date'), row.getAttribute('data-time')) : null;
      if (next === 'completed' && end && end > TODAY_LOCK) {
        if (window.showCustomAlert) {
          window.showCustomAlert('Date Guard: Cannot mark future appointments as Completed.', { title: 'Status Update Blocked', confirmText: 'OK', tone: 'danger' });
        }
        return;
      }

      formatStatusPill(pill, next);
      if (active) active.classList.remove('is-open');
      active = null;
    });

    document.addEventListener('click', function () {
      if (active) active.classList.remove('is-open');
      active = null;
    });
  }

  function fillHalfHourOptions(select) {
    if (!select) return;
    select.innerHTML = '';
    var p = document.createElement('option');
    p.value = '';
    p.textContent = 'Select time';
    select.appendChild(p);
    for (var h = 0; h < 24; h++) {
      for (var m = 0; m < 60; m += 30) {
        var hh = String(h).padStart(2, '0');
        var mm = String(m).padStart(2, '0');
        var value = hh + ':' + mm;
        var hr12 = h % 12 || 12;
        var ap = h < 12 ? 'am' : 'pm';
        var opt = document.createElement('option');
        opt.value = value;
        opt.textContent = hr12 + ':' + mm + ' ' + ap;
        select.appendChild(opt);
      }
    }
  }

  function bindSetup() {
    var form = q('#admin-setup-form');
    if (!form) return;
    var start = q('#setup-start');
    var end = q('#setup-end');
    var bStart = q('#setup-break-start');
    var bEnd = q('#setup-break-end');

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!start.value || !end.value || !bStart.value || !bEnd.value) {
        if (window.showCustomAlert) {
          window.showCustomAlert('Complete all setup fields.', { title: 'Initial Setup', confirmText: 'OK', tone: 'danger' });
        }
        return;
      }
      var nextConfig = {
        workStart: start.value,
        workEnd: end.value,
        breakStart: bStart.value,
        breakEnd: bEnd.value,
        slotMinutes: parseInt(q('#setup-slot').value, 10) || 30,
        dateOverrides: {},
        isInitialized: true,
      };
      try {
        if (window.GCECCApi && window.GCECCApi.getToken()) {
          await window.GCECCApi.request('/time-config', {
            method: 'PATCH',
            body: JSON.stringify(nextConfig),
          });
        }
      } catch (err) {
        if (window.showCustomAlert) {
          window.showCustomAlert(err.message || 'Failed to save setup to server', { title: 'Initial Setup', confirmText: 'OK', tone: 'danger' });
        }
        return;
      }
      if (window.GCECCStore) {
        var state = window.GCECCStore.load();
        state.timeConfig = Object.assign({}, state.timeConfig || {}, nextConfig);
        state.initialized = true;
        window.GCECCStore.save(state);
      }
      window.location.replace('../adminPortal/dashboard.html');
    });
  }

  function adminGate() {
    if (!document.body.dataset.adminPage) return;
    if (window.GCECCApi && window.GCECCApi.getToken()) return;
    var s = window.GCECCStore.load();
    if (!s.initialized && !document.body.dataset.setupPage) {
      window.location.replace('../adminInitialSetupPage/adminInitialSetupPage.html');
    }
  }

  function bindLogoutButtons() {
    qa('[data-logout]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.preventDefault();
        showCustomConfirm('Are you sure you want to logout?', function () {
          if (window.GCECCApi) window.GCECCApi.clearSession();
          window.location.replace('../index.html');
        }, { title: 'Logout', confirmText: 'Confirm', cancelText: 'Cancel', variant: 'logout', tone: 'danger' });
      });
    });
  }

  function bindNavActiveState() {
    var path = String(window.location.pathname || '').toLowerCase();
    var virtualPath = path;
    if (
      path.indexOf('/adminportal/manageitem') !== -1 ||
      path.indexOf('/adminportal/managecategory') !== -1 ||
      path.indexOf('/adminportal/manage_category') !== -1 ||
      path.indexOf('/adminportal/additem') !== -1 ||
      path.indexOf('/adminportal/addcategory') !== -1 ||
      path.indexOf('/adminportal/itemdetails') !== -1 ||
      path.indexOf('/adminportal/edititem') !== -1
    ) {
      virtualPath = '/adminportal/inventory.html';
    }
    qa('.nav-item').forEach(function (link) {
      var href = String(link.getAttribute('href') || '').toLowerCase();
      if (!href || href === '#') return;
      link.classList.toggle('is-active', virtualPath.indexOf(href.replace('./', '')) !== -1);
    });
  }

  var CUSTOM_CONFIRM_MODAL_ID = 'gcecc-custom-confirm-modal';
  var customConfirmState = {
    modal: null,
    title: null,
    cancelBtn: null,
    confirmBtn: null,
    onConfirm: null,
  };

  function hideCustomConfirm() {
    var modal = customConfirmState.modal;
    if (!modal) return;
    modal.classList.add('is-hidden');
    modal.setAttribute('aria-hidden', 'true');
    customConfirmState.onConfirm = null;
    var overlay = document.querySelector('.modal-overlay');
    if (overlay) overlay.style.display = 'none';
    try { modal.style.display = 'none'; } catch (e) {}
  }

  function ensureCustomConfirmModal() {
    // Prefer an existing static confirmation modal (.confirmation-modal) if present
    var existingStatic = document.querySelector('.confirmation-modal');
    var overlay = document.querySelector('.modal-overlay');
    var modal = document.getElementById(CUSTOM_CONFIRM_MODAL_ID) || existingStatic;

    if (!modal) {
      var wrapper = document.createElement('div');
      wrapper.innerHTML =
        '<div id="' + CUSTOM_CONFIRM_MODAL_ID + '" class="custom-confirm-modal is-hidden" aria-hidden="true">' +
          '<div class="custom-confirm-modal__overlay" data-confirm-close></div>' +
          '<div class="custom-confirm-modal__dialog" role="alertdialog" aria-modal="true" aria-labelledby="gceccCustomConfirmTitle">' +
            '<h2 id="gceccCustomConfirmTitle" class="custom-confirm-modal__title" data-confirm-title>Confirm action</h2>' +
            '<div class="custom-confirm-modal__message" data-confirm-message>Are you sure?</div>' +
            '<div class="custom-confirm-modal__actions">' +
              '<button class="custom-confirm-modal__cancel-btn" type="button" data-confirm-cancel>Cancel</button>' +
              '<button class="custom-confirm-modal__confirm-btn" type="button" data-confirm-ok>Confirm</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      modal = wrapper.firstElementChild;
      document.body.appendChild(modal);
    }

    if (!overlay) {
      // If no overlay exists, create one (used by static or dynamic modals)
      overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      document.body.appendChild(overlay);
    }

    if (!customConfirmState.modal) {
      customConfirmState.modal = modal;
      customConfirmState.title = modal.querySelector('[data-confirm-title]') || modal.querySelector('.confirmation-modal__title');
      customConfirmState.cancelBtn = modal.querySelector('[data-confirm-cancel]') || modal.querySelector('.btn-cancel') || modal.querySelector('.custom-confirm-modal__cancel-btn');
      customConfirmState.confirmBtn = modal.querySelector('[data-confirm-ok]') || modal.querySelector('.btn-confirm') || modal.querySelector('.custom-confirm-modal__confirm-btn');

      if (customConfirmState.cancelBtn) {
        customConfirmState.cancelBtn.addEventListener('click', hideCustomConfirm);
      }

      if (customConfirmState.confirmBtn) {
        customConfirmState.confirmBtn.addEventListener('click', function () {
          var callback = customConfirmState.onConfirm;
          hideCustomConfirm();
          if (typeof callback === 'function') {
            callback();
          }
        });
      }

      // Close when clicking overlay
      overlay.addEventListener('click', function () {
        hideCustomConfirm();
      });

      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && customConfirmState.modal && customConfirmState.modal.style.display !== 'none') {
          hideCustomConfirm();
        }
      });
    }

    return modal;
  }

  function openCustomConfirmModal(options) {
    var modal = ensureCustomConfirmModal();
    var variant = options && options.variant === 'logout' ? 'logout' : 'standard';
    var tone = options && options.tone === 'success' ? 'success' : (variant === 'logout' ? 'logout' : 'danger');
    var title = String((options && options.title) || 'Confirm action');
    var confirmText = String((options && options.confirmText) || (variant === 'logout' ? 'Confirm' : 'Delete'));
    var cancelText = String((options && options.cancelText) || 'Cancel');

    modal.dataset.tone = tone;
    modal.dataset.variant = variant;
    modal.classList.remove('is-hidden');
    modal.setAttribute('aria-hidden', 'false');
    var overlay = document.querySelector('.modal-overlay');
    if (overlay) overlay.style.display = 'block';
    try { modal.style.display = 'block'; } catch (e) {}

    if (customConfirmState.title) customConfirmState.title.textContent = title;
    if (customConfirmState.confirmBtn) customConfirmState.confirmBtn.textContent = confirmText;
    if (customConfirmState.cancelBtn) {
      customConfirmState.cancelBtn.textContent = cancelText;
    }

    if (customConfirmState.confirmBtn) customConfirmState.confirmBtn.focus();
  }

  function showModal(options) {
    customConfirmState.onConfirm = options && options.onConfirm;
    openCustomConfirmModal({
      onConfirm: options && options.onConfirm,
      title: options && options.title,
      confirmText: options && options.confirmText,
      cancelText: options && options.cancelText,
      tone: options && options.tone ? options.tone : 'danger',
      variant: options && options.variant ? options.variant : 'standard',
    });
  }

  function showCustomConfirm(message, onConfirm, options) {
    customConfirmState.onConfirm = onConfirm;
    showModal({
      onConfirm: onConfirm,
      title: options && options.title ? options.title : String(message || 'Confirm action'),
      confirmText: options && options.confirmText,
      cancelText: options && options.cancelText,
      tone: options && options.tone ? options.tone : 'danger',
      variant: options && options.variant ? options.variant : 'standard',
    });
  }

  function showCustomAlert(message, options) {
    showModal({
      title: options && options.title ? options.title : 'Notice',
      confirmText: options && options.confirmText ? options.confirmText : 'OK',
      cancelText: options && options.cancelText ? options.cancelText : 'Close',
      tone: options && options.tone ? options.tone : 'danger',
      variant: 'standard',
      onConfirm: options && options.onConfirm,
    });
  }

  function currentSelectionStore() {
    function read() {
      try {
        var raw = window.sessionStorage.getItem(SELECTION_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch (_err) {
        return {};
      }
    }
    function write(next) {
      try {
        window.sessionStorage.setItem(SELECTION_KEY, JSON.stringify(next || {}));
      } catch (_err) {}
    }
    return {
      get: function () { return read(); },
      set: function (next) { write(Object.assign({}, read(), next || {})); },
      clear: function () { write({}); },
    };
  }

  window.GCECCSelection = currentSelectionStore();
  window.showModal = showModal;
  window.showCustomConfirm = showCustomConfirm;
  window.showCustomAlert = showCustomAlert;

  bindStatusMenus();
  bindSetup();
  adminGate();
  bindLogoutButtons();
  bindNavActiveState();
})();
