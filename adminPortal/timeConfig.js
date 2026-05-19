(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var state = {
    tab: 'default',
    selectedDate: null,
    viewDate: new Date(),
    config: null,
  };

  function q(id) {
    return document.getElementById(id);
  }

  function normalizeTime(value) {
    if (!value) return '';
    if (/^\d{2}:\d{2}$/.test(value)) return value;
    return '';
  }

  function formatDisplayTime(value) {
    var match = String(value || '').match(/^(\d{2}):(\d{2})$/);
    if (!match) return '--';
    var h = Number(match[1]);
    var m = match[2];
    var ap = h < 12 ? 'am' : 'pm';
    var h12 = h % 12 || 12;
    return h12 + ':' + m + ' ' + ap;
  }

  function formatMonth(date) {
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  function dateKey(date) {
    var y = date.getFullYear();
    var m = String(date.getMonth() + 1).padStart(2, '0');
    var d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function isWeekend(date) {
    var day = date.getDay();
    return day === 0 || day === 6;
  }

  function todayStart() {
    var now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function isPastDate(date) {
    return date < todayStart();
  }

  function isSelectableDate(date) {
    return !isWeekend(date) && !isPastDate(date);
  }

  function updateOverrideButtonState() {
    var confirmBtn = q('confirm-override-btn');
    var enabled = !!state.selectedDate && isSelectableDate(state.selectedDate);
    confirmBtn.disabled = !enabled;
  }

  function updateDefaultSummary() {
    q('label-work-hours').textContent = formatDisplayTime(q('cfg-work-start').value) + ' - ' + formatDisplayTime(q('cfg-work-end').value);
    q('label-break-hours').textContent = formatDisplayTime(q('cfg-break-start').value) + ' - ' + formatDisplayTime(q('cfg-break-end').value);
  }

  function showTimeConfigError(message) {
    if (window.showCustomAlert) {
      window.showCustomAlert(message, { title: 'Time Slot Configuration', confirmText: 'OK', tone: 'danger' });
      return;
    }
    window.alert(message);
  }

  function getOverridesObject() {
    var map = (state.config && state.config.dateOverrides) || {};
    if (Array.isArray(map)) return {};
    return map;
  }

  function renderCalendar() {
    var monthLabel = q('calendar-month-label');
    var grid = q('override-calendar');
    var view = state.viewDate;
    var first = new Date(view.getFullYear(), view.getMonth(), 1);
    var startDay = first.getDay();
    var daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    var weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    var overrides = getOverridesObject();
    var selectedKey = state.selectedDate ? dateKey(state.selectedDate) : '';

    monthLabel.textContent = formatMonth(first);
    grid.innerHTML = '';

    weekdayNames.forEach(function (name) {
      var wk = document.createElement('div');
      wk.className = 'time-config-weekday';
      wk.textContent = name;
      grid.appendChild(wk);
    });

    var mondayAlignedStart = (startDay + 6) % 7;
    for (var i = 0; i < mondayAlignedStart; i++) {
      var gap = document.createElement('div');
      gap.className = 'time-config-day is-disabled';
      grid.appendChild(gap);
    }

    for (var d = 1; d <= daysInMonth; d++) {
      var dayDate = new Date(view.getFullYear(), view.getMonth(), d);
      var key = dateKey(dayDate);
      var cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'time-config-day';
      cell.textContent = String(d);
      cell.dataset.date = key;
      if (overrides[key]) cell.classList.add('has-override');
      if (selectedKey === key) cell.classList.add('is-selected');
      if (!isSelectableDate(dayDate)) cell.classList.add('is-disabled');
      grid.appendChild(cell);
    }
  }

  function setTab(tab) {
    state.tab = tab === 'override' ? 'override' : 'default';
    var isDefault = state.tab === 'default';
    q('tab-default').classList.toggle('is-active', isDefault);
    q('tab-override').classList.toggle('is-active', !isDefault);
    q('tab-default').setAttribute('aria-selected', String(isDefault));
    q('tab-override').setAttribute('aria-selected', String(!isDefault));
    q('panel-default').classList.toggle('is-hidden', !isDefault);
    q('panel-override').classList.toggle('is-hidden', isDefault);
  }

  function applySelectedOverride() {
    var label = q('selected-date-label');
    if (!state.selectedDate) {
      label.textContent = 'No date selected.';
      q('ovr-start').value = '';
      q('ovr-end').value = '';
      q('ovr-break-start').value = '';
      q('ovr-break-end').value = '';
      updateOverrideButtonState();
      return;
    }
    if (!isSelectableDate(state.selectedDate)) {
      state.selectedDate = null;
      label.textContent = 'No date selected.';
      q('ovr-start').value = '';
      q('ovr-end').value = '';
      q('ovr-break-start').value = '';
      q('ovr-break-end').value = '';
      updateOverrideButtonState();
      return;
    }
    var key = dateKey(state.selectedDate);
    label.textContent = state.selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    var overrides = getOverridesObject();
    var current = overrides[key] || {};
    q('ovr-start').value = normalizeTime(current.workStart || (state.config && state.config.workStart) || '');
    q('ovr-end').value = normalizeTime(current.workEnd || (state.config && state.config.workEnd) || '');
    q('ovr-break-start').value = normalizeTime(current.breakStart || (state.config && state.config.breakStart) || '');
    q('ovr-break-end').value = normalizeTime(current.breakEnd || (state.config && state.config.breakEnd) || '');
    updateOverrideButtonState();
  }

  async function loadConfig() {
    try {
      state.config = await window.GCECCApi.request('/time-config');
      if (!state.config || typeof state.config !== 'object') state.config = {};
      
      q('cfg-work-start').value = normalizeTime(state.config.workStart || '');
      q('cfg-work-end').value = normalizeTime(state.config.workEnd || '');
      q('cfg-break-start').value = normalizeTime(state.config.breakStart || '');
      q('cfg-break-end').value = normalizeTime(state.config.breakEnd || '');
      q('cfg-slot-minutes').value = state.config.slotMinutes ? String(state.config.slotMinutes) : '';
      
      // Load weekday toggles
      var weekdays = ['mondayEnabled', 'tuesdayEnabled', 'wednesdayEnabled', 'thursdayEnabled', 'fridayEnabled', 'saturdayEnabled', 'sundayEnabled'];
      weekdays.forEach(function (dayName) {
        var toggle = q(dayName);
        if (toggle) {
          toggle.checked = state.config[dayName] !== false;
        }
      });
      
      updateDefaultSummary();
      renderCalendar();
      applySelectedOverride();
    } catch (err) {
      showTimeConfigError(err.message || 'We could not load your schedule right now.');
    }
  }

  async function saveDefault() {
    try {
      // Collect weekday toggle values
      var payload = {
        workStart: q('cfg-work-start').value,
        workEnd: q('cfg-work-end').value,
        breakStart: q('cfg-break-start').value,
        breakEnd: q('cfg-break-end').value,
        slotMinutes: parseInt(q('cfg-slot-minutes').value, 10) || 30,
        isInitialized: true,
      };
      
      var weekdays = ['mondayEnabled', 'tuesdayEnabled', 'wednesdayEnabled', 'thursdayEnabled', 'fridayEnabled', 'saturdayEnabled', 'sundayEnabled'];
      weekdays.forEach(function (dayName) {
        var toggle = q(dayName);
        if (toggle) {
          payload[dayName] = toggle.checked;
        }
      });
      
      state.config = await window.GCECCApi.request('/time-config', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      updateDefaultSummary();
    } catch (err) {
      showTimeConfigError(err.message || 'We could not save your regular hours.');
    }
  }

  function confirmSaveDefault() {
    if (window.showModal) {
      window.showModal({
        title: 'Update Schedule?',
        confirmText: 'Update',
        cancelText: 'Cancel',
        tone: 'success',
        onConfirm: function () {
          saveDefault();
        },
      });
      return;
    }
    saveDefault();
  }

  function confirmSaveOverride() {
    if (window.showModal) {
      window.showModal({
        title: 'Update Schedule?',
        confirmText: 'Update',
        cancelText: 'Cancel',
        tone: 'success',
        onConfirm: function () {
          saveOverride();
        },
      });
      return;
    }
    saveOverride();
  }

  async function saveOverride() {
    if (!state.selectedDate || !isSelectableDate(state.selectedDate)) {
      if (window.showCustomAlert) {
        window.showCustomAlert('Please pick a date first.', { title: 'Time Slot Configuration', confirmText: 'OK', tone: 'danger' });
      }
      return;
    }
    var start = q('ovr-start').value;
    var end = q('ovr-end').value;
    var breakStart = q('ovr-break-start').value;
    var breakEnd = q('ovr-break-end').value;
    if (!start || !end || !breakStart || !breakEnd) {
      if (window.showCustomAlert) {
        window.showCustomAlert('Please choose all start, end, and break times.', { title: 'Time Slot Configuration', confirmText: 'OK', tone: 'danger' });
      }
      return;
    }
    try {
      var overrides = Object.assign({}, getOverridesObject());
      overrides[dateKey(state.selectedDate)] = {
        workStart: start,
        workEnd: end,
        breakStart: breakStart,
        breakEnd: breakEnd,
      };
      state.config = await window.GCECCApi.request('/time-config', {
        method: 'PATCH',
        body: JSON.stringify({ dateOverrides: overrides }),
      });
      renderCalendar();
    } catch (err) {
      showTimeConfigError(err.message || 'We could not save this date schedule.');
    }
  }

  function bindEvents() {
    q('tab-default').addEventListener('click', function () { setTab('default'); });
    q('tab-override').addEventListener('click', function () { setTab('override'); });
    ['cfg-work-start', 'cfg-work-end', 'cfg-break-start', 'cfg-break-end'].forEach(function (id) {
      q(id).addEventListener('change', updateDefaultSummary);
    });
    q('save-default-btn').addEventListener('click', confirmSaveDefault);

    q('month-prev').addEventListener('click', function () {
      state.viewDate = new Date(state.viewDate.getFullYear(), state.viewDate.getMonth() - 1, 1);
      renderCalendar();
    });
    q('month-next').addEventListener('click', function () {
      state.viewDate = new Date(state.viewDate.getFullYear(), state.viewDate.getMonth() + 1, 1);
      renderCalendar();
    });

    q('override-calendar').addEventListener('click', function (e) {
      var btn = e.target.closest('.time-config-day[data-date]');
      if (!btn || btn.classList.contains('is-disabled')) return;
      var parts = btn.dataset.date.split('-');
      state.selectedDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      renderCalendar();
      applySelectedOverride();
    });

    q('confirm-override-btn').addEventListener('click', confirmSaveOverride);

    q('ovr-start').addEventListener('change', updateOverrideButtonState);
    q('ovr-end').addEventListener('change', updateOverrideButtonState);
    q('ovr-break-start').addEventListener('change', updateOverrideButtonState);
    q('ovr-break-end').addEventListener('change', updateOverrideButtonState);
  }

  ['cfg-work-start', 'cfg-work-end', 'cfg-break-start', 'cfg-break-end', 'ovr-start', 'ovr-end', 'ovr-break-start', 'ovr-break-end'].forEach(function(id) {
    var elem = q(id);
    if (elem && elem.type === 'time') {
      elem.addEventListener('change', updateDefaultSummary);
    }
  });
  bindEvents();
  updateOverrideButtonState();
  loadConfig();
})();
