(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var itemId = new URLSearchParams(window.location.search).get('id');
  var form = document.getElementById('manage-item-form');
  var msg = document.getElementById('manage-message');
  var nameInput = document.getElementById('item-spec-name') || document.getElementById('item-name');
  var descInput = document.getElementById('item-spec-description') || document.getElementById('item-description');
  var categorySelect = document.getElementById('item-spec-category') || document.getElementById('item-category');
  var totalStockInput = document.getElementById('item-total-stock');
  var currentStockInput = document.getElementById('current-stock-value');
  var addStockInput = document.getElementById('suggested-add-stock-value');
  var stockMetricsPanel = document.getElementById('stock-metrics-panel');
  var stockMetricsSummary = document.getElementById('stock-metrics-summary');
  var specList = document.getElementById('spec-list');
  var addSpecBtn = document.getElementById('add-spec-row');
  var removeBtn = document.getElementById('remove-item-btn');

  var state = {
    item: null,
    categories: [],
    stockMetrics: null,
    salesMetrics: {
      currentMonthSales: 0,
      lastYearMonthSales: 0,
    },
    variationMetricsByKey: {},
  };

  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function startOfNextMonth(date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 1);
  }

  function startOfSameMonthLastYear(date) {
    return new Date(date.getFullYear() - 1, date.getMonth(), 1);
  }

  function startOfNextSameMonthLastYear(date) {
    return new Date(date.getFullYear() - 1, date.getMonth() + 1, 1);
  }

  function toDateOrNull(value) {
    var next = new Date(value);
    return isNaN(next.getTime()) ? null : next;
  }

  function buildSpecPathKey(path) {
    return (Array.isArray(path) ? path : []).map(function (step) {
      return String(step.label || '').trim().toLowerCase() + '=' + String(step.value || '').trim().toLowerCase();
    }).join('|');
  }

  function selectedSpecsMatchPath(selectedSpecs, path) {
    var selectedPairs = [];
    if (selectedSpecs && typeof selectedSpecs === 'object') {
      Object.keys(selectedSpecs).forEach(function (label) {
        var value = String(selectedSpecs[label] || '').trim();
        if (!value) return;
        selectedPairs.push({ label: String(label || '').trim().toLowerCase(), value: value.toLowerCase() });
      });
    }
    if (!selectedPairs.length || !Array.isArray(path) || !path.length || selectedPairs.length !== path.length) {
      return false;
    }
    return path.every(function (step) {
      var label = String(step.label || '').trim().toLowerCase();
      var value = String(step.value || '').trim().toLowerCase();
      return selectedPairs.some(function (pair) {
        return pair.label === label && pair.value === value;
      });
    });
  }

  function appointmentItemMatches(appointmentItem, targetItemId) {
    if (!appointmentItem) return false;
    return String(appointmentItem.inventoryItemId || '') === String(targetItemId || '');
  }

  function sumAppointmentItemQuantity(appointment) {
    if (!appointment) return 0;
    if (Array.isArray(appointment.items) && appointment.items.length) {
      return appointment.items.reduce(function (total, appointmentItem) {
        return total + Number(appointmentItem && appointmentItem.quantity ? appointmentItem.quantity : 0);
      }, 0);
    }
    return Number(appointment.qty || 0);
  }

  function computeSalesMetrics(itemId, appointments) {
    var now = new Date();
    var currentMonthStart = startOfMonth(now);
    var currentMonthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    var lastYearMonthStart = startOfSameMonthLastYear(now);
    var lastYearMonthEnd = startOfNextSameMonthLastYear(now);

    var currentMonthSales = 0;
    var lastYearMonthSales = 0;

    (Array.isArray(appointments) ? appointments : []).forEach(function (appointment) {
      if (!appointment || String(appointment.status || '').trim() !== 'Complete') return;
      var createdAt = toDateOrNull(appointment.date || appointment.bookedOn || appointment.createdAt || '');
      if (!createdAt) return;

      var appointmentTotal = 0;
      if (Array.isArray(appointment.items) && appointment.items.length) {
        appointmentTotal = appointment.items.reduce(function (total, appointmentItem) {
          if (!appointmentItemMatches(appointmentItem, itemId)) return total;
          return total + Number(appointmentItem.quantity || 0);
        }, 0);
      } else if (appointmentItemMatches({ inventoryItemId: appointment.inventoryItemId }, itemId)) {
        appointmentTotal = Number(appointment.qty || 0);
      }

      if (!appointmentTotal) return;

      if (createdAt >= currentMonthStart && createdAt < currentMonthEnd) {
        currentMonthSales += appointmentTotal;
      }

      if (createdAt >= lastYearMonthStart && createdAt < lastYearMonthEnd) {
        lastYearMonthSales += appointmentTotal;
      }
    });

    return {
      currentMonthSales: currentMonthSales,
      lastYearMonthSales: lastYearMonthSales,
    };
  }

  function computeVariationMetrics(item, appointments) {
    var metricsByKey = {};
    var now = new Date();
    var currentMonthStart = startOfMonth(now);
    var currentMonthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    var lastYearMonthStart = startOfSameMonthLastYear(now);
    var lastYearMonthEnd = startOfNextSameMonthLastYear(now);

    function collectLeafPaths(specs, path) {
      Array.isArray(specs) && specs.forEach(function (spec) {
        if (!spec) return;
        var label = String(spec.label || '').trim();
        var options = Array.isArray(spec.options) ? spec.options : [];
        if (!label || !options.length) return;

        options.forEach(function (option) {
          if (!option) return;
          var value = String(option.value || '').trim();
          if (!value) return;
          var nextPath = path.concat([{ label: label, value: value }]);
          if (Array.isArray(option.specifications) && option.specifications.length) {
            collectLeafPaths(option.specifications, nextPath);
            return;
          }
          var key = buildSpecPathKey(nextPath);
          if (!metricsByKey[key]) {
            metricsByKey[key] = {
              currentMonthSales: 0,
              lastYearMonthSales: 0,
              variationTarget: 0,
              path: nextPath,
            };
          }
        });
      });
    }

    function getAppointmentItems(appointment) {
      if (Array.isArray(appointment.items) && appointment.items.length) {
        return appointment.items;
      }
      if (appointment && appointment.inventoryItemId) {
        return [{
          inventoryItemId: appointment.inventoryItemId,
          selectedSpecs: appointment.selectedSpecs || {},
          quantity: appointment.qty || 0,
        }];
      }
      return [];
    }

    collectLeafPaths(item && item.specifications ? item.specifications : [], []);

    (Array.isArray(appointments) ? appointments : []).forEach(function (appointment) {
      if (!appointment || String(appointment.status || '').trim() !== 'Complete') return;
      var createdAt = toDateOrNull(appointment.date || appointment.bookedOn || appointment.createdAt || '');
      if (!createdAt) return;

      var isCurrentMonth = createdAt >= currentMonthStart && createdAt < currentMonthEnd;
      var isLastYearMonth = createdAt >= lastYearMonthStart && createdAt < lastYearMonthEnd;
      if (!isCurrentMonth && !isLastYearMonth) return;

      getAppointmentItems(appointment).forEach(function (appointmentItem) {
        if (!appointmentItemMatches(appointmentItem, item && item._id)) return;
        var quantity = Number(appointmentItem.quantity || appointment.qty || 0);
        if (!quantity) return;

        Object.keys(metricsByKey).forEach(function (key) {
          var entry = metricsByKey[key];
          if (!selectedSpecsMatchPath(appointmentItem.selectedSpecs || {}, entry.path)) return;
          if (isCurrentMonth) {
            entry.currentMonthSales += quantity;
          }
          if (isLastYearMonth) {
            entry.lastYearMonthSales += quantity;
          }
        });
      });
    });

    Object.keys(metricsByKey).forEach(function (key) {
      var entry = metricsByKey[key];
      entry.variationTarget = Math.max(entry.currentMonthSales, entry.lastYearMonthSales) * 1.1;
    });

    return metricsByKey;
  }

  function fetchItemData(id) {
    return Promise.all([
      window.GCECCApi.request('/inventory/' + id),
      window.GCECCApi.request('/categories').catch(function () { return []; }),
      window.GCECCApi.request('/inventory/' + id + '/stock-metrics').catch(function () { return null; }),
      window.GCECCApi.request('/appointments').catch(function () { return []; }),
    ]).then(function (results) {
      return {
        itemData: results[0] && typeof results[0] === 'object' ? results[0] : null,
        categories: Array.isArray(results[1]) ? results[1] : [],
        stockMetrics: results[2] && typeof results[2] === 'object' ? results[2] : null,
        appointments: Array.isArray(results[3]) ? results[3] : [],
      };
    });
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeValues(raw) {
    return String(raw || '')
      .split(',')
      .map(function (v) { return v.trim(); })
      .filter(Boolean);
  }

  function numberOrZero(value) {
    var next = Number(value);
    return Number.isFinite(next) ? Math.max(0, next) : 0;
  }

  function getStockMetrics() {
    return state.stockMetrics && typeof state.stockMetrics === 'object' ? state.stockMetrics : null;
  }

  function updateStockMetricsUI(currentStock) {
    var metrics = getStockMetrics();
    var stockValue = numberOrZero(currentStock != null ? currentStock : (totalStockInput && totalStockInput.value));
    var threshold = metrics && metrics.lowStockThreshold != null ? numberOrZero(metrics.lowStockThreshold) : 0;

    if (currentStockInput) currentStockInput.value = String(stockValue);

    if (stockMetricsSummary) {
      if (state.salesMetrics) {
        stockMetricsSummary.innerHTML = '<div class="stock-metrics-row">' +
          '<article class="stock-metrics-card"><span class="stock-metrics-card__value">' + numberOrZero(state.salesMetrics.currentMonthSales) + '</span><span class="stock-metrics-card__label">Current Month Sales</span></article>' +
          '<article class="stock-metrics-card"><span class="stock-metrics-card__value">' + numberOrZero(state.salesMetrics.lastYearMonthSales) + '</span><span class="stock-metrics-card__label">Last Year Same Month</span></article>' +
          '</div>';
      } else {
        stockMetricsSummary.innerHTML = '<p class="stock-metrics-hint">No sales history is available for this item.</p>';
      }
    }

    if (stockMetricsPanel) {
      var suggestedStock = metrics && metrics.suggestedStock != null ? numberOrZero(metrics.suggestedStock) : 0;
      stockMetricsPanel.classList.toggle('is-restock-recommended', stockValue < suggestedStock);
      stockMetricsPanel.classList.toggle('is-neutral-stock', stockValue >= suggestedStock);
      stockMetricsPanel.setAttribute('data-current-stock', String(stockValue));
      stockMetricsPanel.setAttribute('data-suggested-stock', String(suggestedStock));
      stockMetricsPanel.setAttribute('data-restock-delta', String(Math.max(0, suggestedStock - stockValue)));
      stockMetricsPanel.setAttribute('data-threshold', String(threshold));
    }

    return { currentStock: stockValue };
  }



  function sumSpecificationQuantity(specs) {
    if (!Array.isArray(specs) || !specs.length) return 0;
    return specs.reduce(function (total, spec) {
      return total + sumSpecBlockQuantity(spec);
    }, 0);
  }

  function sumSpecBlockQuantity(spec) {
    if (!spec || !Array.isArray(spec.options) || !spec.options.length) return 0;
    return spec.options.reduce(function (total, option) {
      return total + sumOptionQuantity(option);
    }, 0);
  }

  function sumOptionQuantity(option) {
    if (!option) return 0;
    if (Array.isArray(option.specifications) && option.specifications.length) {
      return sumSpecificationQuantity(option.specifications);
    }
    return Number(option.quantity || option.stock || 0);
  }

  function buildSpecificationPayload(specFields) {
    var nestedSpecs = Array.isArray(specFields) ? specFields.filter(Boolean) : [];
    var rowMap = {};
    var rowOrder = [];
    var combinations = [];

    function ensureRow(label, type) {
      if (!label) return null;
      if (!rowMap[label]) {
        rowMap[label] = {
          label: label,
          type: type || 'custom',
          values: [],
        };
        rowOrder.push(label);
      }
      return rowMap[label];
    }

    function addValue(label, type, value) {
      var row = ensureRow(label, type);
      if (!row || !value) return;
      if (row.values.indexOf(value) === -1) row.values.push(value);
    }

    function walkSpecs(specs, path) {
      Array.isArray(specs) && specs.forEach(function (spec) {
        if (!spec) return;
        var label = String(spec.label || spec.name || '').trim();
        if (!label) return;
        var specType = 'dropdown';
        var options = Array.isArray(spec.options) ? spec.options : [];
        ensureRow(label, specType);

        options.forEach(function (option) {
          if (!option) return;
          var value = String(option.value || option.name || '').trim();
          if (!value) return;
          addValue(label, specType, value);

          var nextPath = path.concat([{ label: label, value: value }]);
          if (Array.isArray(option.specifications) && option.specifications.length) {
            walkSpecs(option.specifications, nextPath);
            return;
          }

          var combo = {};
          nextPath.forEach(function (entry) {
            combo[entry.label] = entry.value;
          });
          combinations.push({
            attributes: combo,
            quantity: Number(option.quantity || option.stock || 0),
          });
        });
      });
    }

    walkSpecs(nestedSpecs, []);

    var parameters = rowOrder.map(function (label) {
      return {
        label: label,
        type: rowMap[label].type,
        values: rowMap[label].values.slice(),
      };
    });

    var valuesMap = {};
    parameters.forEach(function (row) {
      valuesMap[row.label] = row.values.slice();
    });

    return {
      tree: nestedSpecs,
      parameters: parameters,
      valuesMap: valuesMap,
      combinations: combinations,
      defaultQuantity: 0,
      totalQuantity: sumSpecificationQuantity(nestedSpecs),
    };
  }

  function cloneSpecNode(spec) {
    return spec ? JSON.parse(JSON.stringify(spec)) : null;
  }

  function insertOptionRows(optionsContainer, optionList, depth) {
    if (!optionsContainer || !Array.isArray(optionList)) return;
    var rowsContainer = optionsContainer.querySelector('[data-spec-rows]');
    var insertTarget = rowsContainer || optionsContainer;
    optionList.forEach(function (option) {
      var markup = optionRowMarkup(option, depth, [], '');
      insertTarget.insertAdjacentHTML('beforeend', markup);
    });
  }

  function collectBulkValues(input) {
    return normalizeValues(String(input && input.value || ''));
  }

  function stripIdsRecursive(obj) {
    if (!obj || typeof obj !== 'object') return;
    delete obj.id;
    delete obj._id;
    delete obj.createdAt;
    if (Array.isArray(obj.options)) {
      obj.options.forEach(function (opt) {
        stripIdsRecursive(opt);
        if (Array.isArray(opt.specifications)) {
          opt.specifications.forEach(stripIdsRecursive);
        }
      });
    }
  }

  function cloneSpecBlock(block) {
    if (!block) return;
    var spec = collectSpecBlock(block);
    if (!spec) return;
    var clone = cloneSpecNode(spec);
    stripIdsRecursive(clone);
    clone.label = (clone.label || '') + ' (Copy)';
    var depth = Number(block.getAttribute('data-spec-depth') || 0);
    block.insertAdjacentHTML('afterend', specFieldMarkup(clone.label || '', clone.options || [], depth, []));
    calculateTotals();
  }

  function specFieldMarkup(label, options, depth, path) {
    // Render only this spec's option rows (avoid re-rendering the whole tree)
    var optionRows = renderOptionsRows(options && options.length ? options : [''], depth, path || [], label || '');
    var hasOptions = !!(options && options.length);
    var specDepth = Number(depth || 0);
    return '<div class="attribute-block" data-spec-row data-spec-depth="' + escapeHtml(specDepth) + '" style="--spec-depth: ' + escapeHtml(specDepth) + ';">' +
      '<div class="attribute-block__row">' +
      '<input class="add-item-input" data-spec-label type="text" placeholder="Specification (e.g., Size)" value="' + escapeHtml(label || '') + '">' +
      '<input class="add-item-input manage-category-stock" data-category-stock type="number" readonly value="0">' +
      '<div class="attribute-block__actions">' +
        '<button class="spec-clone-btn" type="button" data-clone-spec title="Duplicate this entire specification block.">Copy</button>' +
        '<button class="attribute-remove-btn" type="button" data-remove-spec title="Delete this specification" aria-label="Remove specification">&times;</button>' +
      '</div>' +
      '</div>' +
      '<div class="template-options" data-spec-options>' +
      '<div class="template-options__rows" data-spec-rows>' +
      optionRows +
      '</div>' +
      '<div class="template-empty-state' + (hasOptions ? ' is-hidden' : '') + '" data-empty-options>No options added. Click "+ Add Choice" below to begin.</div>' +
      '<div class="template-options__footer" data-spec-footer>' +
        '<button class="template-add-option-btn" type="button" data-add-option>+ Add Choice</button>' +
        '<div class="template-bulk-add">' +
          '<textarea class="add-item-input template-bulk-add__input" data-bulk-values placeholder="XS, S, M, L, XL"></textarea>' +
          '<button class="template-bulk-add-btn" type="button" data-bulk-add>Bulk Add</button>' +
        '</div>' +
      '</div>' +
      '</div>' +
      '</div>';
  }

  // Render option rows for a single specification block (returns HTML string)
  function renderOptionsRows(options, depth, path, specLabel) {
    if (!Array.isArray(options)) options = [options];
    return options.map(function (option) {
      return optionRowMarkup(option, depth, path || [], specLabel || '');
    }).join('');
  }

  function optionRowMarkup(option, depth, path, specLabel) {
    var value = '';
    var stock = 0;
    var nestedSpecs = [];
    if (option && typeof option === 'object') {
      value = String(option.value || '').trim();
      stock = Number(option.quantity || option.stock || 0);
      nestedSpecs = Array.isArray(option.specifications) ? option.specifications : [];
    } else {
      value = String(option || '').trim();
    }
    var isLeaf = nestedSpecs.length === 0;
    var currentPath = Array.isArray(path) ? path.slice() : [];
    if (specLabel && value) {
      currentPath.push({ label: specLabel, value: value });
    }
    var pathKey = buildSpecPathKey(currentPath);
    var variationMetrics = state.variationMetricsByKey[pathKey] || null;
    var variationTarget = variationMetrics ? Math.ceil(numberOrZero(variationMetrics.variationTarget)) : 0;
    var needsRestock = isLeaf && variationMetrics && numberOrZero(variationMetrics.currentMonthSales) < variationTarget;
    return '<div class="template-option-row' + (needsRestock ? ' is-restock-needed' : '') + '" data-option-row data-option-depth="' + escapeHtml(Number(depth || 0)) + '">' +
      '<div class="template-option-row__inputs">' +
        (isLeaf ? '<span class="template-row-toggle template-row-toggle--spacer" aria-hidden="true"></span>' : '<button class="template-row-toggle" type="button" data-toggle-collapse aria-label="Toggle choices" aria-expanded="true">▲</button>') +
        '<input class="add-item-input" data-option-input type="text" placeholder="Choice Name" value="' + escapeHtml(value) + '">' +
        '<div class="template-input-field template-stock-field"><span class="template-field-label" data-stock-label>' + (isLeaf ? 'Current Stock' : 'Total') + '</span><div class="template-stock-inline"><input class="add-item-input' + (!isLeaf ? ' is-calculated-stock' : '') + '" data-option-stock-input type="number" min="0" placeholder="' + (isLeaf ? 'Current Stock' : 'Total') + '" value="' + escapeHtml(stock) + '"' + (!isLeaf ? ' readonly' : '') + '>' + (isLeaf ? '<span class="variation-target-badge">Target: ' + variationTarget + '</span>' : '') + '</div></div>' +
      '</div>' +
      '<div class="template-option-row__actions">' +
        '<div class="template-option-row__inline-actions">' +
          '<button class="template-sub-spec-btn" type="button" data-add-sub-spec title="Add Sub-specification (e.g., Sizes)" aria-label="Add Sub-specification (e.g., Sizes)">+</button>' +
          '<button class="attribute-remove-btn" type="button" data-remove-option title="Delete this specification" aria-label="Remove choice">&times;</button>' +
        '</div>' +
        (isLeaf ? '<div class="manage-stock-cluster">' +
          '<div class="template-input-field manage-multiplier-field"><span class="template-field-label">Qty</span><input class="manage-stock-input" data-adjust-input type="number" min="0" value="1"></div>' +
          '<button class="stock-math-btn" type="button" data-adjust-action="plus" title="Increase">+</button>' +
          '<button class="stock-math-btn stock-math-btn--minus" type="button" data-adjust-action="minus" title="Decrease">−</button>' +
          '<button class="stock-set-btn" type="button" data-adjust-action="set" title="Save changes for this row">Update Row</button>' +
        '</div>' : '') +
      '</div>' +
      '<div class="template-option-row__children" data-option-children>' +
        nestedSpecs.map(function (spec) {
          return specFieldMarkup(spec.label || '', spec.options || [], (depth || 0) + 1, currentPath);
        }).join('') +
      '</div>' +
      '</div>';
  }

  function parseStockInput(input) {
    var raw = input && input.value;
    var n = Number(raw);
    if (!Number.isFinite(n) || isNaN(n)) n = 0;
    n = Math.floor(n);
    return Math.max(0, n);
  }

  function getLeafQuantity(row) {
    var stockInput = row.querySelector('[data-option-stock-input]');
    return Number(parseStockInput(stockInput)) || 0;
  }

  function getDirectChildRows(container, selector, requiredAttr) {
    if (!container) return [];
    return Array.prototype.slice.call(container.children).filter(function (child) {
      return child && child.matches && child.matches(selector) && (!requiredAttr || child.hasAttribute(requiredAttr));
    });
  }

  function getDirectChildElement(container, selector) {
    if (!container) return null;
    return Array.prototype.slice.call(container.children).filter(function (child) {
      return child && child.matches && child.matches(selector);
    })[0] || null;
  }

  function getOptionsHostFromSpecBlock(block) {
    if (!block) return null;
    var optionsContainer = block.querySelector('[data-spec-options]');
    if (!optionsContainer) return null;
    var rowsContainer = optionsContainer.querySelector('[data-spec-rows]');
    return rowsContainer || optionsContainer;
  }

  function setMultiplierInputState(input, editable) {
    if (!input) return;
    input.readOnly = !editable;
    input.disabled = !editable;
    if (editable && (!String(input.value || '').trim() || input.value === '0')) {
      input.value = '1';
    }
  }

  function setCalculatedStockState(stockInput, calculated) {
    if (!stockInput) return;
    stockInput.readOnly = !!calculated;
    stockInput.disabled = false;
    stockInput.classList.toggle('is-calculated-stock', !!calculated);
  }

  function setRowHierarchyState(row, hasChildren) {
    if (!row) return;

    var inputsHost = getDirectChildElement(row, '.template-option-row__inputs');
    var actionsHost = getDirectChildElement(row, '.template-option-row__actions');
    var stockInput = inputsHost ? inputsHost.querySelector('[data-option-stock-input]') : row.querySelector('[data-option-stock-input]');
    var toggleBtn = inputsHost ? inputsHost.querySelector('[data-toggle-collapse]') : null;
    var spacer = inputsHost ? inputsHost.querySelector('.template-row-toggle--spacer') : null;
    var stockCluster = actionsHost ? getDirectChildElement(actionsHost, '.manage-stock-cluster') : null;
    var inlineActionsDiv = actionsHost ? getDirectChildElement(actionsHost, '.template-option-row__inline-actions') : null;
    var adjustInput = stockCluster ? stockCluster.querySelector('[data-adjust-input]') : null;
    var stockLabel = inputsHost ? inputsHost.querySelector('[data-stock-label]') : null;

    if (stockLabel) stockLabel.textContent = hasChildren ? 'Total' : 'Current Stock';
    if (stockInput) stockInput.placeholder = hasChildren ? 'Total' : 'Current Stock';

    if (hasChildren) {
      // Convert to parent: make stock input readonly, hide buttons, add chevron
      setCalculatedStockState(stockInput, true);
      setMultiplierInputState(adjustInput, false);
      if (stockInput) stockInput.value = String(parseStockInput(stockInput));

      if (toggleBtn) {
        var collapsed = row.getAttribute('data-collapsed') === 'true';
        toggleBtn.textContent = collapsed ? '▲' : '▼';
        toggleBtn.setAttribute('aria-expanded', String(!collapsed));
        toggleBtn.title = collapsed ? 'Expand choices' : 'Collapse choices';
      } else if (spacer) {
        var btn = document.createElement('button');
        btn.className = 'template-row-toggle';
        btn.type = 'button';
        btn.setAttribute('data-toggle-collapse', '');
        btn.setAttribute('aria-label', 'Toggle choices');
        btn.setAttribute('aria-expanded', String(row.getAttribute('data-collapsed') !== 'true'));
        btn.title = row.getAttribute('data-collapsed') === 'true' ? 'Expand choices' : 'Collapse choices';
        btn.textContent = row.getAttribute('data-collapsed') === 'true' ? '▼' : '▲';
        spacer.parentNode.replaceChild(btn, spacer);
      }

      // Remove stock cluster buttons if they exist
      if (stockCluster) {
        stockCluster.remove();
      }
    } else {
      // Convert to leaf: make stock input editable, show buttons, remove chevron
      setCalculatedStockState(stockInput, false);
      if (stockInput) stockInput.disabled = false;
      setMultiplierInputState(adjustInput, true);
      row.removeAttribute('data-collapsed');

      // Replace chevron with spacer if needed
      if (toggleBtn && !spacer) {
        var sp = document.createElement('span');
        sp.className = 'template-row-toggle template-row-toggle--spacer';
        sp.setAttribute('aria-hidden', 'true');
        toggleBtn.parentNode.replaceChild(sp, toggleBtn);
      }

      // Add stock cluster buttons if they don't exist
        if (!stockCluster && inlineActionsDiv && actionsHost) {
        var cluster = document.createElement('div');
        cluster.className = 'manage-stock-cluster';
        cluster.innerHTML = '<div class="template-input-field manage-multiplier-field"><span class="template-field-label">Qty</span><input class="manage-stock-input" data-adjust-input type="number" min="0" value="1"></div>' +
          '<button class="stock-math-btn" type="button" data-adjust-action="plus" title="Increase">+</button>' +
          '<button class="stock-math-btn stock-math-btn--minus" type="button" data-adjust-action="minus" title="Decrease">−</button>' +
          '<button class="stock-set-btn" type="button" data-adjust-action="set" title="Save changes for this row">Update Row</button>';
        actionsHost.appendChild(cluster);
      }
    }
  }

  function updateSpecEmptyState(specRow) {
    if (!specRow) return;
    var optionsContainer = specRow.querySelector('[data-spec-options]');
    if (!optionsContainer) return;
    var rowsContainer = optionsContainer.querySelector('[data-spec-rows]');
    var rowsHost = rowsContainer || optionsContainer;
    var optionRows = getDirectChildRows(rowsHost, '[data-option-row]', 'data-option-row');
    var emptyState = optionsContainer.querySelector('[data-empty-options]');
    if (emptyState) emptyState.classList.toggle('is-hidden', optionRows.length > 0);
  }

  function updateAllSpecEmptyStates() {
    Array.prototype.slice.call(specList.querySelectorAll('[data-spec-row]')).forEach(function (specRow) {
      updateSpecEmptyState(specRow);
    });
  }

  function handleQuantityChange(row) {
    if (!row) return;
    var actionsHost = getDirectChildElement(row, '.template-option-row__actions');
    var adjustInput = actionsHost ? actionsHost.querySelector('[data-adjust-input]') : null;
    if (!adjustInput) return;
    var nextValue = Math.max(1, parseInt((adjustInput.value || '1'), 10) || 1);
    adjustInput.value = String(nextValue);
    adjustInput.dataset.adjustValue = String(nextValue);
    setMultiplierInputState(adjustInput, true);
  }

  // Compute the total for a spec block by summing only its immediate children.
  // A child row with nested specs uses the recursive total of those direct child
  // spec blocks. A leaf row uses its own stock input. This prevents descendants
  // from being counted more than once.
  function computeBlockTotal(block) {
    if (!block) return 0;
    var optionsHost = getOptionsHostFromSpecBlock(block);
    var options = getDirectChildRows(optionsHost, '[data-option-row]', 'data-option-row');
    var blockTotal = 0;
    Array.prototype.slice.call(options).forEach(function (row) {
      if (!row) return;
      var stockInput = row.querySelector('[data-option-stock-input]');
      var childrenContainer = row.querySelector('[data-option-children]');
      var nestedSpecRows = getDirectChildRows(childrenContainer, '[data-spec-row]', 'data-spec-row');
      setRowHierarchyState(row, nestedSpecRows.length > 0);

      if (nestedSpecRows.length) {
        var optionSum = 0;
        nestedSpecRows.forEach(function (specRow) {
          optionSum += Number(computeBlockTotal(specRow)) || 0;
        });
        if (stockInput) stockInput.value = String(optionSum);
        setCalculatedStockState(stockInput, true);
        blockTotal += optionSum;
        return;
      }

      setCalculatedStockState(stockInput, false);
      blockTotal += Number(getLeafQuantity(row)) || 0;
    });

    // Update this block's visible category stock input (if present)
    var categoryStockInput = block.querySelector('[data-category-stock]');
    if (categoryStockInput) categoryStockInput.value = String(blockTotal);
    return blockTotal;
  }

  function updateCategoryStockDisplay(block) {
    return Number(computeBlockTotal(block)) || 0;
  }

  // Calculate totals for every spec block (all depths) and update UI
  function calculateTotals() {
    // Compute totals bottom-up: sum each top-level spec block by recursion
    var overall = 0;
    Array.prototype.slice.call(specList.children).forEach(function (block) {
      if (!block || !block.hasAttribute || !block.hasAttribute('data-spec-row')) return;
      overall += Number(computeBlockTotal(block)) || 0;
    });
    updateAllSpecEmptyStates();
    if (totalStockInput) totalStockInput.value = String(overall);
    updateStockMetricsUI(overall);
    return overall;
  }

  function renderCategoryOptions() {
    categorySelect.innerHTML = '<option value="">Select a category</option>' +
      state.categories.map(function (category) {
        var name = String(category.name || '').trim();
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');
  }

  function collectSpecFields() {
    var rows = [];
    Array.prototype.slice.call(specList.children).forEach(function (block) {
      if (!block || !block.hasAttribute || !block.hasAttribute('data-spec-row')) return;
      var spec = collectSpecBlock(block);
      if (spec) rows.push(spec);
    });
    return rows;
  }

  function collectSpecBlock(block) {
    var labelInput = block.querySelector('[data-spec-label]');
    var optionsHost = getOptionsHostFromSpecBlock(block);
    var label = String((labelInput && labelInput.value) || '').trim();
    if (!label) return null;

    var options = [];
    if (optionsHost) {
      Array.prototype.slice.call(optionsHost.children).forEach(function (child) {
        if (!child || !child.hasAttribute || !child.hasAttribute('data-option-row')) return;
        var option = collectOptionRow(child);
        if (option) options.push(option);
      });
    }

    return { label: label, type: 'dropdown', selectionType: 'Dropdown', options: options };
  }

  function collectOptionRow(row) {
    var valueInput = row.querySelector('[data-option-input]');
    var stockInput = row.querySelector('[data-option-stock-input]');
    var childrenContainer = row.querySelector('[data-option-children]');
    var value = String((valueInput && valueInput.value) || '').trim();
    var quantity = parseInt((stockInput && stockInput.value) || '0', 10);
    if (!value) return null;

    var specifications = [];
    if (childrenContainer) {
      Array.prototype.slice.call(childrenContainer.children).forEach(function (child) {
        if (!child || !child.hasAttribute || !child.hasAttribute('data-spec-row')) return;
        var nestedSpec = collectSpecBlock(child);
        if (nestedSpec) specifications.push(nestedSpec);
      });
    }

    return {
      value: value,
      quantity: Number.isFinite(quantity) ? Math.max(0, quantity) : 0,
      specifications: specifications,
    };
  }

  function buildSpecRowsFromTree(tree) {
    specList.innerHTML = '';
    Array.isArray(tree) && tree.forEach(function (spec) {
      specList.insertAdjacentHTML('beforeend', specFieldMarkup(spec.label || '', spec.options || [], 0, []));
    });
    if (!specList.children.length) {
      specList.insertAdjacentHTML('beforeend', specFieldMarkup('', [], 0, []));
    }
    calculateTotals();
  }

  function renderOptionRows(tree) {
    // Render full tree into the spec list (used when seeding entire item)
    buildSpecRowsFromTree(Array.isArray(tree) ? tree : []);
  }

  function seedSpecificationsFromItem() {
    var item = state.item;
    if (!item) {
      renderOptionRows([]);
      return;
    }

    var attrs = item.attributes || {};
    var tree = Array.isArray(item.specifications) && item.specifications.length
      ? item.specifications
      : (Array.isArray(attrs.tree) && attrs.tree.length ? attrs.tree : []);

    if (!tree.length && Array.isArray(attrs.parameters) && attrs.parameters.length) {
      tree = attrs.parameters.map(function (param) {
        return {
          label: param.label || '',
          type: param.type || 'dropdown',
          options: Array.isArray(param.values) ? param.values.map(function (value) {
            return { value: value, quantity: 0, specifications: [] };
          }) : [],
        };
      }).filter(function (spec) { return String(spec.label || '').trim(); });
    }

    if (!tree.length && attrs.values && typeof attrs.values === 'object') {
      tree = Object.keys(attrs.values).map(function (label) {
        var raw = attrs.values[label];
        var values = Array.isArray(raw)
          ? raw
          : normalizeValues(String(raw || ''));
        return {
          label: label,
          type: 'dropdown',
          options: values.map(function (value) {
            return { value: value, quantity: 0, specifications: [] };
          }),
        };
      }).filter(function (spec) { return String(spec.label || '').trim(); });
    }

    renderOptionRows(tree);
  }

  function populateForm(itemData) {
    if (!itemData) return;
    state.item = itemData;
    nameInput.value = itemData.name || '';
    descInput.value = itemData.description || '';
    renderCategoryOptions();
    categorySelect.value = itemData.category || '';
    seedSpecificationsFromItem();
    calculateTotals();
  }

  async function loadPage() {
    if (!itemId) {
      msg.textContent = 'Missing item id.';
      return;
    }

    try {
      var data = await fetchItemData(itemId);
      state.categories = data.categories;
      state.stockMetrics = data.stockMetrics;
      state.salesMetrics = computeSalesMetrics(itemId, data.appointments);
      state.variationMetricsByKey = computeVariationMetrics(data.itemData, data.appointments);

      if (data.itemData && window.GCECCSelection) {
        window.GCECCSelection.set({
          selectedItemId: String(data.itemData._id || ''),
          selectedCategoryName: String(data.itemData.category || ''),
        });
      }

      populateForm(data.itemData);
    } catch (err) {
      msg.textContent = err.message || 'Failed to load item.';
    }
  }

  function confirmSaveChanges() {
    if (window.showModal) {
      window.showModal({
        title: 'Save Changes?',
        confirmText: 'Save',
        cancelText: 'Cancel',
        tone: 'success',
        onConfirm: function () {
          saveItemChanges();
        },
      });
      return;
    }
    saveItemChanges();
  }

  async function saveItemChanges() {
    if (!state.item) return;

    try {
      msg.textContent = '';
      var itemName = nameInput.value.trim();
      var category = categorySelect.value.trim();
      if (!itemName) {
        msg.textContent = 'Please enter an item name.';
        return;
      }
      if (!category) {
        msg.textContent = 'Please select a category.';
        return;
      }

      var matchingCategory = state.categories.find(function (row) {
        return String(row.name || '').trim().toLowerCase() === category.toLowerCase();
      });
      if (!matchingCategory) {
        msg.textContent = 'Please select an existing category.';
        return;
      }

      calculateTotals();
      var specFields = collectSpecFields();
      if (!specFields.length) {
        msg.textContent = 'Please add at least one specification.';
        return;
      }

      var itemSpecs = buildSpecificationPayload(specFields);
      var totalQuantity = itemSpecs.totalQuantity || 0;

      var payload = {
        name: itemName,
        description: descInput.value.trim(),
        category: category,
        categoryId: matchingCategory._id,
        quantity: totalQuantity,
        lowStockThreshold: Number(state.item.lowStockThreshold || 10),
        specifications: itemSpecs.tree,
        attributes: {
          tree: itemSpecs.tree,
          parameters: itemSpecs.parameters,
          values: itemSpecs.valuesMap,
          combinations: itemSpecs.combinations,
          specifications: itemSpecs.tree,
          defaultQuantity: itemSpecs.defaultQuantity,
          totalQuantity: itemSpecs.totalQuantity,
        },
      };

      await window.GCECCApi.request('/inventory/' + itemId, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      window.location.replace('inventory.html');
    } catch (err) {
      msg.textContent = err.message || 'Failed to save changes.';
    }
  }

  addSpecBtn.addEventListener('click', function () {
    specList.insertAdjacentHTML('beforeend', specFieldMarkup('', [], 0, []));
    calculateTotals();
  });

  specList.addEventListener('click', function (e) {
    var toggleCollapse = e.target.closest('[data-toggle-collapse]');
    if (toggleCollapse) {
      var toggleRow = toggleCollapse.closest('[data-option-row]');
      if (toggleRow) {
        var nextCollapsed = toggleRow.getAttribute('data-collapsed') === 'true' ? 'false' : 'true';
        toggleRow.setAttribute('data-collapsed', nextCollapsed);
        toggleCollapse.textContent = nextCollapsed === 'true' ? '▲' : '▼';
        toggleCollapse.setAttribute('aria-expanded', String(nextCollapsed !== 'true'));
        calculateTotals();
      }
      return;
    }

    var adjustBtn = e.target.closest('[data-adjust-action]');
    if (adjustBtn) {
      var action = adjustBtn.getAttribute('data-adjust-action');
      var row = adjustBtn.closest('[data-option-row]');
      if (!row) return;
      var inputsHost = getDirectChildElement(row, '.template-option-row__inputs');
      var actionsHost = getDirectChildElement(row, '.template-option-row__actions');
      var stockInput = inputsHost ? inputsHost.querySelector('[data-option-stock-input]') : row.querySelector('[data-option-stock-input]');
      var adjustInput = actionsHost ? actionsHost.querySelector('[data-adjust-input]') : null;
      var childrenContainer = getDirectChildElement(row, '.template-option-row__children');
      var nestedSpecRows = getDirectChildRows(childrenContainer, '[data-spec-row]', 'data-spec-row');
      if (nestedSpecRows.length) {
        calculateTotals();
        return;
      }
      var amount = Math.max(0, parseInt((adjustInput && adjustInput.value) || '0', 10) || 0);
      var current = parseInt((stockInput && stockInput.value) || '0', 10) || 0;
      var next = current;
      if (action === 'plus') next = current + amount;
      else if (action === 'minus') next = Math.max(0, current - amount);
      else if (action === 'set') next = Math.max(0, amount);
      if (stockInput) stockInput.value = String(next);
      if (adjustInput) {
        adjustInput.value = String(Math.max(1, amount));
        adjustInput.dataset.adjustValue = adjustInput.value;
        setMultiplierInputState(adjustInput, true);
      }
      // visual feedback
      row.classList.add('row-updated');
      setTimeout(function () { row.classList.remove('row-updated'); }, 900);
        calculateTotals();
      // send immediate update of full specs to server
      (async function () {
        try {
          var specFields = collectSpecFields();
          var itemSpecs = buildSpecificationPayload(specFields);
          var payload = {
            specifications: itemSpecs.tree,
            attributes: Object.assign({}, state.item && state.item.attributes || {}, {
              tree: itemSpecs.tree,
              parameters: itemSpecs.parameters,
              values: itemSpecs.valuesMap,
              combinations: itemSpecs.combinations,
              specifications: itemSpecs.tree,
              defaultQuantity: itemSpecs.defaultQuantity,
              totalQuantity: itemSpecs.totalQuantity,
            }),
            quantity: itemSpecs.totalQuantity || 0,
          };
          await window.GCECCApi.request('/inventory/' + itemId, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
        } catch (err) {
          console.error('Failed to sync spec change', err);
        }
      })();
      return;
    }
    var addOpt = e.target.closest('[data-add-option]');
    if (addOpt) {
      var specRow = addOpt.closest('[data-spec-row]');
      var specDepth = Number(specRow && specRow.getAttribute('data-spec-depth') || 0);
      var specOptions = specRow ? specRow.querySelector('[data-spec-options]') : null;
      insertOptionRows(specOptions, [{ value: '', quantity: 0, specifications: [] }], specDepth);
      calculateTotals();
      return;
    }

    var bulkAdd = e.target.closest('[data-bulk-add]');
    if (bulkAdd) {
      var bulkSpecRow = bulkAdd.closest('[data-spec-row]');
      var bulkOptions = bulkSpecRow ? bulkSpecRow.querySelector('[data-spec-options]') : null;
      var bulkInput = bulkSpecRow ? bulkSpecRow.querySelector('[data-bulk-values]') : null;
      var bulkDepth = Number(bulkSpecRow && bulkSpecRow.getAttribute('data-spec-depth') || 0);
      var values = collectBulkValues(bulkInput);
      if (!values.length) {
        msg.textContent = 'Enter values separated by commas to bulk add choices.';
        return;
      }
      insertOptionRows(bulkOptions, values.map(function (value) {
        return { value: value, quantity: 0, specifications: [] };
      }), bulkDepth);
      if (bulkInput) bulkInput.value = '';
      calculateTotals();
      return;
    }

    var cloneSpec = e.target.closest('[data-clone-spec]');
    if (cloneSpec) {
      cloneSpecBlock(cloneSpec.closest('[data-spec-row]'));
      return;
    }

    var addSubSpec = e.target.closest('[data-add-sub-spec]');
    if (addSubSpec) {
      var choiceRow = addSubSpec.closest('[data-option-row]');
      var childrenContainer = choiceRow ? choiceRow.querySelector('[data-option-children]') : null;
      if (childrenContainer) {
        var nextDepth = Number(choiceRow.getAttribute('data-option-depth') || 0) + 1;
        childrenContainer.insertAdjacentHTML('beforeend', specFieldMarkup('', [], nextDepth, []));
        calculateTotals();
      }
      return;
    }

    var removeOpt = e.target.closest('[data-remove-option]');
    if (removeOpt) {
      var row = removeOpt.closest('[data-option-row]');
      if (row) row.remove();
      calculateTotals();
      return;
    }

    var removeSpec = e.target.closest('[data-remove-spec]');
    if (removeSpec) {
      var spec = removeSpec.closest('[data-spec-row]');
      if (spec) spec.remove();
      calculateTotals();
    }
  });

  specList.addEventListener('input', function (e) {
    if (e.target.closest('[data-option-stock-input], [data-option-input], [data-spec-label], [data-adjust-input]')) {
      if (e.target.closest('[data-adjust-input]')) {
        handleQuantityChange(e.target.closest('[data-option-row]'));
      }
      calculateTotals();
    }
  });

  specList.addEventListener('change', function (e) {
    if (e.target.closest('[data-option-stock-input], [data-option-input], [data-spec-label]')) {
      calculateTotals();
      return;
    }
    if (e.target.closest('[data-adjust-input]')) {
      handleQuantityChange(e.target.closest('[data-option-row]'));
      calculateTotals();
    }
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    confirmSaveChanges();
  });

  removeBtn.addEventListener('click', async function () {
    if (!itemId) return;
    if (window.showCustomConfirm) {
      window.showCustomConfirm('Are you sure you want to remove this item from inventory?', function () {
        (async function () {
          try {
            await window.GCECCApi.request('/inventory/' + itemId, { method: 'DELETE' });
            window.location.replace('inventory.html');
          } catch (err) {
            msg.textContent = err.message || 'Failed to remove item from inventory.';
          }
        })();
      }, {
        title: 'Remove Item',
        confirmText: 'Remove',
        cancelText: 'Cancel',
        tone: 'danger',
      });
      return;
    }
    try {
      await window.GCECCApi.request('/inventory/' + itemId, { method: 'DELETE' });
      window.location.replace('inventory.html');
    } catch (err) {
      msg.textContent = err.message || 'Failed to remove item from inventory.';
    }
  });

  loadPage();
})();