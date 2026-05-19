(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var msg = document.getElementById('addMsg');
  var form = document.getElementById('addForm');
  var catInput = document.getElementById('catInput');
  var quickAddCategoryBtn = document.getElementById('quickAddCategoryBtn');
  var quickAddCategoryModal = document.getElementById('quickAddCategoryModal');
  var quickAddCategoryInput = document.getElementById('quickAddCategoryInput');
  var quickAddCategoryDescInput = document.getElementById('quickAddCategoryDescInput');
  var quickAddCategorySaveBtn = document.getElementById('quickAddCategorySaveBtn');
  var quickAddCategoryCancelBtn = document.getElementById('quickAddCategoryCancelBtn');
  var specList = document.getElementById('spec-list');
  var addSpecBtn = document.getElementById('add-spec-btn');
  var submitButton = form.querySelector('.add-item-submit');
  var cachedCategories = [];
  var addItemIsDirty = false;
  var pendingLeaveTarget = null;
  var API_BASE = (function () {
    var origin = window.location && window.location.origin;
    if (origin && origin !== 'null' && /^https?:/i.test(origin)) {
      return origin.replace(/\/$/, '') + '/api';
    }
    return 'http://localhost:4100/api';
  })();

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cloneSpecNode(spec) {
    return spec ? JSON.parse(JSON.stringify(spec)) : null;
  }

  function specFieldMarkup(label, options, depth) {
    var optionRows = (options && options.length ? options : ['']).map(function (option) {
      return optionRowMarkup(option, depth);
    }).join('');
    var hasOptions = !!(options && options.length);
    return '<div class="attribute-block" data-spec-row data-spec-depth="' + escapeHtml(Number(depth || 0)) + '">' +
      '<div class="attribute-block__row">' +
      '<input class="add-item-input" data-spec-label type="text" placeholder="Specification (e.g., Size)" value="' + escapeHtml(label || '') + '">' +
      '<input class="add-item-input manage-category-stock" data-category-stock type="number" readonly value="0">' +
      '<div class="attribute-block__actions">' +
        '<button class="spec-clone-btn" type="button" data-clone-spec title="Duplicate this entire specification block.">Copy</button>' +
        '<button class="attribute-remove-btn" type="button" data-remove-spec title="Delete this specification">&times;</button>' +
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

  function optionRowMarkup(option, depth) {
    var value = '';
    var stock = 0;
    var nestedSpecs = [];
    if (option && typeof option === 'object') {
      value = String(option.value || '').trim();
      stock = Number(option.currentStock != null ? option.currentStock : option.quantity || option.stock || 0);
      nestedSpecs = Array.isArray(option.specifications) ? option.specifications : [];
    } else {
      value = String(option || '').trim();
    }
    var isLeaf = nestedSpecs.length === 0;
    return '<div class="template-option-row spec-row-item" data-option-row data-option-depth="' + escapeHtml(Number(depth || 0)) + '">' +
      '<div class="template-option-row__inputs">' +
        (isLeaf ? '<span class="template-row-toggle template-row-toggle--spacer" aria-hidden="true"></span>' : '<button class="template-row-toggle" type="button" data-toggle-collapse aria-label="Toggle choices" aria-expanded="true">▲</button>') +
        '<input class="add-item-input spec-name-input' + (!isLeaf ? ' is-calculated-stock' : '') + '" data-option-input type="text" placeholder="Choice Name" value="' + escapeHtml(value) + '">' +
        '<div class="template-input-field template-stock-field"><span class="template-field-label" data-stock-label>' + (isLeaf ? 'Current Stock' : 'Total') + '</span><input class="add-item-input stock-input' + (!isLeaf ? ' is-calculated-stock' : '') + '" data-option-stock-input type="number" min="0" placeholder="' + (isLeaf ? 'Current Stock' : 'Total') + '" value="' + escapeHtml(stock) + '"' + (!isLeaf ? ' readonly' : '') + '></div>' +
      '</div>' +
      '<div class="template-option-row__actions">' +
        '<div class="template-option-row__inline-actions">' +
          '<button class="template-sub-spec-btn" type="button" data-add-sub-spec title="Add Sub-specification (e.g., Sizes)" aria-label="Add Sub-specification (e.g., Sizes)">+</button>' +
          '<button class="attribute-remove-btn" type="button" data-remove-option title="Delete this specification" aria-label="Remove choice">&times;</button>' +
        '</div>' +
        (isLeaf ? '<div class="manage-stock-cluster">' +
          '<div class="template-input-field manage-multiplier-field"><span class="template-field-label">Qty</span><input class="manage-stock-input" data-adjust-input type="number" min="0" value="1"></div>' +
          '<button class="stock-math-btn" type="button" data-adjust-action="plus" title="Increase Stock">+</button>' +
          '<button class="stock-math-btn" type="button" data-adjust-action="minus" title="Decrease Stock">−</button>' +
          '<button class="stock-set-btn" type="button" data-adjust-action="set" title="Confirm/Save local changes for this row.">✓</button>' +
        '</div>' : '') +
      '</div>' +
      '<div class="template-option-row__children" data-option-children>' +
        nestedSpecs.map(function (spec) {
          return specFieldMarkup(spec.label || '', spec.options || [], (depth || 0) + 1);
        }).join('') +
      '</div>' +
      '</div>';
  }

  function insertChoiceRow(specRow, optionData, depth) {
    if (!specRow) return;
    var optionsContainer = specRow.querySelector('[data-spec-options]');
    if (!optionsContainer) return;
    var rowsContainer = optionsContainer.querySelector('[data-spec-rows]');
    var markup = optionRowMarkup(optionData || { value: '', quantity: 0, currentStock: 0, specifications: [] }, depth);
    if (rowsContainer) {
      rowsContainer.insertAdjacentHTML('beforeend', markup);
      return;
    }
    optionsContainer.insertAdjacentHTML('beforeend', markup);
  }

  function handleAddChoice(specRow) {
    if (!specRow) return;
    var depth = Number(specRow.getAttribute('data-spec-depth') || 0);
    insertChoiceRow(specRow, { value: '', quantity: 0, currentStock: 0, specifications: [] }, depth);
    calculateTotals();
  }

  function renderCategoryOptions(rows, selectedName) {
    var defaultOption = '<option value="">Select a category</option>';
    catInput.innerHTML = defaultOption + rows.map(function (row) {
      var name = String(row.name || '').trim();
      var selected = selectedName && name.toLowerCase() === String(selectedName).trim().toLowerCase() ? ' selected' : '';
      return '<option value="' + escapeHtml(name) + '"' + selected + '>' + escapeHtml(name) + '</option>';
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

    var currentStock = Number.isFinite(quantity) ? Math.max(0, quantity) : 0;
    return {
      value: value,
      quantity: currentStock,
      currentStock: currentStock,
      specifications: specifications,
    };
  }

  function getTotalStockInput() {
    return document.getElementById('totalStock') || document.getElementById('item-total-stock');
  }

  function checkFormValidity() {
    if (!submitButton) return;
    var itemName = String((document.getElementById('nameInput') && document.getElementById('nameInput').value) || '').trim();
    var description = String((document.getElementById('descInput') && document.getElementById('descInput').value) || '').trim();
    var categoryValue = String((catInput && catInput.value) || '').trim();
    var totalQuantity = calculateTotals();
    var isValid = !!(itemName && description && categoryValue && totalQuantity > 0);
    submitButton.disabled = !isValid;
    if (isValid) {
      submitButton.removeAttribute('disabled');
    } else {
      submitButton.setAttribute('disabled', 'disabled');
    }
  }

  var updateSubmitState = checkFormValidity;

  function parseStockInput(input) {
    var raw = input && input.value;
    var n = Number(raw);
    if (!Number.isFinite(n) || isNaN(n)) n = 0;
    n = Math.floor(n);
    return Math.max(0, n);
  }

  function getDirectChildElement(container, selector) {
    if (!container) return null;
    return Array.prototype.slice.call(container.children).filter(function (child) {
      return child && child.matches && child.matches(selector);
    })[0] || null;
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
    stockInput.classList.toggle('readonly-input', !!calculated);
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
          '<button class="stock-math-btn" type="button" data-adjust-action="plus" title="Increase Stock">+</button>' +
          '<button class="stock-math-btn" type="button" data-adjust-action="minus" title="Decrease Stock">−</button>' +
          '<button class="stock-set-btn" type="button" data-adjust-action="set" title="Confirm/Save local changes for this row.">✓</button>';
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

  function updateOptionRowStock(row) {
    var stockInput = row.querySelector('[data-option-stock-input]');
    var childrenContainer = row.querySelector('[data-option-children]');
    var nestedSpecRows = childrenContainer ? Array.prototype.slice.call(childrenContainer.children).filter(function (child) {
      return child && child.hasAttribute && child.hasAttribute('data-spec-row');
    }) : [];

    if (nestedSpecRows.length) {
      var total = nestedSpecRows.reduce(function (sum, specRow) {
        return sum + updateSpecBlockStock(specRow);
      }, 0);
      if (stockInput) stockInput.value = String(total);
      setCalculatedStockState(stockInput, true);
      return total;
    }

    setCalculatedStockState(stockInput, false);
    return parseStockInput(stockInput);
  }

  function updateSpecBlockStock(block) {
    var optionsHost = getOptionsHostFromSpecBlock(block);
    var optionRows = optionsHost ? Array.prototype.slice.call(optionsHost.children).filter(function (child) {
      return child && child.hasAttribute && child.hasAttribute('data-option-row');
    }) : [];
    var total = optionRows.reduce(function (sum, row) {
      return sum + updateOptionRowStock(row);
    }, 0);
    var categoryStockInput = block.querySelector('[data-category-stock]');
    if (categoryStockInput) categoryStockInput.value = String(Number(total) || 0);
    return total;
  }

  function syncSpecRowSubtotal(specRow) {
    if (!specRow) return 0;

    var optionsHost = getOptionsHostFromSpecBlock(specRow);
    var optionRows = optionsHost ? getDirectChildRows(optionsHost, '[data-option-row]', 'data-option-row') : [];
    var total = 0;

    optionRows.forEach(function (row) {
      if (!row) return;
      var stockInput = row.querySelector('[data-option-stock-input]');
      var childrenContainer = row.querySelector('[data-option-children]');
      var nestedSpecRows = getDirectChildRows(childrenContainer, '[data-spec-row]', 'data-spec-row');

      if (nestedSpecRows.length) {
        var nestedTotal = 0;
        nestedSpecRows.forEach(function (nestedSpecRow) {
          nestedTotal += syncSpecRowSubtotal(nestedSpecRow);
        });
        if (stockInput) stockInput.value = String(nestedTotal);
        setCalculatedStockState(stockInput, true);
        total += nestedTotal;
        return;
      }

      setCalculatedStockState(stockInput, false);
      total += parseStockInput(stockInput);
    });

    var categoryStockInput = specRow.querySelector('[data-category-stock]');
    if (categoryStockInput) categoryStockInput.value = String(total);
    return total;
  }

  function syncAncestorSpecSubtotalsFromInput(input) {
    var specRow = input ? input.closest('[data-spec-row]') : null;
    var visited = [];

    while (specRow && visited.indexOf(specRow) === -1) {
      visited.push(specRow);
      syncSpecRowSubtotal(specRow);

      var parentOptionRow = specRow.parentElement ? specRow.parentElement.closest('[data-option-row]') : null;
      specRow = parentOptionRow && parentOptionRow.parentElement ? parentOptionRow.parentElement.closest('[data-spec-row]') : null;
    }
  }

  function refreshNestedStockTotals() {
    // Use the same bottom-up waterfall totals used by Manage Item.
    // This computes leaf-only stocks and writes category subtotals.
    calculateTotals();
  }

  function getLeafQuantity(row) {
    var stockInput = row && row.querySelector && row.querySelector('[data-option-stock-input]');
    return Number(parseStockInput(stockInput)) || 0;
  }

  function getDirectChildRows(container, selector, requiredAttr) {
    if (!container) return [];
    return Array.prototype.slice.call(container.children).filter(function (child) {
      return child && child.matches && child.matches(selector) && (!requiredAttr || child.hasAttribute(requiredAttr));
    });
  }

  function getOptionsHostFromSpecBlock(block) {
    if (!block) return null;
    var optionsContainer = block.querySelector('[data-spec-options]');
    if (!optionsContainer) return null;
    var rowsContainer = optionsContainer.querySelector('[data-spec-rows]');
    return rowsContainer || optionsContainer;
  }

  // Compute the total for a spec block by summing its immediate option values.
  // For each option row: if it has nested spec rows, the option's value is the
  // sum of those nested spec blocks (recursively). If it has no nested specs,
  // the option's value is the option's own stock input. This enforces a strict
  // parent->children aggregation chain and prevents double-counting.
  function computeBlockTotal(block) {
    if (!block) return 0;
    var optionsContainer = block.querySelector('[data-spec-options]');
    var options = getDirectChildRows(optionsContainer, '[data-option-row]', 'data-option-row');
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

    var categoryStockInput = block.querySelector('[data-category-stock]');
    if (categoryStockInput) categoryStockInput.value = String(blockTotal);
    return blockTotal;
  }

  function updateCategoryStockDisplay(block) {
    return Number(computeBlockTotal(block)) || 0;
  }

  function calculateTotals() {
    Array.prototype.slice.call(specList.children).forEach(function (block) {
      if (!block || !block.hasAttribute || !block.hasAttribute('data-spec-row')) return;
      syncSpecRowSubtotal(block);
    });
    var inputs = Array.prototype.slice.call(document.querySelectorAll('[data-option-stock-input]'));
    console.log('Found inputs:', inputs.length);
    var overall = Array.prototype.slice.call(specList.children).reduce(function (sum, block) {
      if (!block || !block.hasAttribute || !block.hasAttribute('data-spec-row')) return sum;
      var categoryStockInput = block.querySelector('[data-category-stock]');
      return sum + parseStockInput(categoryStockInput);
    }, 0);
    var totalInput = getTotalStockInput();
    if (totalInput) totalInput.value = String(overall);
    updateAllSpecEmptyStates();
    return overall;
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
    block.insertAdjacentHTML('afterend', specFieldMarkup(clone.label || '', clone.options || [], depth));
    calculateTotals();
  }

  function comboKey(combo, labels) {
    var keys = Array.isArray(labels) && labels.length ? labels.slice() : Object.keys(combo || {}).sort();
    return keys.map(function (label) { return label + '=' + String(combo[label] || ''); }).join('||');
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
    return Number(option.quantity || 0);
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
        var label = String(spec.label || '').trim();
        if (!label) return;
        var specType = 'dropdown';
        var options = Array.isArray(spec.options) ? spec.options : [];
        ensureRow(label, specType);

        options.forEach(function (option) {
          if (!option) return;
          var value = String(option.value || '').trim();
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
            quantity: Number(option.currentStock != null ? option.currentStock : option.quantity || option.stock || 0),
            currentStock: Number(option.currentStock != null ? option.currentStock : option.quantity || option.stock || 0),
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

  function attributesPayloadFromSpecs(specFields) {
    var nestedSpecs = Array.isArray(specFields) ? specFields.filter(Boolean) : [];
    return {
      tree: nestedSpecs,
      totalQuantity: sumSpecificationQuantity(nestedSpecs),
      legacy: buildSpecificationPayload(nestedSpecs),
    };
  }

  async function loadCategories(selectedName) {
    try {
      var rows = await window.GCECCApi.request('/categories');
      cachedCategories = rows;
      renderCategoryOptions(rows, selectedName);
    } catch (_err) {
      cachedCategories = [];
      renderCategoryOptions(cachedCategories, selectedName);
      msg.textContent = 'Could not load categories. Check your connection and try again.';
    }
  }

  function setAddItemDirty(nextValue) {
    addItemIsDirty = !!nextValue;
  }

  function promptDiscardChanges(targetHref, isLogout) {
    if (!window.showModal) return false;
    pendingLeaveTarget = {
      href: targetHref,
      isLogout: !!isLogout,
    };
    window.showModal({
      title: 'Discard Changes',
      message: 'You have unsaved changes on this page. Do you want to leave without saving?',
      confirmText: 'Leave',
      cancelText: 'Stay',
      tone: 'danger',
      onConfirm: function () {
        var target = pendingLeaveTarget;
        pendingLeaveTarget = null;
        setAddItemDirty(false);
        if (target && target.isLogout) {
          if (window.GCECCApi) window.GCECCApi.clearSession();
          window.location.replace('../index.html');
          return;
        }
        if (target && target.href) {
          window.location.replace(target.href);
        }
      },
    });
    return true;
  }

  function showQuickAddCategoryModal() {
    if (!quickAddCategoryModal) return;
    quickAddCategoryModal.classList.remove('is-hidden');
    quickAddCategoryModal.setAttribute('aria-hidden', 'false');
    if (quickAddCategoryInput) {
      quickAddCategoryInput.value = '';
      quickAddCategoryInput.focus();
    }
    if (quickAddCategoryDescInput) {
      quickAddCategoryDescInput.value = '';
    }
  }

  function hideQuickAddCategoryModal() {
    if (!quickAddCategoryModal) return;
    quickAddCategoryModal.classList.add('is-hidden');
    quickAddCategoryModal.setAttribute('aria-hidden', 'true');
  }

  function saveQuickAddCategory() {
    var trimmedName = String((quickAddCategoryInput && quickAddCategoryInput.value) || '').trim();
    if (!trimmedName) {
      if (window.showCustomAlert) {
        window.showCustomAlert('Category name is required.', { title: 'Add Category', confirmText: 'OK', tone: 'danger' });
      }
      return;
    }

    window.GCECCApi.request('/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: trimmedName,
        description: String((quickAddCategoryDescInput && quickAddCategoryDescInput.value) || '').trim(),
      }),
    }).then(function (created) {
      return loadCategories(created && created.name ? created.name : trimmedName);
    }).then(function () {
      catInput.value = trimmedName;
      msg.textContent = '';
      hideQuickAddCategoryModal();
    }).catch(function (err) {
      if (window.showCustomAlert) {
        window.showCustomAlert((err && err.message) ? err.message : 'Failed to create category', { title: 'Add Category', confirmText: 'OK', tone: 'danger' });
      }
    });
  }

  form.addEventListener('input', function (e) {
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) {
      setAddItemDirty(true);
      updateSubmitState();
    }
  });

  form.addEventListener('change', function (e) {
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) {
      setAddItemDirty(true);
      updateSubmitState();
    }
  });

  catInput.addEventListener('change', function () {
    msg.textContent = '';
    updateSubmitState();
  });

  if (quickAddCategoryBtn) {
    quickAddCategoryBtn.addEventListener('click', showQuickAddCategoryModal);
  }

  if (quickAddCategoryCancelBtn) {
    quickAddCategoryCancelBtn.addEventListener('click', hideQuickAddCategoryModal);
  }

  if (quickAddCategorySaveBtn) {
    quickAddCategorySaveBtn.addEventListener('click', saveQuickAddCategory);
  }

  if (quickAddCategoryModal) {
    quickAddCategoryModal.addEventListener('click', function (e) {
      if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-quick-add-close')) {
        hideQuickAddCategoryModal();
      }
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && quickAddCategoryModal && !quickAddCategoryModal.classList.contains('is-hidden')) {
      hideQuickAddCategoryModal();
    }
  });

  document.addEventListener('click', function (e) {
    if (!addItemIsDirty) return;
    var navTarget = e.target && e.target.closest ? e.target.closest('[data-logout], .nav-item') : null;
    if (!navTarget || !navTarget.closest || !navTarget.closest('.top-nav')) return;
    var href = String(navTarget.getAttribute('href') || '').trim();
    var isLogout = !!navTarget.hasAttribute('data-logout');
    if (!href && !isLogout) return;
    e.preventDefault();
    e.stopPropagation();
    promptDiscardChanges(href, isLogout);
  }, true);

  addSpecBtn.addEventListener('click', function () {
    specList.insertAdjacentHTML('beforeend', specFieldMarkup('', [], 0));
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
      row.classList.add('row-updated');
      setTimeout(function () { row.classList.remove('row-updated'); }, 900);
      calculateTotals();
      return;
    }

    var addOpt = e.target.closest('[data-add-option]');
    if (addOpt) {
      var specRow = addOpt.closest('[data-spec-row]');
      handleAddChoice(specRow);
      return;
    }
    var bulkAdd = e.target.closest('[data-bulk-add]');
    if (bulkAdd) {
      var bulkSpecRow = bulkAdd.closest('[data-spec-row]');
      var bulkOptions = bulkSpecRow ? bulkSpecRow.querySelector('[data-spec-options]') : null;
      var bulkInput = bulkSpecRow ? bulkSpecRow.querySelector('[data-bulk-values]') : null;
      var bulkDepth = Number(bulkSpecRow && bulkSpecRow.getAttribute('data-spec-depth') || 0);
      var values = bulkInput ? String(bulkInput.value || '').split(',').map(function (v) { return v.trim(); }).filter(Boolean) : [];
      if (!values.length) {
        msg.textContent = 'Enter comma-separated values to bulk add.';
        return;
      }
      values.forEach(function (value) {
        if (!bulkSpecRow) return;
        insertChoiceRow(bulkSpecRow, { value: value, quantity: 0, currentStock: 0, specifications: [] }, bulkDepth);
      });
      if (bulkInput) bulkInput.value = '';
      calculateTotals();
      return;
    }
    var addSubSpec = e.target.closest('[data-add-sub-spec]');
    if (addSubSpec) {
      var choiceRow = addSubSpec.closest('[data-option-row]');
      var childrenContainer = choiceRow ? choiceRow.querySelector('[data-option-children]') : null;
      if (childrenContainer) {
        var nextDepth = Number(choiceRow.getAttribute('data-option-depth') || 0) + 1;
        childrenContainer.insertAdjacentHTML('beforeend', specFieldMarkup('', [''], nextDepth));
        refreshNestedStockTotals();
      }
      return;
    }
    var removeOpt = e.target.closest('[data-remove-option]');
    if (removeOpt) {
      var row = removeOpt.closest('[data-option-row]');
      if (row) row.remove();
      refreshNestedStockTotals();
      return;
    }
    var removeSpec = e.target.closest('[data-remove-spec]');
    if (removeSpec) {
      var spec = removeSpec.closest('[data-spec-row]');
      if (spec) spec.remove();
      refreshNestedStockTotals();
    }
  });

  specList.addEventListener('input', function (e) {
    if (!e.target || !e.target.closest('input, textarea, select')) return;
    if (e.target.closest('[data-adjust-input]')) {
      handleQuantityChange(e.target.closest('[data-option-row]'));
    }
    if (e.target.closest('[data-option-stock-input]')) {
      syncAncestorSpecSubtotalsFromInput(e.target);
    }
    calculateTotals();
    checkFormValidity();
  });

  specList.addEventListener('change', function (e) {
    if (e.target.closest('[data-option-stock-input], [data-option-input], [data-spec-label], [data-adjust-input]')) {
      if (e.target.closest('[data-adjust-input]')) {
        handleQuantityChange(e.target.closest('[data-option-row]'));
      }
      if (e.target.closest('[data-option-stock-input]')) {
        syncAncestorSpecSubtotalsFromInput(e.target);
      }
      calculateTotals();
      checkFormValidity();
    }
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var response = null;
    var responseData = {};
    try {
      msg.textContent = '';
      var itemName = document.getElementById('nameInput').value.trim();
      if (!itemName) {
        msg.textContent = 'Please enter a name for this item.';
        return;
      }
      var category = catInput.value.trim();
      if (!category) {
        msg.textContent = 'Please choose or type a category.';
        return;
      }
      var matchingCategory = cachedCategories.find(function (row) {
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
      if (totalQuantity <= 0) {
        msg.textContent = 'Please add at least one size or variant.';
        return;
      }

      var formData = {
        name: itemName,
        description: document.getElementById('descInput').value.trim(),
        category: category,
        categoryId: matchingCategory._id,
        quantity: totalQuantity,
        currentStock: totalQuantity,
        lowStockThreshold: 10,
        item_specs: {
          tree: itemSpecs.tree,
          parameters: itemSpecs.parameters,
          values: itemSpecs.valuesMap,
          combinations: itemSpecs.combinations,
          specifications: itemSpecs.tree,
          defaultQuantity: itemSpecs.defaultQuantity,
          totalQuantity: itemSpecs.totalQuantity,
        },
      };
      console.log('DEBUG: Sending this data to server:', JSON.stringify(formData));

      // Use shared API helper to match GCCAS patterns and surface server messages
      try {
        await window.GCECCApi.request('/inventory', {
          method: 'POST',
          body: JSON.stringify(formData),
        });
      } catch (reqErr) {
        // rethrow so outer catch handles alert and msg
        throw reqErr;
      }

      window.location.replace('inventory.html');
    } catch (error) {
      console.error('Full Error Object:', error);
      var serverMessage = (error && error.message) || (responseData && responseData.message) || (responseData && responseData.error) || (responseData && responseData.details) || 'The database rejected the item payload.';
      if (window.showCustomAlert) {
        window.showCustomAlert(serverMessage || 'Please add at least one size or variant.', {
          title: 'Add Item Failed',
          confirmText: 'OK',
          tone: 'danger',
        });
      }
      msg.textContent = serverMessage || 'Please add at least one size or variant.';
    }
  });

  loadCategories().then(function () {
    specList.insertAdjacentHTML('beforeend', specFieldMarkup('', [''], 0));
    calculateTotals();
    setAddItemDirty(false);
    checkFormValidity();
  });
})();
