(async function () {
  'use strict';

  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var state = {
    allItems: [],
    appointments: [],
    timeSlots: [],
    capacity: {},
    timeConfig: null,
    cart: [],
    currentItemId: null,
    currentItemData: null,
    currentSpecs: {},
    currentStep: 1,
    selectedDate: null,
    selectedTime: null,
    calendarMonth: new Date(),
    user: window.GCECCApi.getUser()
  };

  var itemCardsGrid = document.getElementById('itemCardsGrid');
  var cartItemCount = document.getElementById('cartItemCount');
  var cartItemsContainer = document.getElementById('cartItemsContainer');
  var cartTotalLines = document.getElementById('cartTotalLines');
  var cartTotalQty = document.getElementById('cartTotalQty');
  var dateInput = document.getElementById('dateInput');
  var timeRangeSelect = document.getElementById('timeRangeSelect');
  var orderForm = document.getElementById('orderForm');
  var calendarContainer = document.getElementById('calendarContainer');
  var nextToStep2Btn = document.getElementById('nextToStep2');
  var backToStep1Btn = document.getElementById('backToStep1');
  var nextToStep3Btn = document.getElementById('nextToStep3');
  var backToStep2Btn = document.getElementById('backToStep2');
  var placeOrderBtn = document.getElementById('placeOrderBtn');
  var step1Msg = document.getElementById('step1Msg');
  var step2Msg = document.getElementById('step2Msg');
  var step3Msg = document.getElementById('step3Msg');
  var addToCartMsg = document.getElementById('addToCartMsg');

  var modal = document.getElementById('itemSelectionModal');
  var modalItemName = document.getElementById('modalItemName');
  var modalItemCategory = document.getElementById('modalItemCategory');
  var modalSpecsContainer = document.getElementById('modalSpecsContainer');
  var modalQtyInput = document.getElementById('modalQtyInput');
  var modalStockDisplay = document.getElementById('modalStockDisplay');
  var modalAddToCartBtn = document.getElementById('modalAddToCartBtn');
  var modalMsg = document.getElementById('modalMsg');

  var successModal = document.getElementById('orderSuccessModal');
  var successDate = document.getElementById('orderSuccessDate');
  var successTime = document.getElementById('orderSuccessTime');
  var successItems = document.getElementById('orderSuccessItems');
  var viewDashboardBtn = document.getElementById('viewDashboardBtn');
  var closeSuccessModalBtn = document.getElementById('closeSuccessModalBtn');

  // ===== INVENTORY LOADING =====

  async function loadInventory() {
    try {
      state.allItems = await window.GCECCApi.request('/inventory?t=' + Date.now());
      console.log('[loadInventory] fetched stocks:', (Array.isArray(state.allItems) ? state.allItems.map(function(i){ return { id: i._id, currentStock: i.currentStock }; }) : state.allItems));
      if (window.GCECCStore) {
        var storeState = window.GCECCStore.load();
        storeState.inventory = Array.isArray(state.allItems) ? state.allItems.slice() : [];
        storeState.initialized = true;
        window.GCECCStore.save(storeState);
      }
      renderItemCards();
      return state.allItems;
    } catch (err) {
      addToCartMsg.textContent = 'Failed to load items: ' + (err.message || 'Unknown error');
      return [];
    }
  }

  async function fetchInventory() {
    return loadInventory();
  }

  async function loadAppointmentsAndTimeSlots() {
    try {
      var appts = await window.GCECCApi.request('/appointments');
      state.appointments = Array.isArray(appts) ? appts : [];
      if (state.currentItemData) {
        updateModalStockDisplay();
      }
      
      var config = await window.GCECCApi.request('/time-config');
      if (config) {
        state.timeConfig = config;
        state.capacity = config.capacity || {};
        // Generate initial time slots
        generateTimeSlots();
        // Re-render calendar so slots appear once admin settings arrive
        renderCalendar();
      }
    } catch (err) {
      console.warn('Failed to load appointments/time slots:', err);
    }
  }

  // ===== TIME SLOT GENERATION =====
  // Expected timeConfig format from /time-config endpoint:
  // {
  //   workStart: "08:00",        // Start of business hours
  //   workEnd: "17:00",          // End of business hours
  //   breakStart: "11:00",       // Break start time (optional)
  //   breakEnd: "13:00",         // Break end time (optional)
  //   slotMinutes: 30,            // Slot interval in minutes
  //   maxCapacity: 1,             // Optional fallback capacity per slot
  //   capacity: {...}             // Optional slot capacity map: {slotLabel: maxCount}
  // }

  function timeStringToMinutes(timeStr) {
    if (!timeStr) {
      console.log('[timeStringToMinutes] Empty timeStr, returning 0');
      return 0;
    }
    var trimmed = String(timeStr).trim();
    console.log('[timeStringToMinutes] Parsing: "' + trimmed + '"');
    
    // First try 24-hour format HH:MM
    var match24 = trimmed.match(/^(\d{1,2}):(\d{2})$/);
    if (match24) {
      var h = parseInt(match24[1], 10);
      var m = parseInt(match24[2], 10);
      var result = h * 60 + m;
      console.log('[timeStringToMinutes] Matched 24-hour format: ' + h + ':' + (m < 10 ? '0' : '') + m + ' => ' + result + ' minutes');
      return result;
    }
    
    // Try 12-hour format with am/pm
    var match12 = trimmed.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
    if (match12) {
      var hours = parseInt(match12[1], 10);
      var mins = parseInt(match12[2], 10);
      var meridiem = String(match12[3]).toLowerCase();
      
      if (meridiem === 'pm' && hours !== 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
      
      var totalMin = hours * 60 + mins;
      console.log('[timeStringToMinutes] Matched 12-hour format: ' + match12[0] + ' => ' + totalMin + ' minutes');
      return totalMin;
    }
    
    console.log('[timeStringToMinutes] No format matched for: "' + trimmed + '", returning 0');
    return 0;
  }

  function minutesToTimeString(minutes) {
    var hours = Math.floor(minutes / 60);
    var mins = minutes % 60;
    
    // Normalize hours to 0-23 range (handles midnight wrapping for end-of-day slots)
    // If hours >= 24, it represents next day; wrap it for display purposes
    hours = hours % 24;
    
    // Determine AM/PM based on 24-hour format
    var meridiem = hours >= 12 ? 'pm' : 'am';
    
    // Convert to 12-hour format
    // 0 hours = 12 AM, 1-11 = 1-11 AM, 12 hours = 12 PM, 13-23 = 1-11 PM
    var displayHours = hours === 0 ? 12 : (hours > 12 ? hours - 12 : hours);
    
    var timeStr = displayHours + ':' + (mins < 10 ? '0' + mins : mins) + ' ' + meridiem;
    console.log('[minutesToTimeString] minutes=' + minutes + ' => hours=' + Math.floor(minutes / 60) + ' => normalized=' + hours + ' => ' + timeStr);
    return timeStr;
  }

  function formatTimeDisplay(timeStr) {
    return String(timeStr || '').trim().replace(/12:00\s*AM/gi, '11:59 PM');
  }

  function generateTimeSlots(dateStr) {
    // Wait for admin settings; do not use hardcoded defaults
    console.log('[generateTimeSlots] Called with dateStr="' + dateStr + '", state.timeConfig=', state.timeConfig);
    if (!state.timeConfig) {
      console.log('[generateTimeSlots] ERROR: state.timeConfig is null/undefined, returning []');
      return [];
    }

    var days = ['sundayEnabled', 'mondayEnabled', 'tuesdayEnabled', 'wednesdayEnabled', 'thursdayEnabled', 'fridayEnabled', 'saturdayEnabled'];

    // Check weekday if dateStr provided
    if (dateStr) {
      // Use slashes to prevent UTC shift
      var localDate = new Date(String(dateStr).replace(/-/g, '/'));
      if (isNaN(localDate.getTime())) {
        console.log('[generateTimeSlots] ERROR: Invalid date "' + dateStr + '", returning []');
        state.timeSlots = [];
        return [];
      }

      var dayIndex = localDate.getDay();
      var dayName = days[dayIndex];
      var dayEnabledValue = state.timeConfig[dayName];
      console.log('[generateTimeSlots] Date: ' + dateStr + ', dayIndex=' + dayIndex + ', dayName="' + dayName + '", configValue=' + dayEnabledValue + ' (type=' + typeof dayEnabledValue + ')');

      // Strict check: if explicitly false (boolean or string 'false'), reject
      var isDayDisabled = (dayEnabledValue === false) || (String(dayEnabledValue).toLowerCase() === 'false');
      if (isDayDisabled) {
        console.log('[generateTimeSlots] Day "' + dayName + '" is DISABLED');
        state.timeSlots = [];
        return [];
      }
      console.log('[generateTimeSlots] Day "' + dayName + '" is ENABLED or not configured (allowed)');
    }

    var config = state.timeConfig;
    console.log('[generateTimeSlots] Config fields - workStart="' + config.workStart + '", workEnd="' + config.workEnd + '", breakStart="' + config.breakStart + '", breakEnd="' + config.breakEnd + '", slotMinutes=' + config.slotMinutes);
    
    // Parse working hours
    var startMin = timeStringToMinutes(config.workStart);
    var endMin = timeStringToMinutes(config.workEnd);
    console.log('[generateTimeSlots] Parsed times: startMin=' + startMin + ', endMin=' + endMin);
    
    // If no valid hours found, return empty slots
    if (startMin === 0 && config.workStart !== '00:00' && !config.workStart) {
      console.log('[generateTimeSlots] ERROR: No workStart configured');
      state.timeSlots = [];
      return [];
    }
    if (endMin === 0 && config.workEnd !== '00:00' && !config.workEnd) {
      console.log('[generateTimeSlots] ERROR: No workEnd configured');
      state.timeSlots = [];
      return [];
    }
    if (startMin >= endMin) {
      console.log('[generateTimeSlots] ERROR: startMin (' + startMin + ') >= endMin (' + endMin + '), invalid time range');
      state.timeSlots = [];
      return [];
    }
    
    var interval = Number(config.slotMinutes || 30);
    if (!Number.isFinite(interval) || interval <= 0) {
      console.log('[generateTimeSlots] ERROR: Invalid slotMinutes=' + config.slotMinutes + ', using default 30');
      interval = 30;
    }
    console.log('[generateTimeSlots] Slot interval: ' + interval + ' minutes');
    
    var breakStart = config.breakStart ? timeStringToMinutes(config.breakStart) : null;
    var breakEnd = config.breakEnd ? timeStringToMinutes(config.breakEnd) : null;
    console.log('[generateTimeSlots] Break time: breakStart=' + breakStart + ', breakEnd=' + breakEnd);

    var slots = [];
    var slotCount = 0;
    var breakSkipCount = 0;

    for (var current = startMin; current < endMin; current += interval) {
      var nextTime = current + interval;
      slotCount++;

      // Skip if slot falls within break time
      if (breakStart !== null && breakEnd !== null) {
        // Check if slot overlaps with break: skip if NOT (nextTime <= breakStart OR current >= breakEnd)
        if (!(nextTime <= breakStart || current >= breakEnd)) {
          console.log('[generateTimeSlots] Slot ' + slotCount + ': ' + current + '-' + nextTime + ' overlaps break [' + breakStart + '-' + breakEnd + '], skipping');
          breakSkipCount++;
          continue;
        }
      }

      var startStr = minutesToTimeString(current);
      var endStr = nextTime >= 24 * 60 ? '11:59 PM' : minutesToTimeString(nextTime);
      var slotLabel = formatTimeDisplay(startStr + ' - ' + endStr);
      if (/12:00\s*AM/i.test(slotLabel)) {
        console.log('[generateTimeSlots] Skipping invalid 12:00 AM slot: ' + slotLabel);
        continue;
      }
      slots.push(slotLabel);
      console.log('[generateTimeSlots] Slot ' + slotCount + ' added: ' + slotLabel);
    }

    if (slots.length === 0) {
      console.log('[generateTimeSlots] WARNING: No slots generated. slotCount=' + slotCount + ', breakSkipCount=' + breakSkipCount + ', reason=' + (slotCount === 0 ? 'Loop never executed (endMin too close to startMin)' : 'All slots skipped by break time'));
    }
    console.log('[generateTimeSlots] Generated ' + slots.length + ' total slots');
    
    state.timeSlots = slots;
    return slots;
  }

  // Check whether bookings are enabled for the given date (Date or ISO string)
  function isDayEnabled(date) {
    if (!state.timeConfig) return true;
    try {
      var dateObj = date instanceof Date ? date : new Date(String(date) + 'T00:00:00');
      if (isNaN(dateObj.getTime())) return true;
      var names = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
      var prop = names[dateObj.getDay()] + 'Enabled';
      if (Object.prototype.hasOwnProperty.call(state.timeConfig, prop)) {
        return state.timeConfig[prop] !== false;
      }
    } catch (e) {
      return true;
    }
    return true;
  }

  function getSlotCapacity(slotLabel) {
    var config = state.timeConfig || {};
    var capacityMap = config.capacity && typeof config.capacity === 'object' ? config.capacity : null;
    var defaultCapacity = Number(config.maxCapacity || 1);
    if (!defaultCapacity || defaultCapacity < 1) defaultCapacity = 1;
    if (capacityMap && Number(capacityMap[slotLabel]) > 0) {
      return Number(capacityMap[slotLabel]);
    }
    return defaultCapacity;
  }

  function isCountableAppointment(appt) {
    return !!appt && String(appt.status || '').trim() !== 'Not Complete';
  }

  // ===== ITEM CARD RENDERING =====

  function renderItemCards() {
    console.log('[renderItemCards] rendering item stocks:', state.allItems.map(function(i){ return { id: i._id, currentStock: i.currentStock }; }));
    if (!state.allItems || !state.allItems.length) {
      itemCardsGrid.innerHTML = '<p style="grid-column: 1 / -1; text-align: center; color: #6a7a6b;">No items available.</p>';
      bindItemCardActions();
      return;
    }

    itemCardsGrid.innerHTML = state.allItems.map(function (item) {
      var currentStockValue = Number(item.currentStock);
      var isAvailable = Number.isFinite(currentStockValue) && currentStockValue > 0;
      var currentStock = Number.isFinite(currentStockValue) ? Math.max(0, currentStockValue) : 0;
      var isSoldOut = !isAvailable;
      var cardClass = 'item-card' + (isSoldOut ? ' sold-out' : '');
      var statusBadge = isSoldOut ? '<span class="item-card__status-badge" style="background-color: #999; color: #fff;">Sold Out</span>' : '<span class="item-card__status-badge" style="background-color: #4CAF50; color: #fff;">In Stock</span>';
      var buttonAttrs = isAvailable ? '' : 'disabled aria-disabled="true"';

      return '<article class="' + cardClass + '" data-item-id="' + escapeHtml(String(item._id)) + '">'
        + '<div class="item-card__header">'
        + '<h3 class="item-card__name">' + escapeHtml(item.name || '-') + '</h3>'
        + '<p class="item-card__category">' + escapeHtml(item.category || '-') + '</p>'
        + '</div>'
        + '<div class="item-card__mid">'
        + statusBadge
        + '</div>'
        + '<div class="item-card__footer">'
        + '<button type="button" class="item-card__view-btn" data-item-id="' + escapeHtml(String(item._id)) + '" onclick="showOptionsModal(\'' + escapeHtml(String(item._id)) + '\')" ' + buttonAttrs + '>View Options</button>'
        + '</div>'
        + '</article>';
    }).join('');

    bindItemCardActions();
  }

  function showOptionsModal(itemId) {
    try {
      console.log('[Debug] Modal triggered for ID:', itemId);

      // Prefer a dedicated options modal element if present, fall back to itemSelectionModal
      var optionsModal = document.getElementById('optionsModal') || document.getElementById('itemSelectionModal');
      if (optionsModal) {
        // Make visible in multiple ways to be robust across templates
        optionsModal.style.display = 'flex';
        optionsModal.classList.add('is-active');
        optionsModal.classList.add('active');
        optionsModal.removeAttribute('hidden');
        optionsModal.setAttribute('aria-hidden', 'false');
      }

      // Open modal content (loads fresh inventory and renders specs)
      return openItemModal(itemId);
    } catch (err) {
      console.error('[Debug] showOptionsModal error for ID:', itemId, err);
    }
  }

  function bindItemCardActions() {
    if (!itemCardsGrid) return;

    if (itemCardsGrid._viewOptionsHandler) {
      itemCardsGrid.removeEventListener('click', itemCardsGrid._viewOptionsHandler);
    }
    // We now bind directly via onclick on the button HTML; leave cleanup only
    if (itemCardsGrid._viewOptionsHandler) {
      try { itemCardsGrid.removeEventListener('click', itemCardsGrid._viewOptionsHandler); } catch (e) {}
      itemCardsGrid._viewOptionsHandler = null;
    }
  }

  // ===== TOTAL STOCK CALCULATION =====

  function calculateItemTotalStock(item) {
    return Math.max(0, Number(item && item.currentStock || 0));
  }

  function getItemSpecTree(item) {
    if (!item || typeof item !== 'object') return [];
    if (Array.isArray(item.specifications) && item.specifications.length) {
      return item.specifications;
    }
    if (Array.isArray(item.choices) && item.choices.length) {
      return item.choices;
    }
    return [];
  }

  // ===== MODAL MANAGEMENT =====

  async function openItemModal(itemId) {
    var freshItems = await loadInventory();
    // Try the exact _id match first, then fall back to string comparison as a safety net.
    var item = state.allItems.find(function (x) { return x._id === itemId; })
      || freshItems.find(function (x) { return x._id === itemId; })
      || state.allItems.find(function (x) { return String(x._id) === String(itemId); })
      || freshItems.find(function (x) { return String(x._id) === String(itemId); });
    if (!item) return;

    var totalStock = Number(item.currentStock);
    if (!Number.isFinite(totalStock) || totalStock < 0) totalStock = 0;

    state.currentItemId = itemId;
    state.currentItemData = item;
    state.currentSpecs = {};

    modalItemName.textContent = item.name || '-';
    modalItemCategory.textContent = item.category || '-';
    modalQtyInput.value = '1';
    modalQtyInput.max = String(Math.max(1, totalStock));
    modalMsg.textContent = '';

    renderModalSpecs();
    updateModalStockDisplay();

    modal.removeAttribute('hidden');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeItemModal() {
    modal.setAttribute('hidden', '');
    modal.setAttribute('aria-hidden', 'true');
    modalMsg.textContent = '';
    state.currentItemId = null;
    state.currentItemData = null;
    state.currentSpecs = {};
  }

  // ===== MODAL SPEC RENDERING (UPDATED FOR ADMIN HIERARCHY) =====

  // Build a flat list of spec labels in hierarchy order
  function buildSpecHierarchy(specs) {
    var hierarchy = [];
    var seen = {};
    
    function traverse(specArray, depth) {
      if (!Array.isArray(specArray)) return;
      specArray.forEach(function (spec) {
        var label = String(spec.label || '').trim();
        if (label && !seen[label]) {
          seen[label] = true;
          hierarchy.push({ label: label, depth: depth });
          if (Array.isArray(spec.options)) {
            spec.options.forEach(function (opt) {
              if (Array.isArray(opt.specifications)) {
                traverse(opt.specifications, depth + 1);
              }
            });
          }
        }
      });
    }
    
    traverse(specs, 0);
    return hierarchy;
  }

  function getLowStockThreshold(item) {
    var threshold = Number(item && item.lowStockThreshold);
    return Number.isFinite(threshold) && threshold >= 0 ? threshold : 10;
  }

  function getOptionStock(option) {
    if (!option || typeof option !== 'object') return 0;

    var direct = Number(option.currentStock);
    if (Number.isFinite(direct)) return Math.max(0, direct);

    var qty = Number(option.quantity);
    if (Number.isFinite(qty)) return Math.max(0, qty);

    var legacy = Number(option.stock);
    if (Number.isFinite(legacy)) return Math.max(0, legacy);

    return 0;
  }

  function getOptionAvailabilityStock(option) {
    // For UI display, prefer the direct option stock only.
    // Traversing nested specifications for a "best" value can produce
    // misleading phantom numbers if tree structure is missing or malformed.
    return getOptionStock(option);
  }

  function getActiveSpecTree() {
    return getItemSpecTree(state.currentItemData);
  }

  // Get all options for a specific spec label at a given selection state
  function getOptionsForLabel(specs, label, selectedPath) {
    var options = [];
    
    function traverse(specArray) {
      if (!Array.isArray(specArray)) return;
      specArray.forEach(function (spec) {
        if (String(spec.label || '').trim() === label) {
          // Found the matching spec label
          if (Array.isArray(spec.options)) {
                spec.options.forEach(function (opt) {
                  var value = String(opt.value || '').trim();
                  if (value && options.every(function (entry) { return entry.value !== value; })) {
                    options.push({
                      value: value,
                      stock: getOptionStock(opt)
                    });
                  }
                });
              }
        } else if (Array.isArray(spec.options)) {
          // Check if we need to traverse deeper based on selected path
          spec.options.forEach(function (opt) {
            var specLabel = String(spec.label || '').trim();
            if (selectedPath[specLabel] === String(opt.value || '').trim()) {
              if (Array.isArray(opt.specifications)) {
                traverse(opt.specifications);
              }
            }
          });
        }
      });
    }
    
    traverse(specs);
    return options;
  }

  // Navigate through the hierarchy to find the leaf node's quantity
  function findLeafQuantity(specs, selections) {
    var nodes = Array.isArray(specs) ? specs : [];
    
    // Helper that returns the raw numeric stock value from an option
    function _leafRawStockFromOption(opt) {
      if (!opt || typeof opt !== 'object') return 0;
      // Prefer currentStock, then legacy quantity, then legacy stock
      if (opt.currentStock !== undefined && opt.currentStock !== null) return Number(opt.currentStock || 0);
      if (opt.quantity !== undefined && opt.quantity !== null) return Number(opt.quantity || 0);
      if (opt.stock !== undefined && opt.stock !== null) return Number(opt.stock || 0);
      return 0;
    }

    function traverse(currentSpecs, depth) {
      if (!Array.isArray(currentSpecs)) return null;

      for (var i = 0; i < currentSpecs.length; i++) {
        var spec = currentSpecs[i];
        var specLabel = String(spec.label || '').trim();
        var selectedValue = selections[specLabel];

        if (!selectedValue) continue;

        if (Array.isArray(spec.options)) {
          for (var j = 0; j < spec.options.length; j++) {
            var opt = spec.options[j];
            if (String(opt.value || '').trim() === selectedValue) {
              // Check if this option has nested specs
              if (Array.isArray(opt.specifications) && opt.specifications.length > 0) {
                // Continue traversing
                var result = traverse(opt.specifications, depth + 1);
                if (result !== null) return result;
              } else {
                // This is a leaf node; return raw stock value
                return _leafRawStockFromOption(opt);
              }
            }
          }
        }
      }
      return null;
    }

    var result = traverse(nodes, 0);
    // Normalize to non-negative integer for public use
    return result !== null ? Math.max(0, Number(result || 0)) : 0;
  }

  // Return the raw (non-clamped) stock number from the selected leaf option
  function findLeafRawStock(specs, selections) {
    var nodes = Array.isArray(specs) ? specs : [];

    function _rawFromOption(opt) {
      if (!opt || typeof opt !== 'object') return 0;
      if (opt.currentStock !== undefined && opt.currentStock !== null) return Number(opt.currentStock || 0);
      if (opt.quantity !== undefined && opt.quantity !== null) return Number(opt.quantity || 0);
      if (opt.stock !== undefined && opt.stock !== null) return Number(opt.stock || 0);
      return 0;
    }

    function traverse(currentSpecs) {
      if (!Array.isArray(currentSpecs)) return null;
      for (var i = 0; i < currentSpecs.length; i++) {
        var spec = currentSpecs[i];
        var specLabel = String(spec.label || '').trim();
        var selectedValue = selections[specLabel];
        if (!selectedValue) continue;
        if (Array.isArray(spec.options)) {
          for (var j = 0; j < spec.options.length; j++) {
            var opt = spec.options[j];
            if (String(opt.value || '').trim() === selectedValue) {
              if (Array.isArray(opt.specifications) && opt.specifications.length > 0) {
                var r = traverse(opt.specifications);
                if (r !== null) return r;
              } else {
                return _rawFromOption(opt);
              }
            }
          }
        }
      }
      return null;
    }

    var res = traverse(nodes);
    return res !== null ? Number(res || 0) : 0;
  }

  function renderModalSpecs() {
    modalSpecsContainer.innerHTML = '';
    var modalSpecsBreadcrumb = document.getElementById('modalSpecsBreadcrumb');
    if (modalSpecsBreadcrumb) {
      modalSpecsBreadcrumb.innerHTML = '';
      
      // Populate breadcrumb with current selections
      Object.keys(state.currentSpecs).forEach(function (label) {
        var value = state.currentSpecs[label];
        if (value) {
          var span = document.createElement('span');
          span.textContent = label + ': ' + value;
          modalSpecsBreadcrumb.appendChild(span);
        }
      });
    }

    var specTree = getActiveSpecTree();
    if (!state.currentItemData || !specTree.length) {
      modalSpecsContainer.innerHTML = '<p class="detail-note">No custom options are available for this item. Use the Quantity field below to continue.</p>';
      return;
    }

    var hierarchy = buildSpecHierarchy(specTree);
    if (!hierarchy.length) {
      modalSpecsContainer.innerHTML = '<p class="detail-note">No sub-options were found for this item. Use the Quantity field below to continue.</p>';
      return;
    }

    // Render each level as a dependent dropdown
    for (var levelIdx = 0; levelIdx < hierarchy.length; levelIdx++) {
      var currentLevel = hierarchy[levelIdx];
      var label = currentLevel.label;
      
      // Check if all previous levels are selected
      var allPreviousSelected = true;
      for (var prevIdx = 0; prevIdx < levelIdx; prevIdx++) {
        if (!state.currentSpecs[hierarchy[prevIdx].label]) {
          allPreviousSelected = false;
          break;
        }
      }

      // Get available options for this level
      var options = allPreviousSelected ? getOptionsForLabel(specTree, label, state.currentSpecs) : [];

      // Create label and select
      var wrap = document.createElement('label');
      wrap.className = 'gccas-label';
      wrap.classList.add('modal-spec-field');
      wrap.setAttribute('data-spec-level', String(levelIdx));
      if (!allPreviousSelected) {
        wrap.style.opacity = '0.5';
        wrap.title = 'Select ' + (hierarchy[levelIdx - 1] ? hierarchy[levelIdx - 1].label : 'an option') + ' first';
      }

      var titleRow = document.createElement('div');
      titleRow.className = 'modal-spec-field__head';

      var title = document.createElement('span');
      title.textContent = label;
      title.className = 'modal-spec-field__label';

      titleRow.appendChild(title);

      var sel = document.createElement('select');
      sel.className = 'gccas-select';
      sel.setAttribute('data-spec-label', label);
      sel.setAttribute('data-spec-level', String(levelIdx));
      sel.disabled = !allPreviousSelected;

      var empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '- Select ' + label + ' -';
      sel.appendChild(empty);

      // Determine virtual stock from the item (backend provides virtual-aware currentStock)
      var virtualStock = Number(state.currentItemData && state.currentItemData.currentStock || 0);
      var levelIsFinal = levelIdx === (hierarchy.length - 1);
      var levelThreshold = getLowStockThreshold(state.currentItemData);

      function stockStatusLabel(stock, threshold) {
        var s = Math.max(0, Number(stock || 0));
        if (s <= 0) return 'Sold Out';
        if (s <= threshold || s <= 2) return 'Low Stock';
        return 'In Stock';
      }

      options.forEach(function (entry) {
        var opt = document.createElement('option');
        opt.value = entry.value;
        // Show clean option text without status suffixes
        opt.textContent = entry.value;
        // Disable option if out of stock on final level
        if (levelIsFinal && virtualStock <= 0) {
          opt.disabled = true;
          opt.className = 'is-out-of-stock';
        }
        sel.appendChild(opt);
      });

      if (!options.length && allPreviousSelected) {
        var emptyChoice = document.createElement('option');
        emptyChoice.value = '';
        emptyChoice.textContent = '- No options available -';
        sel.appendChild(emptyChoice);
      }

      if (state.currentSpecs[label]) {
        sel.value = state.currentSpecs[label];
      }

      function getSelectedOptionForLabel(targetLabel) {
        var selectedValue = state.currentSpecs[targetLabel];
        if (!selectedValue) return null;

        function traverse(specArray) {
          if (!Array.isArray(specArray)) return null;

          for (var i = 0; i < specArray.length; i++) {
            var spec = specArray[i];
            var specLabel = String(spec.label || '').trim();

            if (specLabel === targetLabel && Array.isArray(spec.options)) {
              for (var j = 0; j < spec.options.length; j++) {
                var opt = spec.options[j];
                if (String(opt.value || '').trim() === selectedValue) {
                  return opt;
                }
              }
            }

            if (Array.isArray(spec.options)) {
              for (var k = 0; k < spec.options.length; k++) {
                var nestedOpt = spec.options[k];
                if (Array.isArray(nestedOpt.specifications)) {
                  var nestedResult = traverse(nestedOpt.specifications);
                  if (nestedResult) return nestedResult;
                }
              }
            }
          }

          return null;
        }

        return traverse(specTree);
      }

      // Stock hint display is now repositioned next to Quantity label

      sel.addEventListener('change', function (e) {
        var changedLabel = e.target.getAttribute('data-spec-label');
        var changedLevel = parseInt(e.target.getAttribute('data-spec-level'), 10);
        state.currentSpecs[changedLabel] = e.target.value;

        // Clear all deeper levels
        for (var x = changedLevel + 1; x < hierarchy.length; x++) {
          delete state.currentSpecs[hierarchy[x].label];
        }

        renderModalSpecs();
        updateModalStockDisplay();
      });

      wrap.appendChild(titleRow);
      wrap.appendChild(sel);
      modalSpecsContainer.appendChild(wrap);
    }

    if (!modalSpecsContainer.children.length) {
      modalSpecsContainer.innerHTML = '<p class="detail-note">Use the Quantity field below to continue.</p>';
    }
  }

  // ===== QUANTITY STATUS LABEL =====

  function getOrCreateQuantityStatusLabel() {
    var qtyLabel = modalQtyInput.closest('.gccas-label');
    if (!qtyLabel) return null;

    var statusBadge = qtyLabel.querySelector('.qty-status-indicator');
    if (!statusBadge) {
      statusBadge = document.createElement('span');
      statusBadge.className = 'qty-status-indicator';
      statusBadge.style.cssText = 'margin-left: 0.5rem; font-size: 0.9rem; font-weight: 500;';
      // Insert before the input
      qtyLabel.insertBefore(statusBadge, modalQtyInput);
    }
    return statusBadge;
  }

  // ===== MODAL STOCK DISPLAY (UPDATED FOR LEAF-LEVEL VALIDATION) =====

  function calculateAvailableStock() {
    if (!state.currentItemData) return 0;

    // Check if all specifications are selected
    var isComplete = typeof isAllSpecsSelected === 'function' ? isAllSpecsSelected() : true;
    var dbStock = 0;

    if (isComplete && state.currentItemData.attributes && state.currentItemData.attributes.tree) {
      // Get the specific stock for the chosen path
      var specTree = typeof getActiveSpecTree === 'function' ? getActiveSpecTree() : state.currentItemData.attributes.tree;
      dbStock = Number(findLeafQuantity(specTree, state.currentSpecs) || 0);

    } else {
      dbStock = Number(state.currentItemData.currentStock || 0);
    }

    // Subtract items already in the local cart to prevent "ghost" stock
    function matchesSelection(cartSpecs, currentSpecs) {
      var currentKeys = Object.keys(currentSpecs || {}).filter(function (key) {
        return String(currentSpecs[key] || '').trim();
      });

      if (!currentKeys.length) {
        return true;
      }

      return currentKeys.every(function (key) {
        return String(cartSpecs && cartSpecs[key] || '').trim() === String(currentSpecs[key] || '').trim();
      });
    }

    var inCart = state.cart.filter(function (item) {
      return String(item.itemId || item.id || '') === String(state.currentItemId || '')
        && matchesSelection(item.selectedSpecs || item.specs || {}, state.currentSpecs || {});
    }).reduce(function (sum, item) {
      return sum + Number(item.quantity || 0);
    }, 0);

    var available = dbStock - inCart;

    // Deduct globally reserved quantities from existing appointments for the same item/spec selection.
    var reservedInAppointments = 0;
    if (Array.isArray(state.appointments)) {
      state.appointments.forEach(function (appt) {
        var status = String(appt.status || '').trim().toLowerCase();
        if (status !== 'pending' && status !== 'confirmed') {
          return;
        }

        if (!Array.isArray(appt.items)) {
          return;
        }

        appt.items.forEach(function (itemEntry) {
          var targetId = itemEntry && itemEntry.inventoryItemId && itemEntry.inventoryItemId.$oid
            ? itemEntry.inventoryItemId.$oid
            : (itemEntry ? itemEntry.inventoryItemId : null);

          if (String(targetId || '') !== String(state.currentItemId || '')) {
            return;
          }

          var specsMatch = true;
          var currentKeys = Object.keys(state.currentSpecs || {});
          for (var k = 0; k < currentKeys.length; k++) {
            var key = currentKeys[k];
            if (String((itemEntry.selectedSpecs || {})[key]) !== String((state.currentSpecs || {})[key])) {
              specsMatch = false;
              break;
            }
          }

          if (specsMatch) {
            reservedInAppointments += Number(itemEntry.quantity || 0);
          }
        });
      });
    }

    available = available - reservedInAppointments;
    return Math.max(0, available);
  }

  function isAllSpecsSelected() {
    if (!state.currentItemData) return false;
    
    var hierarchy = buildSpecHierarchy(getActiveSpecTree());
    if (!hierarchy.length) return true;
    
    return hierarchy.every(function (level) {
      return !!state.currentSpecs[level.label];
    });
  }

  function updateModalStockDisplay() {
    console.log(state.currentItemData);
    var available = calculateAvailableStock();
    var isComplete = isAllSpecsSelected();
    var threshold = getLowStockThreshold(state.currentItemData);
    var nextClassName = 'modal-stock-display';
    // Use virtual stock (provided via state.currentItemData.currentStock) for status display
    var virtualStock = Number(state.currentItemData && state.currentItemData.currentStock || 0);
    var statusLabel = 'In Stock';

    if (!isComplete) {
      statusLabel = 'Complete selection to view stock';
      nextClassName += ' modal-stock-display--pending';
    } else {
      if (virtualStock <= 0) {
        statusLabel = 'Sold Out';
        nextClassName += ' modal-stock-display--out';
      } else if (virtualStock <= threshold || virtualStock <= 2) {
        statusLabel = 'Low Stock';
        nextClassName += ' modal-stock-display--low';
      } else {
        statusLabel = 'In Stock';
        nextClassName += ' modal-stock-display--in';
      }
    }
    
    // Update status next to Quantity label with numeric count
    var qtyStatusBadge = getOrCreateQuantityStatusLabel();
    if (qtyStatusBadge && isComplete) {
      qtyStatusBadge.textContent = '— ' + available + ' available';
      qtyStatusBadge.style.color = '#666';
    } else if (qtyStatusBadge) {
      qtyStatusBadge.textContent = '';
    }
    
    // Keep the main display for debugging/reference but it's now secondary
    modalStockDisplay.textContent = statusLabel;
    modalStockDisplay.className = nextClassName;
    modalStockDisplay.classList.remove('is-visible');
    window.requestAnimationFrame(function () {
      modalStockDisplay.classList.add('is-visible');
    });
    
    // Update note visibility
    var noteEl = document.getElementById('modalStockNote');
    if (noteEl) {
      if (isComplete && available === 0) {
        try {
          var rawStock = findLeafRawStock(getActiveSpecTree(), state.currentSpecs);
          noteEl.textContent = rawStock > 0 ? 'Out of stock for this selection (DB shows ' + rawStock + ')' : 'Out of stock for this selection';
        } catch (e) {
          noteEl.textContent = 'Out of stock for this selection';
        }
        noteEl.style.display = 'block';
      } else {
        noteEl.style.display = 'none';
      }
    }
    
    // Disable Add to Cart button if out of stock
    if (modalAddToCartBtn) {
      modalAddToCartBtn.disabled = available <= 0;
      modalAddToCartBtn.style.opacity = available <= 0 ? '0.5' : '1';
      modalAddToCartBtn.style.pointerEvents = available <= 0 ? 'none' : 'auto';
      modalAddToCartBtn.textContent = available <= 0 ? 'Sold Out / In Cart' : 'Add to cart';
      modalAddToCartBtn.title = available <= 0 ? 'This selection is out of stock or already fully reserved in your cart' : 'Add to cart';
    }
    
    // Set max quantity
    modalQtyInput.max = String(Math.max(0, available));
    if (parseInt(modalQtyInput.value, 10) > available) {
      modalQtyInput.value = available > 0 ? '1' : '0';
    }
  }

  function clampModalQuantityToAvailableStock(available) {
    var qty = Math.max(1, parseInt(modalQtyInput.value, 10) || 1);
    var maxQty = Math.max(1, Number(available || 0));
    if (qty > maxQty) {
      modalQtyInput.value = String(maxQty);
      modalMsg.textContent = 'Quantity adjusted to match available stock.';
      return maxQty;
    }
    return qty;
  }

  // ===== MODAL ADD TO CART =====

  function addToCartFromModal() {
    if (!state.currentItemData) {
      modalMsg.textContent = 'Please select an item.';
      return;
    }

    if (!isAllSpecsSelected()) {
      modalMsg.textContent = 'Please complete all specification selections.';
      return;
    }

    var available = calculateAvailableStock();
    var qty = clampModalQuantityToAvailableStock(available);

    if (available <= 0) {
      modalMsg.textContent = 'Selected specification is out of stock.';
      return;
    }

    state.cart.push({
      itemId: state.currentItemId,
      itemName: state.currentItemData.name,
      selectedSpecs: Object.assign({}, state.currentSpecs),
      quantity: qty
    });

    addToCartMsg.textContent = 'Added to cart.';
    setTimeout(function () { addToCartMsg.textContent = ''; }, 1200);

    renderCart();
    closeItemModal();
  }

  // ===== CART MANAGEMENT =====

  function removeFromCart(index) {
    state.cart.splice(index, 1);
    renderCart();
  }

  function specsToText(specs) {
    var keys = Object.keys(specs || {});
    if (!keys.length) return 'No specifications';
    return keys.map(function (k) { return k + ': ' + specs[k]; }).join(', ');
  }

  function collectSpecLevels(specs, selections) {
    var hierarchy = buildSpecHierarchy(specs);
    var parts = [];

    hierarchy.forEach(function (entry) {
      var label = entry.label;
      var value = selections && selections[label];
      if (value) {
        parts.push(label + ': ' + value);
      }
    });

    if (!parts.length) {
      return specsToText(selections);
    }

    return parts.join(', ');
  }

  function formatDisplayDate(dateValue) {
    if (!dateValue) return '-';
    var dateObj = new Date(dateValue + 'T00:00:00');
    if (isNaN(dateObj.getTime())) return String(dateValue);
    return dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  function isSelectedTimeSlotValid() {
    if (!state.selectedTime) return false;
    if (!Array.isArray(state.timeSlots) || !state.timeSlots.length) {
      generateTimeSlots();
    }
    return state.timeSlots.indexOf(state.selectedTime) !== -1;
  }

  function closeSuccessModal() {
    if (!successModal) return;
    successModal.setAttribute('hidden', '');
    successModal.setAttribute('aria-hidden', 'true');
  }

  function showSuccessModal(payload) {
    if (!successModal) return;

    successDate.textContent = formatDisplayDate(payload.date);
    successTime.textContent = payload.timeRange || '-';
    successItems.innerHTML = payload.items.map(function (item) {
      return '<div class="order-success-modal__item">'
        + '<p class="order-success-modal__item-name">' + escapeHtml(item.itemName) + '</p>'
        + '<p class="order-success-modal__item-specs">' + escapeHtml(collectSpecLevels(item.specificationTree || [], item.selectedSpecs || {})) + '</p>'
        + '<p class="order-success-modal__item-specs">Qty: ' + Number(item.quantity || 0) + '</p>'
        + '</div>';
    }).join('');

    successModal.removeAttribute('hidden');
    successModal.setAttribute('aria-hidden', 'false');
  }

  function renderCart() {
    cartItemCount.textContent = String(state.cart.length);
    cartTotalLines.textContent = String(state.cart.length);

    var totalQty = state.cart.reduce(function (sum, row) {
      return sum + Number(row.quantity || 0);
    }, 0);
    cartTotalQty.textContent = String(totalQty);

    if (!state.cart.length) {
      cartItemsContainer.innerHTML = '<p class="cart-empty-state">No items added yet.</p>';
      return;
    }

    cartItemsContainer.innerHTML = state.cart.map(function (row, idx) {
      return '<div class="cart-item">'
        + '<p class="cart-item-name">' + escapeHtml(row.itemName) + '</p>'
        + '<p class="cart-item-specs">' + escapeHtml(specsToText(row.selectedSpecs)) + '</p>'
        + '<p class="cart-item-qty">Qty: ' + Number(row.quantity || 0) + '</p>'
        + '<button type="button" class="cart-item-remove" data-remove-index="' + idx + '">x</button>'
        + '</div>';
    }).join('');
  }

  if (modalQtyInput) {
    modalQtyInput.addEventListener('input', function () {
      if (!state.currentItemData) return;
      clampModalQuantityToAvailableStock(calculateAvailableStock());
    });
  }

  function escapeHtml(text) {
    return String(text || '').replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[m];
    });
  }

  // ===== CALENDAR FUNCTIONS =====

  function getDaysInMonth(date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  }

  function getFirstDayOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1).getDay();
  }

  function renderCalendar() {
    var month = state.calendarMonth;
    var monthLabel = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    var firstDay = getFirstDayOfMonth(month);
    var daysInMonth = getDaysInMonth(month);
    var daysInPrevMonth = getDaysInMonth(new Date(month.getFullYear(), month.getMonth() - 1));

    var html = '<div class="calendar-header">'
      + '<span class="calendar-month-label">' + monthLabel + '</span>'
      + '<div class="calendar-nav">'
      + '<button type="button" id="calendarPrev" aria-label="Previous month">‹</button>'
      + '<button type="button" id="calendarNext" aria-label="Next month">›</button>'
      + '</div>'
      + '</div>'
      + '<div class="calendar-grid">';

    var dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    dayLabels.forEach(function (day) {
      html += '<div class="calendar-day-header">' + day + '</div>';
    });

    for (var i = firstDay - 1; i >= 0; i--) {
      var day = daysInPrevMonth - i;
      html += '<div class="calendar-day inactive">' + day + '</div>';
    }

    var today = new Date();
    today.setHours(0, 0, 0, 0);

    // Count appointments per date for capacity checking
    var apptCountByDate = {};
    state.appointments.forEach(function (appt) {
      if (appt.date && isCountableAppointment(appt)) {
        apptCountByDate[appt.date] = (apptCountByDate[appt.date] || 0) + 1;
      }
    });

    // Calculate total capacity across all slots
    var totalCapacity = 0;
    Object.keys(state.capacity).forEach(function (slot) {
      totalCapacity += (state.capacity[slot] || 10);
    });

    for (var d = 1; d <= daysInMonth; d++) {
      var dateObj = new Date(month.getFullYear(), month.getMonth(), d);
      dateObj.setHours(0, 0, 0, 0);
      var y = dateObj.getFullYear();
      var m = String(dateObj.getMonth() + 1).padStart(2, '0');
      var d = String(dateObj.getDate()).padStart(2, '0');
      var dateStr = y + '-' + m + '-' + d;
      var isSelected = state.selectedDate === dateStr;
      var isPast = dateObj < today;
      var isDayAllowed = isDayEnabled(dateObj);

      // Check if date is fully booked
      var apptCount = apptCountByDate[dateStr] || 0;
      var isFullyBooked = totalCapacity > 0 && apptCount >= totalCapacity;
      
      var cls = 'calendar-day';
      if (isSelected) cls += ' selected';
      if (isPast || !isDayAllowed) cls += ' is-disabled';
      if (isFullyBooked) cls += ' fully-booked';
      
      var disabledAttr = (isPast || isFullyBooked || !isDayAllowed) ? ' disabled' : '';
      var title = isFullyBooked ? 'Fully Booked' : (!isDayAllowed ? 'Bookings are disabled on this day' : '');

      html += '<button type="button" class="' + cls + '" data-date="' + dateStr + '" ' + disabledAttr + ' title="' + title + '">' + d + (isFullyBooked ? '*' : '') + '</button>';
    }

    for (var j = 1; j <= (42 - firstDay - daysInMonth); j++) {
      html += '<div class="calendar-day inactive">' + j + '</div>';
    }

    html += '</div>';
    calendarContainer.innerHTML = html;

    document.getElementById('calendarPrev').addEventListener('click', function () {
      state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() - 1);
      renderCalendar();
    });

    document.getElementById('calendarNext').addEventListener('click', function () {
      state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() + 1);
      renderCalendar();
    });

    var calendarDays = calendarContainer.querySelectorAll('.calendar-day:not(.inactive):not(.is-disabled):not([disabled])');
    calendarDays.forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.selectedDate = btn.getAttribute('data-date');
        dateInput.value = state.selectedDate;
        state.selectedTime = null;
        renderCalendar();
        updateAvailableTimeSlots().catch(function (err) {
          console.error('[placeOrder] Failed to update time slots after calendar click:', err);
        });
      });
    });
  }

  // ===== STEP MANAGEMENT =====

  function updateStepIndicators() {
    var indicators = document.querySelectorAll('.step-indicator');
    indicators.forEach(function (ind) {
      var step = parseInt(ind.getAttribute('data-step'), 10);
      ind.classList.remove('active', 'completed');
      if (step < state.currentStep) {
        ind.classList.add('completed');
      } else if (step === state.currentStep) {
        ind.classList.add('active');
      }
    });

    var dividers = document.querySelectorAll('.step-divider');
    dividers.forEach(function (div, idx) {
      if (idx + 1 < state.currentStep) {
        div.style.background = '#56b967';
      } else {
        div.style.background = '#e2e8e2';
      }
    });
  }

  function goToStep(stepNum) {
    if (stepNum < 1 || stepNum > 3) return;

    var steps = document.querySelectorAll('.step-container');
    steps.forEach(function (step) {
      var num = parseInt(step.getAttribute('data-step'), 10);
      if (num === stepNum) {
        step.removeAttribute('hidden');
      } else {
        step.setAttribute('hidden', '');
      }
    });

    state.currentStep = stepNum;
    updateStepIndicators();

    if (stepNum === 2) {
      renderStep2Summary();
    } else if (stepNum === 3) {
      renderStep3Review();
    }
  }

  function renderStep2Summary() {
    var selectedDate = new Date(state.selectedDate + 'T00:00:00');
    var dateObj = selectedDate;
    var displayDate = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    document.getElementById('step2DateSummary').textContent = displayDate;
    updateAvailableTimeSlots();
  }

  async function updateAvailableTimeSlots() {
    if (!state.selectedDate || !timeRangeSelect) return;

    await loadAppointmentsAndTimeSlots();

    // Get today's date in YYYY-MM-DD format for comparison
    var today = new Date();
    var todayStr = today.getFullYear() + '-' + 
                   String(today.getMonth() + 1).padStart(2, '0') + '-' + 
                   String(today.getDate()).padStart(2, '0');
    
    var isToday = state.selectedDate === todayStr;
    var currentTimeInMinutes = isToday ? (today.getHours() * 60 + today.getMinutes()) : 0;

    // Count appointments for each time slot on the selected date
    var apptCountBySlot = {};
    state.appointments.forEach(function (appt) {
      if (appt.date === state.selectedDate && appt.timeRange && isCountableAppointment(appt)) {
        apptCountBySlot[appt.timeRange] = (apptCountBySlot[appt.timeRange] || 0) + 1;
      }
    });

    // Regenerate dropdown options based on generated slots
    // Ensure slots are generated for the selected date and respect weekday toggles
    generateTimeSlots(state.selectedDate);
    console.log('[placeOrder] Updating time slots for date:', state.selectedDate);
    if (!state.timeSlots || state.timeSlots.length === 0) {
      console.warn('[placeOrder] No time slots available for date:', state.selectedDate);
      timeRangeSelect.innerHTML = '<option value="">No time slots available</option>';
      return;
    }
    
    timeRangeSelect.innerHTML = '<option value="">Select a time slot...</option>';
    
    state.timeSlots.forEach(function (slotLabel) {
      var opt = document.createElement('option');
      opt.value = slotLabel;
      
      // Extract start time from slot label (e.g., "7:30 am" from "7:30 am - 8:00 am")
      var slotStartTime = slotLabel.split(' - ')[0];
      var slotStartMinutes = timeStringToMinutes(slotStartTime);
      
      // Check if this slot has passed (only for today)
      var isPastSlot = isToday && slotStartMinutes <= currentTimeInMinutes;
      
      var count = apptCountBySlot[slotLabel] || 0;
      var capacity = getSlotCapacity(slotLabel);
      var isFull = count >= capacity;
      
      // Build display text with status indicators
      var statusText = slotLabel;
      if (isFull) statusText += ' (Full)';
      if (isPastSlot) statusText += ' (Passed)';
      
      opt.textContent = statusText;
      opt.disabled = isFull || isPastSlot;
      
      timeRangeSelect.appendChild(opt);
    });

    var enabledSlots = Array.from(timeRangeSelect.querySelectorAll('option:not(:disabled)')).filter(function(o) { return o.value; });
    console.log('[placeOrder] Generated ' + (state.timeSlots.length) + ' total slots, ' + enabledSlots.length + ' available for date:', state.selectedDate);
  }

  function renderStep3Review() {
    var step3CartReview = document.getElementById('step3CartReview');
    step3CartReview.innerHTML = state.cart.map(function (row) {
      return '<div class="step-review-item">'
        + '<div class="step-review-item-name">' + escapeHtml(row.itemName) + '</div>'
        + '<div class="step-review-item-specs">' + escapeHtml(specsToText(row.selectedSpecs)) + '</div>'
        + '<div class="step-review-item-qty">Qty: ' + Number(row.quantity || 0) + '</div>'
        + '</div>';
    }).join('');

    var fullName = state.user.fullName || (state.user.lastName ? state.user.lastName + ', ' + (state.user.firstName || '') : state.user.firstName || 'Student').trim();
    var studentId = state.user.studentNumber || state.user.studentId || '-';

    document.getElementById('step3StudentName').textContent = fullName;
    document.getElementById('step3StudentId').textContent = studentId;

    var dateObj = new Date(state.selectedDate + 'T00:00:00');
    var displayDate = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    document.getElementById('step3Date').textContent = displayDate;
    document.getElementById('step3Time').textContent = state.selectedTime || '-';
  }

  // ===== STEP NAVIGATION =====

  function canProceedToStep2() {
    if (!state.selectedDate) {
      step1Msg.textContent = 'Please select a date.';
      return false;
    }
    if (!state.cart.length) {
      step1Msg.textContent = 'Please add at least one item to your cart.';
      return false;
    }
    step1Msg.textContent = '';
    return true;
  }

  function canProceedToStep3() {
    if (!state.selectedTime) {
      step2Msg.textContent = 'Please select a time slot.';
      return false;
    }
    step2Msg.textContent = '';
    return true;
  }

  nextToStep2Btn.addEventListener('click', function () {
    if (canProceedToStep2()) {
      goToStep(2);
    }
  });

  backToStep1Btn.addEventListener('click', function () {
    goToStep(1);
  });

  nextToStep3Btn.addEventListener('click', function () {
    if (canProceedToStep3()) {
      goToStep(3);
    }
  });

  backToStep2Btn.addEventListener('click', function () {
    goToStep(2);
  });

  timeRangeSelect.addEventListener('change', function () {
    state.selectedTime = timeRangeSelect.value;
  });

  dateInput.addEventListener('change', function () {
    state.selectedDate = dateInput.value;
    if (!state.selectedDate) {
      console.log('[placeOrder] Date input cleared');
      timeRangeSelect.innerHTML = '<option value="">Select a date first</option>';
      state.selectedTime = null;
      return;
    }
    console.log('[placeOrder] Date selected:', state.selectedDate);
    updateAvailableTimeSlots().catch(function(err) {
      console.error('[placeOrder] Failed to update time slots:', err);
      timeRangeSelect.innerHTML = '<option value="">Error loading time slots</option>';
    });
    renderCalendar();
  });

  // ===== MODAL EVENT LISTENERS =====

  modalAddToCartBtn.addEventListener('click', function () {
    addToCartFromModal();
  });

  var closeModalBtns = modal.querySelectorAll('[data-close-modal]');
  closeModalBtns.forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      if (e.target === btn) {
        closeItemModal();
      }
    });
  });

  if (successModal) {
    successModal.addEventListener('click', function (e) {
      if (e.target === successModal || e.target.hasAttribute('data-close-success-modal')) {
        closeSuccessModal();
      }
    });
  }

  if (closeSuccessModalBtn) {
    closeSuccessModalBtn.addEventListener('click', function () {
      closeSuccessModal();
    });
  }

  if (viewDashboardBtn) {
    viewDashboardBtn.addEventListener('click', function () {
      window.location.replace('../dashboardPage/dashboardPage.html');
    });
  }

  // ===== FORM SUBMISSION =====

  async function submitOrder(e) {
    e.preventDefault();
    step3Msg.textContent = '';

    if (!state.cart.length) {
      step3Msg.textContent = 'Cart is empty.';
      return;
    }

    if (!state.selectedDate || !state.selectedTime) {
      step3Msg.textContent = 'Please complete all steps.';
      return;
    }

    if (!isSelectedTimeSlotValid()) {
      step3Msg.textContent = 'The selected time slot is no longer available.';
      return;
    }

    try {
      // TASK 2: SUB-SPEC VALIDATION - Verify each cart item with fresh server data
      for (var i = 0; i < state.cart.length; i++) {
        var row = state.cart[i];
        var item = state.allItems.find(function (x) { return x._id === row.itemId; });
        if (!item) {
          step3Msg.textContent = 'Item not found: ' + row.itemName;
          return;
        }

        // Check sub-spec level stock (for items with specifications)
        var available = findLeafQuantity(item.specifications || [], row.selectedSpecs || {});
        console.log('[submitOrder] Task 2: Sub-spec validation for ' + row.itemName + ':', {
          selectedSpecs: row.selectedSpecs,
          availableAtLeafLevel: available,
          requestedQuantity: Number(row.quantity || 1)
        });

        // Fallback to top-level quantity if no specifications
        if (available === 0 && !Array.isArray(item.specifications)) {
          available = Math.max(0, Number(item.quantity || 0));
          console.log('[submitOrder] Task 2: Fallback to top-level quantity:', available);
        }

        if (Number(row.quantity || 0) > available) {
          step3Msg.textContent = 'Item is no longer available (requested: ' + Number(row.quantity || 0) + ', available: ' + available + ').';
          console.error('[submitOrder] Task 2: Stock check failed!', { requested: Number(row.quantity || 0), available: available });
          return;
        }
      }

      var fullName = state.user.fullName || (state.user.lastName ? state.user.lastName.toUpperCase() + ', ' + (state.user.firstName || '') : state.user.firstName || state.user.studentNumber).trim();

      var payload = {
        orderId: 'ord-' + Date.now(),
        studentName: fullName,
        date: state.selectedDate,
        timeRange: state.selectedTime,
        bookedOn: new Date().toISOString().slice(0, 10),
        items: state.cart.map(function (row) {
          return {
            inventoryItemId: row.itemId,
            itemName: row.itemName,
            selectedSpecs: row.selectedSpecs,
            quantity: Number(row.quantity || 1)
          };
        }),
        itemSummary: state.cart.map(function (row) {
          return row.itemName + ' (Qty: ' + Number(row.quantity || 0) + ')';
        }).join(', ')
      };

      var successItemsPayload = state.cart.map(function (row) {
        var item = state.allItems.find(function (x) { return x._id === row.itemId; });
        return {
          itemName: row.itemName,
          quantity: Number(row.quantity || 0),
          selectedSpecs: row.selectedSpecs || {},
          specificationTree: item && item.specifications ? item.specifications : []
        };
      });

      // TASK 3: DEBUG THE PAYLOAD - Log exact data being sent to server
      console.log('[submitOrder] Task 3: Submitting order with payload:', {
        orderId: payload.orderId,
        studentName: payload.studentName,
        date: payload.date,
        timeRange: payload.timeRange,
        itemsCount: payload.items.length,
        items: payload.items.map(function(item) {
          return {
            inventoryItemId: item.inventoryItemId,
            itemName: item.itemName,
            selectedSpecs: item.selectedSpecs,
            quantity: item.quantity
          };
        })
      });

      var created = await window.GCECCApi.request('/appointments', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      sessionStorage.setItem('gcecc_last_appt_id', created._id);

      state.cart = [];
      state.selectedDate = null;
      state.selectedTime = null;
      dateInput.value = '';
      timeRangeSelect.value = '';
      renderCart();
      renderCalendar();
      goToStep(1);

      await loadInventory();

      if (state.currentItemId && Array.isArray(state.allItems)) {
        var freshCurrentItem = state.allItems.find(function (x) {
          return String(x._id) === String(state.currentItemId);
        });
        if (freshCurrentItem) {
          state.currentItemData = freshCurrentItem;
          if (modal && !modal.hasAttribute('hidden')) {
            renderModalSpecs();
            updateModalStockDisplay();
          }
        }
      }

      showSuccessModal({
        date: payload.date,
        timeRange: payload.timeRange,
        items: successItemsPayload
      });

      loadAppointmentsAndTimeSlots();
    } catch (err) {
      // TASK 1: REVEAL THE REAL ERROR
      var errorMessage = err.message || 'Failed to place order.';
      
      // Log the full error for debugging
      console.error('[submitOrder] Error caught:', {
        message: err.message,
        statusCode: err.statusCode,
        fullError: err
      });
      
      // Check if this is a 409 error and extract the real reason
      if (err.statusCode === 409 || (err.message && err.message.toLowerCase().includes('selected time slot'))) {
        // Real error from server: "Selected time slot is full", "Item is no longer available", etc.
        errorMessage = err.message;
        console.log('[submitOrder] Task 1: 409 Conflict - Real reason:', errorMessage);
      } else if (err.message && err.message.length > 0) {
        // Any other server error message
        errorMessage = err.message;
        console.log('[submitOrder] Task 1: Server error:', errorMessage);
      }
      
      step3Msg.textContent = errorMessage;
      
      try {
        await fetchInventory();
        if (state.currentItemId && Array.isArray(state.allItems)) {
          var freshItem = state.allItems.find(function (x) { return String(x._id) === String(state.currentItemId); });
          if (freshItem) {
            state.currentItemData = freshItem;
            if (modal && !modal.hasAttribute('hidden')) {
              renderModalSpecs();
              updateModalStockDisplay();
            }
          }
        }
      } catch (_refreshErr) {
        // ignore refresh failure; user will see the error message
      }
      return; // Exit without reload so error message is visible
    }
  }

  // ===== CART EVENT LISTENERS =====

  cartItemsContainer.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-remove-index]');
    if (!btn) return;
    var idx = parseInt(btn.getAttribute('data-remove-index'), 10);
    if (isNaN(idx)) return;
    removeFromCart(idx);
  });

  // ===== FORM SUBMISSION =====

  orderForm.addEventListener('submit', submitOrder);

  // ===== INITIALIZATION =====

  (async function () {
    renderCalendar();
    await loadInventory();
    await loadAppointmentsAndTimeSlots();
    updateStepIndicators();
  })();
  // Expose named function to global scope at the very end so buttons can reliably call it
  try {
    window.showOptionsModal = showOptionsModal;
  } catch (e) {
    // ignore if assignment fails in some edge environment
  }

})();
