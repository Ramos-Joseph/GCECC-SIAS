(async function () {
  'use strict';

  function resolveApiBase() {
    var origin = window.location.origin;
    if (origin && origin !== 'null' && /^https?:/i.test(origin)) {
      return origin.replace(/\/$/, '') + '/api';
    }
    return 'http://localhost:4100/api';
  }

  function getAuthHeaders() {
    var headers = { 'Content-Type': 'application/json' };
    var token = window.GCECCApi && window.GCECCApi.getToken ? window.GCECCApi.getToken() : '';
    if (token) headers.Authorization = 'Bearer ' + token;
    return headers;
  }

  function escHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var currentUser = window.GCECCApi.getUser ? window.GCECCApi.getUser() : {};
  if (String(currentUser.role || '').toLowerCase() !== 'admin') {
    if (window.GCECCApi.clearSession) {
      window.GCECCApi.clearSession();
    }
    window.location.href = '../loginPage/loginPage.html?reason=admin';
    return;
  }

  if (window.GCECCShell && window.GCECCShell.wire) {
    window.GCECCShell.wire();
  }

  var apiBase = resolveApiBase();
  const TODAY_KEY = new Date().toLocaleDateString('en-CA');
  var dashboardStatusMessage = document.getElementById('dashboard-status-message');
  var lowStockValue = document.getElementById('low-stock-value');
  var upcomingAppointmentsValue = document.getElementById('upcoming-appointments-value');
  var notifList = document.getElementById('admin-notif-list');
  var clearBtn = document.getElementById('admin-clear-notifications');
  var dateLabel = document.getElementById('today-date-label');

  function setDashboardMessage(message, tone) {
    if (!dashboardStatusMessage) return;
    dashboardStatusMessage.textContent = message || '';
    dashboardStatusMessage.style.color = tone === 'error' ? '#b21f1f' : '#69756c';
  }

  function updateStatValue(node, value) {
    if (!node) return;
    node.textContent = String(value == null ? '--' : value);
  }

  async function loadDashboardStats() {
    try {
      setDashboardMessage('Refreshing system overview...');
      var stats = await window.GCECCApi.request('/admin/dashboard-stats');
      updateStatValue(lowStockValue, stats && stats.inventory ? stats.inventory.lowstockItems : 0);
      updateStatValue(upcomingAppointmentsValue, stats && stats.appointments ? stats.appointments.pendingNext7Days : 0);
      setDashboardMessage('Overview updated just now.');
      return stats;
    } catch (err) {
      console.error('[dashboard] Failed to load dashboard stats:', err);
      updateStatValue(lowStockValue, '--');
      updateStatValue(upcomingAppointmentsValue, '--');
      setDashboardMessage(err.message || 'Failed to load dashboard stats.', 'error');
      return null;
    }
  }

  function showEmptyNotifications() {
    if (notifList) {
      notifList.innerHTML = '<li class="notifications-placeholder">No new notifications.</li>';
    }
  }

  function normalizeStatus(status){
    var value = String(status || 'Pending').trim().toLowerCase();
    if(value === 'pending' || value === 'approved' || value === 'confirmed') return 'Pending';
    if(value === 'complete' || value === 'completed') return 'Complete';
    if(value === 'not complete' || value === 'notcomplete' || value === 'not-complete' || value === 'cancelled' || value === 'canceled' || value === 'declined') return 'Not Complete';
    return 'Pending';
  }

  function displayStatus(status){
    var normalized = normalizeStatus(status);
    if(normalized === 'Complete') return 'Complete';
    if(normalized === 'Not Complete') return 'Cancelled';
    return 'Pending';
  }

  function statusToneClass(status){
    var normalized = normalizeStatus(status);
    if(normalized === 'Complete') return 'tone-success';
    if(normalized === 'Not Complete') return 'tone-danger';
    return 'tone-warning';
  }

  function renderItems(appt){
    if(Array.isArray(appt.items) && appt.items.length){
      return appt.items.map(function(item){
        var label = item.itemName || '-';
        var spec = item.selectedSpecs && typeof item.selectedSpecs === 'object' ? Object.keys(item.selectedSpecs).map(function(key){ return item.selectedSpecs[key]; }).filter(Boolean).join(' - ') : '';
        var qty = Number(item.quantity || 0);
        return '<div class="appointment-card__spec-item">' + escHtml(label + ' - ' + (spec || 'No specifications') + ' (Qty: ' + qty + ')') + '</div>';
      }).join('');
    }
    return '<div class="appointment-card__spec-item">' + escHtml(appt.itemSummary || 'No item summary') + '</div>';
  }

  function parseLocalDate(value) {
    if (!value) return null;
    var date = new Date(String(value).replace(/-/g, '/') + 'T00:00:00');
    return isNaN(date.getTime()) ? null : date;
  }

  function sameLocalDate(value, compareDate) {
    var date = parseLocalDate(value);
    if (!date || !compareDate) return false;
    return date.getFullYear() === compareDate.getFullYear() && date.getMonth() === compareDate.getMonth() && date.getDate() === compareDate.getDate();
  }

  // Return ISO-like YYYY-MM-DD using zero-padded month/day for reliable comparisons.
  function formatDate(value) {
    var date = parseLocalDate(value);
    if (!date) return '';
    var y = date.getFullYear();
    var m = String(date.getMonth() + 1).padStart(2, '0');
    var d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function formatDisplayDate(value) {
    var date = parseLocalDate(value);
    return date ? date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '-';
  }

  function formatTimeDisplay(timeStr) {
    var value = String(timeStr || '').trim();
    if (!value) return '-';
    return value.replace(/12:00\s*AM/gi, '11:59 PM');
  }

  function parseClockTime(value) {
    var input = String(value || '').trim();
    if (!input) return null;

    var hhmm = input.match(/^(\d{1,2}):(\d{2})$/);
    if (hhmm) {
      var hours24 = Number(hhmm[1]);
      var minutes24 = Number(hhmm[2]);
      if (isNaN(hours24) || isNaN(minutes24)) return null;
      // Cap at 11:59 PM (1439 minutes) to avoid date-rollover bugs
      var totalMinutes = hours24 * 60 + minutes24;
      return { minutes: Math.min(totalMinutes, 1439) };
    }

    var ampm = input.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
    if (ampm) {
      var hours12 = Number(ampm[1]);
      var minutes12 = Number(ampm[2]);
      var meridiem = String(ampm[3]).toLowerCase();
      if (isNaN(hours12) || isNaN(minutes12)) return null;
      var normalizedHours = hours12 % 12;
      if (meridiem === 'pm') normalizedHours += 12;
      var totalMinutes = normalizedHours * 60 + minutes12;
      // Treat 12:00 AM as 11:59 PM of the same day to prevent date-rollover bugs
      if (normalizedHours === 0 && minutes12 === 0) {
        return { minutes: 1439 }; // 11:59 PM = 1439 minutes
      }
      // Cap at 11:59 PM (1439 minutes)
      return { minutes: Math.min(totalMinutes, 1439) };
    }

    return null;
  }

  function getStartTime(timeRange) {
    var value = String(timeRange || '').trim();
    if (!value) return Number.POSITIVE_INFINITY;
    var startPart = value.split(/\s*-\s*/)[0] || value;
    var parsed = parseClockTime(startPart);
    if (!parsed) return Number.POSITIVE_INFINITY;
    return parsed.minutes / 60;
  }

  function getSortValue(dateStr, timeStr) {
    // Combine date and time into a single sortable Unix timestamp value
    var dateStr_safe = String(dateStr || '').trim();
    var timeStr_safe = String(timeStr || '').trim();
    
    // Parse date (YYYY-MM-DD format)
    var dateNum = 0;
    var dateParts = dateStr_safe.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateParts) {
      var year = Number(dateParts[1]);
      var month = Number(dateParts[2]);
      var day = Number(dateParts[3]);
      // Create a sortable date value: year*10000 + month*100 + day
      dateNum = (year * 10000) + (month * 100) + day;
    }
    
    // Parse time (start time in minutes)
    var timeNum = getStartTime(timeStr_safe);
    if (timeNum === Number.POSITIVE_INFINITY) timeNum = 1440; // 24:00 for missing times
    
    // Combine: use date as primary sort key (higher precision)
    // Result: dateNum * 1000 + timeNum ensures date takes precedence
    return dateNum * 1000 + timeNum;
  }

  function compareAppointments(a, b) {
    var aDate = String(a && a.date || '');
    var aTime = String(a && a.timeRange || '');
    var bDate = String(b && b.date || '');
    var bTime = String(b && b.timeRange || '');
    
    var aSortValue = getSortValue(aDate, aTime);
    var bSortValue = getSortValue(bDate, bTime);
    
    var sortDelta = aSortValue - bSortValue;
    console.log('[Sort] (' + aDate + ' ' + aTime + ') vs (' + bDate + ' ' + bTime + ') => ' + sortDelta);
    
    if (sortDelta) return sortDelta;
    
    // Tie-breaker 1: Order ID
    var orderDelta = String(a && (a.orderId || a._id || '')).localeCompare(String(b && (b.orderId || b._id || '')));
    if (orderDelta) return orderDelta;
    
    // Tie-breaker 2: Student name
    return String(a && a.studentName || '').localeCompare(String(b && b.studentName || ''));
  }

  function formatSingleTime(value) {
    var parsed = parseClockTime(value);
    if (!parsed) return String(value || '-').trim() || '-';

    var minutes = parsed.minutes % (24 * 60);
    var hours = Math.floor(minutes / 60);
    var mins = minutes % 60;
    var meridiem = hours >= 12 ? 'PM' : 'AM';
    var displayHours = hours === 0 ? 12 : (hours > 12 ? hours - 12 : hours);
    return displayHours + ':' + String(mins).padStart(2, '0') + ' ' + meridiem;
  }

  function formatTime(value) {
    var input = String(value || '').trim();
    if (!input) return '-';
    var parts = input.split(/\s*-\s*/);
    if (parts.length === 2) {
      var start = formatSingleTime(parts[0]);
      var endParsed = parseClockTime(parts[1]);
      var end = formatSingleTime(parts[1]);

      if (endParsed && /\b12:00\s*pm\b/i.test(parts[1]) && /\bpm\b/i.test(parts[0])) {
        end = '12:00 AM';
      }

      return start + ' - ' + end;
    }

    return formatSingleTime(input);
  }

  function renderStatusMenu(appt) {
    var currentStatus = normalizeStatus(appt.status);
    var nextStatus = currentStatus === 'Complete' ? 'Pending' : 'Complete';
    var nextClass = nextStatus === 'Complete' ? 'btn-complete' : 'btn-pending';
    var toggleLabel = nextStatus === 'Complete' ? 'Complete' : 'Set Pending';
    var message = nextStatus === 'Complete' ? 'Mark this appointment as Complete?' : 'Mark this appointment as Pending?';
    return '<div class="appt-card-actions" style="display: flex !important; gap: 10px; width: 100%;">' +
      '<button type="button" class="admin-action-btn appt-status-toggle ' + nextClass + '" style="flex: 1;" data-action="status" data-admin-status-action data-id="' + escHtml(appt._id) + '" data-status="' + nextStatus + '" data-message="' + escHtml(message) + '">' +
        escHtml(toggleLabel) +
      '</button>' +
      '<button type="button" class="admin-action-btn btn-cancel" style="flex: 1;" data-action="delete" data-admin-delete-action data-id="' + escHtml(appt._id) + '" data-message="Are you sure? This will delete the appointment and return the ordered items to stock.">Cancel Order</button>' +
    '</div>';
  }

  // Render appointment cards for today's appointments.
  function renderScheduleCards(rows) {
    var container = document.getElementById('today-appointments-container');
    if (!container) return;
    container.setAttribute('style', 'display: block !important; opacity: 1 !important; visibility: visible !important;');

    rows = Array.isArray(rows) ? rows.slice().sort(compareAppointments) : [];

    if (!rows.length) {
      container.innerHTML = '<article class="appointment-card"><div class="schedule-empty-message">No orders for today.</div></article>';
      return;
    }

    container.innerHTML = rows.map(function (appt) {
      var status = displayStatus(appt.status);
      var timeRange = formatTimeDisplay(formatTime(appt.timeRange));
      return '<article class="appointment-card" data-id="' + escHtml(appt._id) + '" style="display:flex !important; opacity:1 !important; visibility:visible !important;">' +
        '<header class="appointment-card__header">' +
          '<div>' +
            '<h3 class="appointment-card__title">' + escHtml(appt.studentName || 'Appointment') + '</h3>' +
            '<p class="appointment-card__subline">Order ID: ' + escHtml(appt.orderId || appt._id || '-') + '</p>' +
          '</div>' +
          '<span class="appointment-card__status ' + statusToneClass(appt.status) + '">' + escHtml(status) + '</span>' +
        '</header>' +
        '<div class="appointment-card__body">' +
          '<div class="appointment-card__field"><span class="appointment-card__label">Date</span><span class="appointment-card__value">' + escHtml(formatDisplayDate(appt.date)) + '</span></div>' +
          '<div class="appointment-card__field"><span class="appointment-card__label">Time Slot</span><span class="appointment-card__value">' + escHtml(timeRange) + '</span></div>' +
          '<div class="appointment-card__field"><span class="appointment-card__label">Items</span><div class="appointment-card__value appointment-card__specs">' + renderItems(appt) + '</div></div>' +
        '</div>' +
        '<div class="admin-controls">' + renderStatusMenu(appt) + '</div>' +
      '</article>';
    }).join('');
  }

  function renderNotifications(rows) {
    if (!notifList) return;

    var visibleRows = Array.isArray(rows) ? rows.filter(function (row) {
      return row && !row.isRead && !row.deletedAt && !row.deleted;
    }) : [];

    if (!visibleRows.length) {
      showEmptyNotifications();
      return;
    }

    notifList.innerHTML = visibleRows.map(function (n) {
      return '<li>' + escHtml(n.message || '') + '</li>';
    }).join('');
  }

  async function loadNotifications() {
    if (!notifList) return [];

    try {
      var response = await fetch(apiBase + '/notifications?limit=5&unreadOnly=true', {
        method: 'GET',
        headers: getAuthHeaders(),
      });
      var payload = await response.json().catch(function () { return []; });

      if (!response.ok) {
        throw new Error(payload.error || payload.message || 'Failed to load notifications');
      }

      var rows = Array.isArray(payload) ? payload : [];
      renderNotifications(rows);
      return rows;
    } catch (err) {
      console.error('Failed to load notifications:', err);
      notifList.innerHTML = '<li>Unable to load notifications.</li>';
      return [];
    }
  }

  async function clearNotifications() {
    try {
      var response = await fetch(apiBase + '/notifications', {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      var payload = await response.json().catch(function () { return {}; });

      if (!response.ok) {
        return { ok: false, payload: payload };
      }

      showEmptyNotifications();
      if (window.showCustomAlert) {
        window.showCustomAlert('Notifications cleared.', { title: 'Success', confirmText: 'OK', tone: 'success' });
      }
      return { ok: true, payload: payload };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  if (dateLabel) {
    dateLabel.textContent = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      if (window.showModal) {
        window.showModal({
          title: 'Clear Notifications?',
          confirmText: 'Clear',
          cancelText: 'Cancel',
          tone: 'danger',
          onConfirm: async function () {
            var result = await clearNotifications();
            if (!result || !result.ok) {
              var msg = (result && result.payload && (result.payload.error || result.payload.message)) || (result && result.error && result.error.message) || 'Failed to clear notifications (server error)';
              alert(msg);
            }
          },
        });
        return;
      }

      (async function () {
        var result = await clearNotifications();
        if (!result || !result.ok) {
          var msg = (result && result.payload && (result.payload.error || result.payload.message)) || (result && result.error && result.error.message) || 'Failed to clear notifications (server error)';
          alert(msg);
        }
      })();
    });
  }

  var allAppointments = [];

  async function autoCancelExpiredAppointments(appointments) {
    // Identify expired appointments: Pending status, date strictly before today, and not already cancelled
    var expiredAppointments = appointments.filter(function (appt) {
      var apptDateKey = String(appt.date || '').trim();
      var statusValue = normalizeStatus(appt.status);
      var hasStockDeducted = appt.stockDeducted === true;
      var hasItems = Array.isArray(appt.items) && appt.items.length > 0;
      var isExpired = apptDateKey < TODAY_KEY && statusValue === 'Pending' && hasStockDeducted && hasItems && !appt.deleted && !appt.deletedAt;
      
      if (isExpired) {
        console.log('[AutoCancel] Identified expired: ' + appt.studentName + ' (ID: ' + appt._id + '), Date: ' + apptDateKey + ', Status: ' + statusValue + ', StockDeducted: ' + hasStockDeducted);
      }
      return isExpired;
    });

    if (expiredAppointments.length === 0) {
      console.log('[AutoCancel] No expired appointments found.');
      return 0;
    }

    // Auto-cancel each expired appointment
    var cancelledCount = 0;
    var failedCount = 0;
    for (var i = 0; i < expiredAppointments.length; i++) {
      var appt = expiredAppointments[i];
      try {
        // Call DELETE to trigger inventory restoration on backend
        console.log('[AutoCancel] Deleting appointment ' + appt._id + ' for ' + appt.studentName + '...');
        var deleteResponse = await window.GCECCApi.request('/appointments/' + appt._id, { method: 'DELETE' });
        console.log('[AutoCancel] Successfully deleted ' + appt._id + '. Response:', deleteResponse);
        cancelledCount++;
      } catch (err) {
        failedCount++;
        console.error('[AutoCancel] Failed to auto-cancel appointment ' + appt._id + ':', err);
        console.error('[AutoCancel] Error details:', {
          message: err.message,
          status: err.status,
          response: err.response,
        });
      }
    }

    if (cancelledCount > 0) {
      console.log('[System] Auto-cancelled ' + cancelledCount + ' past-due orders and restored stock.');
    }
    if (failedCount > 0) {
      console.warn('[AutoCancel] Failed to cancel ' + failedCount + ' appointments. Check console logs above.');
    }

    return cancelledCount;
  }

  async function loadTodayAppointments() {
    try {
      var results = await Promise.all([
        window.GCECCApi.request('/appointments'),
        loadNotifications(),
      ]);

      allAppointments = Array.isArray(results[0]) ? results[0] : [];

      // Auto-cancel any expired (past-due) orders
      var expiredCount = await autoCancelExpiredAppointments(allAppointments);
      if (expiredCount > 0) {
        // After auto-cancellation, sync inventory to ensure stock is properly recalculated
        console.log('[System] Syncing inventory after auto-cancellation...');
        try {
          await window.GCECCApi.request('/appointments/sync-inventory', { method: 'POST' });
          console.log('[System] Inventory sync completed.');
        } catch (syncErr) {
          // Frontend Error Catching: Alert admin if sync returns an error
          console.error('[System] Inventory sync failed:', syncErr);
          var syncErrorMsg = '[ADMIN ALERT] Inventory sync failed after cancelling ' + expiredCount + ' order(s). Stock may not be correctly restored. Error: ' + (syncErr.message || 'Unknown error');
          console.error(syncErrorMsg);
          if (window.showCustomAlert) {
            window.showCustomAlert(syncErrorMsg, 'error');
          } else {
            alert(syncErrorMsg);
          }
        }
        
        // Re-fetch appointments after auto-cancellation to ensure UI is in sync
        allAppointments = await window.GCECCApi.request('/appointments');
      }

      // Filter appointments strictly for today's ISO date and allowed statuses
      var todayRows = allAppointments.filter(function (appt) {
        var apptDateKey = String(appt.date || '').trim();
        var statusValue = String(appt.status || '').trim();
        var isVisibleStatus = statusValue === 'Pending' || statusValue === 'Complete';
        var notDeleted = !appt.deleted && !appt.deletedAt;
        var matches = apptDateKey === TODAY_KEY && isVisibleStatus && notDeleted;
        console.log('Comparing: [' + apptDateKey + '] with [' + TODAY_KEY + '] => ' + (matches ? 'MATCH!' : 'NO MATCH'));
        return matches;
      }).sort(compareAppointments);

      renderScheduleCards(todayRows);
      renderNotifications(results[1]);
    } catch (err) {
      var container = document.getElementById('today-appointments-container');
      if (container) {
        container.innerHTML = '<article class="appointment-card"><div class="schedule-empty-message">' + escHtml(err.message || 'Failed to load dashboard') + '</div></article>';
      }
      if (notifList) {
        notifList.innerHTML = '<li>Unable to load notifications.</li>';
      }
    }
  }

  async function updateStatus(apptId, status, cardEl) {
    try {
      var updated = await window.GCECCApi.request('/appointments/' + apptId + '/status', {
        method: 'PATCH',
        body: JSON.stringify({ status: status })
      });

      // Update in-memory list
      for (var i = 0; i < allAppointments.length; i++) {
        if (String(allAppointments[i]._id) === String(apptId)) {
          allAppointments[i] = updated;
          break;
        }
      }

      // Update DOM card immediately
      var card = cardEl || document.querySelector('.appointment-card[data-id="' + apptId + '"]');
      if (card) {
        // Update status badge
        var statusSpan = card.querySelector('.appointment-card__status');
        if (statusSpan) {
          statusSpan.textContent = displayStatus(updated.status);
          statusSpan.className = 'appointment-card__status ' + statusToneClass(updated.status);
        }

        // Update action buttons with new toggle state
        var actionsDiv = card.querySelector('.appt-card-actions');
        if (actionsDiv) {
          var newCurrentStatus = normalizeStatus(updated.status);
          var newNextStatus = newCurrentStatus === 'Complete' ? 'Pending' : 'Complete';
          var newToggleLabel = newNextStatus === 'Complete' ? 'Complete' : 'Set Pending';
          var newNextClass = newNextStatus === 'Complete' ? 'btn-complete' : 'btn-pending';
          var newMessage = newNextStatus === 'Complete' ? 'Mark this appointment as Complete?' : 'Mark this appointment as Pending?';
          
          var toggleBtn = actionsDiv.querySelector('[data-admin-status-action]');
          if (toggleBtn) {
            toggleBtn.textContent = newToggleLabel;
            toggleBtn.className = 'admin-action-btn appt-status-toggle ' + newNextClass;
            toggleBtn.setAttribute('data-status', newNextStatus);
            toggleBtn.setAttribute('data-message', newMessage);
            toggleBtn.setAttribute('title', newToggleLabel);
          }
        }
      }

      // Refresh dashboard after status update to keep in sync
      try { loadTodayAppointments(); } catch (e) { setTimeout(loadTodayAppointments, 500); }
    } catch (err) {
      if (window.showCustomAlert) {
        window.showCustomAlert(err.message || 'Failed to update appointment status', { title: 'Appointment Update', confirmText: 'OK', tone: 'danger' });
      }
    }
  }

  async function deleteAppointment(apptId, cardEl) {
    try {
      await window.GCECCApi.request('/appointments/' + apptId, { method: 'DELETE' });
      allAppointments = allAppointments.filter(function (appt) { return String(appt._id) !== String(apptId); });

      // Immediately remove the card from DOM
      if (cardEl) {
        cardEl.remove();
      } else {
        var card = document.querySelector('.appointment-card[data-id="' + apptId + '"]');
        if (card) card.remove();
      }

      // Refresh dashboard after deletion to keep in sync
      try { loadTodayAppointments(); } catch (e) { setTimeout(loadTodayAppointments, 500); }
    } catch (err) {
      if (window.showCustomAlert) {
        window.showCustomAlert(err.message || 'Failed to delete appointment', { title: 'Appointment Update', confirmText: 'OK', tone: 'danger' });
      }
    }
  }

  function setButtonProcessing(btn, isProcessing, label) {
    if (!btn) return;
    if (isProcessing) {
      if (!btn.getAttribute('data-original-text')) {
        btn.setAttribute('data-original-text', btn.textContent || '');
      }
      btn.textContent = label || 'Processing...';
      btn.disabled = true;
      btn.style.opacity = '0.7';
      btn.style.pointerEvents = 'none';
      return;
    }
    var original = btn.getAttribute('data-original-text');
    if (original != null) btn.textContent = original;
    btn.disabled = false;
    btn.style.opacity = '';
    btn.style.pointerEvents = '';
    btn.removeAttribute('data-original-text');
  }

  async function handleAdminActions(e) {
    var btn = e.target.closest('[data-action], [data-admin-status-action], [data-admin-delete-action]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    var apptId = btn.getAttribute('data-id');
    var card = btn.closest('.appointment-card');
    var action = btn.getAttribute('data-action');
    var isStatus = action === 'status' || btn.hasAttribute('data-admin-status-action');
    var isDelete = action === 'delete' || btn.hasAttribute('data-admin-delete-action');

    if (isStatus) {
      var targetStatus = btn.getAttribute('data-status') || 'Complete';
      var message = btn.getAttribute('data-message') || 'Are you sure?';
      var runStatus = function () {
        setButtonProcessing(btn, true, 'Processing...');
        updateStatus(apptId, targetStatus, card).finally(function () {
          setButtonProcessing(btn, false);
        });
      };
      if (window.showModal) {
        window.showModal({
          title: targetStatus === 'Complete' ? 'Mark as Complete' : 'Mark as Pending',
          message: message,
          confirmText: 'Confirm',
          cancelText: 'Cancel',
          tone: 'info',
          onConfirm: runStatus,
        });
      } else if (confirm(message)) {
        runStatus();
      }
      return;
    }

    if (isDelete) {
      var deleteMessage = btn.getAttribute('data-message') || 'Are you sure? This will delete the appointment and return the ordered items to stock.';
      var runDelete = function () {
        setButtonProcessing(btn, true, 'Processing...');
        deleteAppointment(apptId, card).finally(function () {
          setButtonProcessing(btn, false);
        });
      };
      if (window.showModal) {
        window.showModal({
          title: 'Delete Appointment',
          message: deleteMessage,
          confirmText: 'Delete',
          cancelText: 'Cancel',
          tone: 'danger',
          onConfirm: runDelete,
        });
      } else if (confirm(deleteMessage)) {
        runDelete();
      }
    }
  }

  // Event delegation for appointment card actions
  var container = document.getElementById('today-appointments-container');
  if (container) {
    container.addEventListener('click', handleAdminActions);
  }

  window.updateStatus = function (id, status, cardEl) {
    return updateStatus(id, status, cardEl);
  };
  window.deleteAppointment = function (id, cardEl) {
    return deleteAppointment(id, cardEl);
  };
  window.handleAdminActions = handleAdminActions;

  try {
    loadDashboardStats();
    loadTodayAppointments();
  } catch (err) {
    console.error('Failed to initialize dashboard:', err);
  }
})();
