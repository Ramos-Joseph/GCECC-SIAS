(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var state = {
    items: [],
    categories: [],
    viewMode: 'all',
    activeCategory: '',
    activeCategoryManageId: '',
    stockMetrics: {}, // maps itemId to { suggestedStock, lowStockThreshold, status }
  };

  var listEl = document.getElementById('inventory-items-grid');
  var totalEl = document.getElementById('inv-total-items');
  var lowEl = document.getElementById('inv-low-alerts');
  var allBtn = document.getElementById('inv-tab-all');
  var filteredBtn = document.getElementById('inv-tab-filtered');
  var chipRow = document.getElementById('category-pills-container');
  var filterControls = document.querySelector('.inventory-filter-controls');
  var manageSelectedBtn = document.getElementById('manage-selected-category');
  var fab = document.getElementById('inventory-fab');
  var fabPod = document.querySelector('.inventory-fab-pod');
  var intakeModal = document.getElementById('inventory-intake-modal');

  if (!listEl || !totalEl || !lowEl || !allBtn || !filteredBtn || !chipRow || !filterControls || !manageSelectedBtn) {
    return;
  }

  function hydrateSelectionState() {
    if (!window.GCECCSelection) return;
    var saved = window.GCECCSelection.get();
    if (saved && typeof saved === 'object') {
      state.viewMode = saved.inventoryViewMode === 'filtered' ? 'filtered' : state.viewMode;
      state.activeCategory = String(saved.selectedCategoryName || '').trim();
      state.activeCategoryManageId = String(saved.selectedCategoryId || '').trim();
    }
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toggleFabVisibility(hidden) {
    fab.classList.toggle('is-hidden', !!hidden);
    if (fabPod) fabPod.classList.toggle('is-hidden', !!hidden);
  }

  function getThreshold(item) {
    var t = Number(item.lowStockThreshold);
    if (isNaN(t) || t < 0) return 10;
    return t;
  }

  function getAvailableStock(item) {
    // Trust the reconciled currentStock returned by the backend.
    if (item && item.currentStock != null && Number(item.currentStock) >= 0) {
      return Math.max(0, Number(item.currentStock));
    }
    return 0;
  }

  function statusOf(item) {
    var qty = getAvailableStock(item);
    var itemId = String(item._id || '');
    var metrics = state.stockMetrics[itemId];
    var thresh = metrics ? metrics.lowStockThreshold : getThreshold(item);
    if (qty <= 0) return 'nostock';
    if (qty < thresh) return 'lowstock';
    return 'instock';
  }

  function statusLabel(status) {
    if (status === 'instock') return 'IN STOCK';
    if (status === 'lowstock') return 'LOW STOCK';
    return 'NO STOCK';
  }

  function stockLabel(item) {
    var qty = getAvailableStock(item);
    var category = String(item.category || '').trim().toLowerCase();
    if (category === 'uniform') return qty + ' sets available';
    return qty + ' pcs available';
  }

  function stockMetricsTooltip(metrics) {
    if (!metrics) return '';
    var recent = Number(metrics.totalSoldLast30Days || 0);
    var seasonal = Number(metrics.totalSoldLastYearSameMonth || 0);
    var suggested = Number(metrics.suggestedStock || 0);
    return 'Recent (30d): ' + recent + ' | Last Year (Same Month): ' + seasonal + ' | Suggested: ' + suggested;
  }



  function renderOverview() {
    var uniqueIds = new Set(
      state.items.map(function (i) { return String(i._id || ''); }).filter(Boolean)
    );
    var total = uniqueIds.size;
    var low = state.items.filter(function (i) { return statusOf(i) === 'lowstock'; }).length;
    totalEl.textContent = 'Total Items: ' + total;
    lowEl.textContent = 'Low Stock Alerts: ' + low + ' items at or below their threshold';
  }

  function normalizeCategoryName(value) {
    var name = String(value || '').trim();
    return name || 'Uncategorized';
  }

  function isCatchAllCategory(name) {
    var normalized = String(name || '').trim().toLowerCase();
    return normalized === 'all' || normalized === 'general';
  }

  function categoryList() {
    var set = {};
    state.categories.forEach(function (category) {
      var catName = normalizeCategoryName(category.name);
      if (!isCatchAllCategory(catName)) set[catName] = true;
    });
    state.items.forEach(function (item) {
      var name = normalizeCategoryName(item.category);
      if (!isCatchAllCategory(name)) set[name] = true;
    });
    return Object.keys(set).sort();
  }

  function syncCategorySelection() {
    var fromDom = '';
    if (state.viewMode === 'filtered') {
      var activeChip = chipRow.querySelector('.category-chip.is-active');
      if (activeChip) {
        fromDom = String(activeChip.getAttribute('data-category-id') || '').trim();
      }
    }
    if (state.viewMode === 'filtered' && state.activeCategory) {
      if (fromDom) {
        state.activeCategoryManageId = fromDom;
      } else {
        var cat = state.categories.find(function (row) {
          return normalizeCategoryName(row.name) === state.activeCategory;
        });
        state.activeCategoryManageId = cat ? String(cat._id || '') : '';
      }
    } else {
      state.activeCategoryManageId = '';
    }
    if (window.GCECCSelection) {
      window.GCECCSelection.set({
        selectedCategoryName: state.activeCategory || '',
        selectedCategoryId: state.activeCategoryManageId || '',
        inventoryViewMode: state.viewMode,
      });
    }
    var canManage = state.viewMode === 'filtered' && !!state.activeCategoryManageId;
    manageSelectedBtn.disabled = !canManage;
    manageSelectedBtn.classList.toggle('is-disabled', !canManage);
    manageSelectedBtn.setAttribute('aria-disabled', String(!canManage));
    manageSelectedBtn.setAttribute('data-category-id', state.activeCategoryManageId || '');
  }

  function renderCategories() {
    chipRow.innerHTML = '';
    var categories = categoryList();
    if (!categories.length) {
      if (state.viewMode === 'filtered') {
        chipRow.innerHTML = '<p class="inventory-empty-chips">No categories created yet.</p>';
      }
      state.activeCategory = '';
      state.activeCategoryManageId = '';
      filterControls.classList.toggle('is-hidden', state.viewMode !== 'filtered');
      syncCategorySelection();
      return;
    }
    if (state.viewMode === 'filtered' && state.activeCategory && categories.indexOf(state.activeCategory) === -1) {
      state.activeCategory = categories[0] || '';
    }
    if (state.viewMode === 'filtered' && !state.activeCategory && categories.length) {
      state.activeCategory = categories[0];
    }
    var categoryIdByName = {};
    state.categories.forEach(function (category) {
      var normalized = normalizeCategoryName(category.name);
      categoryIdByName[normalized] = category._id;
    });
    chipRow.innerHTML = categories.map(function (cat) {
      var active = state.activeCategory === cat ? ' is-active' : '';
      var categoryId = categoryIdByName[cat] || '';
      return '<button type="button" class="category-chip' + active + '" data-category="' + escapeHtml(cat) + '" data-category-id="' + escapeHtml(categoryId) + '">' + escapeHtml(cat) + '</button>';
    }).join('');
    filterControls.classList.toggle('is-hidden', state.viewMode !== 'filtered');
    syncCategorySelection();
  }

  function resolveCategoryIdForItem(item) {
    if (item.categoryId) return String(item.categoryId);
    var cat = state.categories.find(function (row) {
      return normalizeCategoryName(row.name) === normalizeCategoryName(item.category);
    });
    return cat ? String(cat._id || '') : '';
  }

  function itemMatchesSelectedCategory(item) {
    if (state.viewMode !== 'filtered' || !state.activeCategory) return true;
    if (state.activeCategoryManageId) {
      if (item.categoryId && String(item.categoryId) === state.activeCategoryManageId) return true;
      var cat = state.categories.find(function (c) {
        return String(c._id) === state.activeCategoryManageId;
      });
      if (cat) {
        return normalizeCategoryName(item.category) === normalizeCategoryName(cat.name);
      }
      return false;
    }
    return normalizeCategoryName(item.category) === state.activeCategory;
  }

  function visibleItems() {
    if (state.viewMode === 'filtered' && state.activeCategory) {
      return state.items.filter(itemMatchesSelectedCategory);
    }
    return state.items.slice();
  }

  function card(item) {
    var status = statusOf(item);
    var categoryName = normalizeCategoryName(item.category);
    var categoryIdAttr = resolveCategoryIdForItem(item);
    var detailHref = 'manageItem.html?id=' + encodeURIComponent(String(item._id || ''));
    var itemId = String(item._id || '');
    var metrics = state.stockMetrics[itemId];
    var stockTooltip = stockMetricsTooltip(metrics);
    var suggestedStockDisplay = metrics ? '<p class="inventory-suggested-stock">Suggested stock for this month: <strong>' + metrics.suggestedStock + '</strong></p>' : '';
    var stockTextClass = 'inventory-stock-text' + (metrics ? ' inventory-stock-text--has-tooltip' : '');
    return '<article class="inventory-item-card" data-item-id="' + escapeHtml(String(item._id || '')) + '" data-category="' + escapeHtml(categoryName) + '" data-category-id="' + escapeHtml(categoryIdAttr) + '">' +
      '<div class="inventory-item-head">' +
      '<div><h3 class="inventory-item-title">' + (item.name || '-') + '</h3><p class="inventory-item-category">' + (item.category || '-') + '</p></div>' +
      '<button type="button" class="inventory-menu-dot" data-edit-item="' + item._id + '" aria-label="Edit item">&#8942;</button>' +
      '</div>' +
      '<div class="inventory-item-mid">' +
      suggestedStockDisplay +
      '<p class="' + stockTextClass + '"' + (stockTooltip ? ' title="' + escapeHtml(stockTooltip) + '"' : '') + '>' + stockLabel(item) + '</p>' +
      '<span class="inventory-status-pill ' + status + '">' + statusLabel(status) + '</span>' +
      '</div>' +
      '<div class="inventory-item-foot"><a class="inventory-view-btn" href="' + detailHref + '">View Details</a></div>' +
      '</article>';
  }

  function renderInventory() {
    listEl.innerHTML = '';
    var rows = visibleItems();
    if (!state.items.length) {
      listEl.innerHTML = '<p class="inventory-empty">No items found. Click the (+) button to add your first product.</p>';
      return;
    }
    if (!rows.length && state.viewMode === 'all') {
      return;
    }
    if (state.viewMode === 'filtered') {
      var grouped = {};
      var namesToRender = state.activeCategory ? [state.activeCategory] : categoryList();
      namesToRender.forEach(function (name) {
        grouped[name] = [];
      });
      rows.forEach(function (item) {
        var category = normalizeCategoryName(item.category);
        if (isCatchAllCategory(category)) return;
        if (!grouped[category]) grouped[category] = [];
        grouped[category].push(item);
      });
      var names = Object.keys(grouped).sort();
      if (!names.length) {
        return;
      }
      listEl.innerHTML = names.map(function (name) {
        var cards = grouped[name].length
          ? grouped[name].map(card).join('')
          : '<p class="inventory-empty">No items in this category yet.</p>';
        return '<section class="inventory-category-group" data-category-group="' + name + '"><div class="inventory-item-head"><h3 class="inventory-category-group__title">' + name + '</h3></div><div class="inventory-category-group__cards">' + cards + '</div></section>';
      }).join('');
      return;
    }
    listEl.innerHTML = rows.map(card).join('');
  }

  function render() {
    allBtn.classList.toggle('is-active', state.viewMode === 'all');
    filteredBtn.classList.toggle('is-active', state.viewMode === 'filtered');
    allBtn.setAttribute('aria-selected', String(state.viewMode === 'all'));
    filteredBtn.setAttribute('aria-selected', String(state.viewMode === 'filtered'));
    renderOverview();
    renderCategories();
    renderInventory();
  }

  async function loadCategories() {
    chipRow.innerHTML = '';
    try {
      var rows = await window.GCECCApi.request('/categories').catch(function () { return []; });
      state.categories = Array.isArray(rows) ? rows : [];
    } catch (_err) {
      state.categories = [];
    }
  }

  async function loadStockMetrics() {
    state.stockMetrics = {};
    if (!Array.isArray(state.items)) return;
    await Promise.all(state.items.map(function (item) {
      var itemId = String(item._id || '');
      if (!itemId) return Promise.resolve();
      return window.GCECCApi.request('/inventory/' + itemId + '/stock-metrics')
        .then(function (metrics) {
          if (metrics && typeof metrics === 'object') {
            state.stockMetrics[itemId] = metrics;
          }
        })
        .catch(function () {
          // silently ignore errors for individual items
        });
    }));
  }

  async function refreshStockMetrics() {
    await loadStockMetrics();
    render();
  }

  function handleInventoryUpdated() {
    refreshStockMetrics().catch(function () {});
  }

  async function loadInventory() {
    chipRow.innerHTML = '';
    listEl.innerHTML = '';
    totalEl.textContent = 'Total Items: 0';
    lowEl.textContent = 'Low Stock Alerts: 0 items at or below their threshold';
    
    // Force cache bust if refresh parameter is present
    var urlParams = new URLSearchParams(window.location.search);
    var shouldRefresh = urlParams.has('refresh') && urlParams.get('refresh') === 'true';
    if (shouldRefresh) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    
    try {
      await loadCategories();
      var rows = await window.GCECCApi.request('/inventory');
      state.items = Array.isArray(rows)
        ? rows.slice().sort(function (a, b) {
          return String(a.name || '').localeCompare(String(b.name || ''));
        })
        : [];
      await loadStockMetrics();
      render();
    } catch (err) {
      state.items = [];
      state.categories = [];
      state.stockMetrics = {};
      chipRow.innerHTML = '';
      totalEl.textContent = 'Total Items: 0';
      lowEl.textContent = 'Low Stock Alerts: 0 items at or below their threshold';
      listEl.innerHTML = '<p class="inventory-empty">' + escapeHtml(err.message || 'We could not load your inventory right now.') + '</p>';
    }
  }

  async function syncInventory() {
    syncBtn.disabled = true;
    var originalLabel = syncBtn.textContent;
    syncBtn.textContent = 'Syncing...';
    try {
      await window.GCECCApi.request('/inventory/recalculate-stock', { method: 'POST' });
      await loadInventory();
    } catch (err) {
      console.error('[Inventory Sync] Failed:', err);
      alert(err.message || 'Failed to sync inventory');
    } finally {
      syncBtn.textContent = originalLabel;
      syncBtn.disabled = false;
    }
  }


  window.addEventListener('inventory-updated', handleInventoryUpdated);

  window.addEventListener('storage', function (e) {
    if (e.key !== 'inventory-updated' || !e.newValue) return;
    handleInventoryUpdated();
  });

  if (window.BroadcastChannel) {
    var inventoryUpdatedChannel = new BroadcastChannel('inventory-updated');
    inventoryUpdatedChannel.onmessage = function (event) {
      if (!event || !event.data || event.data.type !== 'inventory-updated') return;
      window.dispatchEvent(new CustomEvent('inventory-updated', { detail: event.data.detail || null }));
    };
    window.addEventListener('beforeunload', function () {
      inventoryUpdatedChannel.close();
    });
  }

  window.addEventListener('pageshow', function (e) {
    if (e.persisted) {
      handleInventoryUpdated();
    }
  });
  allBtn.addEventListener('click', function () {
    state.viewMode = 'all';
    render();
  });

  filteredBtn.addEventListener('click', function () {
    state.viewMode = 'filtered';
    if (!state.activeCategory) {
      var categories = categoryList();
      state.activeCategory = categories[0] || '';
    }
    render();
  });

  chipRow.addEventListener('click', function (e) {
    var chip = e.target.closest('.category-chip[data-category]');
    if (!chip) return;
    state.viewMode = 'filtered';
    state.activeCategory = chip.getAttribute('data-category');
    render();
  });

  manageSelectedBtn.addEventListener('click', function () {
    var selectedCategoryID = state.activeCategoryManageId || manageSelectedBtn.getAttribute('data-category-id') || '';
    if (!selectedCategoryID) return;
    window.location.href = 'manageCategory.html?id=' + encodeURIComponent(selectedCategoryID);
  });

  listEl.addEventListener('click', function (e) {
    var itemBtn = e.target.closest('[data-edit-item]');
    if (itemBtn) {
      var itemId = itemBtn.getAttribute('data-edit-item');
      window.location.href = 'manageItem.html?id=' + encodeURIComponent(itemId);
      return;
    }
  });

  fab.addEventListener('click', function () {
    intakeModal.classList.remove('is-hidden');
    toggleFabVisibility(true);
  });

  intakeModal.addEventListener('click', function (e) {
    if (e.target.matches('[data-close-intake-modal]')) {
      intakeModal.classList.add('is-hidden');
      toggleFabVisibility(false);
    }
  });

  function boot() {
    hydrateSelectionState();
    syncInventory().then(function () {
      loadInventory();
    }).catch(function () {
      loadInventory();
    });
  }

  window.addEventListener('storage', function (e) {
    if (e.key !== 'gcecc:inventory-stock-metrics-refresh' || !e.newValue) return;
    refreshStockMetrics().catch(function () {});
  });

  window.addEventListener('gcecc:inventory-stock-metrics-refresh', function () {
    refreshStockMetrics().catch(function () {});
  });

  window.addEventListener('pageshow', function (e) {
    if (e.persisted) {
      refreshStockMetrics().catch(function () {});
    }
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
