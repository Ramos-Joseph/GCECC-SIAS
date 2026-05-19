const express = require('express');
const InventoryItem = require('../models/InventoryItem');
const Appointment = require('../models/Appointment');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function parseItemSpecs(source) {
  if (!source) return [];
  if (Array.isArray(source)) return source;
  if (typeof source === 'object') {
    if (Array.isArray(source.tree)) return source.tree;
    if (Array.isArray(source.specifications)) return source.specifications;
    if (Array.isArray(source.options)) return [source];
    return [];
  }
  if (typeof source === 'string') {
    try {
      return parseItemSpecs(JSON.parse(source));
    } catch (err) {
      throw new Error('item_specs must be valid JSON');
    }
  }
  throw new Error('item_specs must be a JSON array');
}

function isFlatLeafSpecArray(specs) {
  return Array.isArray(specs) && specs.length > 0 && specs.every((spec) => {
    if (!spec || typeof spec !== 'object') return false;
    const hasName = String(spec.name || spec.value || '').trim().length > 0;
    const hasNested = Array.isArray(spec.options) || Array.isArray(spec.specifications);
    return hasName && !hasNested;
  });
}

function wrapFlatLeafSpecs(specs) {
  return [{
    label: 'Specifications',
    type: 'dropdown',
    selectionType: 'Dropdown',
    options: specs.map((spec) => ({
      value: String(spec.name || spec.value || '').trim(),
      currentStock: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      stock: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      quantity: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      specifications: [],
    })).filter((option) => option.value),
  }];
}

function normalizeSpecNode(node) {
  if (!node || typeof node !== 'object') return null;
  const label = String(node.label || node.name || '').trim();
  const type = String(node.type || 'custom').trim() || 'custom';
  const selectionType = String(node.selectionType || 'Dropdown').trim() || 'Dropdown';
  const options = Array.isArray(node.options) ? node.options : [];
  const normalizedOptions = options
    .map((option) => {
      if (!option || typeof option !== 'object') return null;
      const value = String(option.value || option.name || '').trim();
      if (!value) return null;
      const specifications = Array.isArray(option.specifications)
        ? option.specifications.map(normalizeSpecNode).filter(Boolean)
        : [];
      const currentStock = Number(option.currentStock != null ? option.currentStock : option.stock != null ? option.stock : option.quantity || 0);
      return {
        value,
        currentStock: Math.max(0, currentStock),
        stock: Math.max(0, currentStock),
        quantity: Math.max(0, currentStock),
        specifications,
      };
    })
    .filter(Boolean);
  if (!label || !normalizedOptions.length) return null;
  return {
    label,
    type,
    selectionType,
    options: normalizedOptions,
  };
}

function stripLegacyStockFields(node) {
  if (!node || typeof node !== 'object') return node;
  delete node.totalStock;
  delete node.totalAvailable;
  delete node.stock;
  if (Array.isArray(node.options)) {
    node.options.forEach(stripLegacyStockFields);
  }
  if (Array.isArray(node.specifications)) {
    node.specifications.forEach(stripLegacyStockFields);
  }
  return node;
}

function getLeafStockValue(option) {
  if (!option || typeof option !== 'object') return 0;
  if (Array.isArray(option.specifications) && option.specifications.length) {
    return calculateSpecStock(option.specifications);
  }
  return Math.max(0, Number(option.currentStock != null ? option.currentStock : option.stock != null ? option.stock : option.quantity || 0));
}

function calculateSpecStock(specs) {
  if (!Array.isArray(specs) || !specs.length) return 0;

  return specs.reduce((total, spec) => {
    if (!spec || !Array.isArray(spec.options) || !spec.options.length) return total;
    return total + spec.options.reduce((optionTotal, option) => optionTotal + getLeafStockValue(option), 0);
  }, 0);
}

function resolveItemCurrentStock(item) {
  if (!item) return 0;
  const specs = Array.isArray(item.specifications) && item.specifications.length
    ? item.specifications
    : (item.attributes && Array.isArray(item.attributes.tree) && item.attributes.tree.length
      ? item.attributes.tree
      : (item.attributes && Array.isArray(item.attributes.specifications) && item.attributes.specifications.length
        ? item.attributes.specifications
        : []));

  if (specs.length) {
    return Math.max(0, Number(calculateSpecStock(specs) || 0));
  }

  return Math.max(0, Number(item.currentStock || 0));
}

function normalizeIncomingSpecStockFields(specs) {
  if (!Array.isArray(specs)) return [];
  return specs.map(function (spec) {
    if (!spec || typeof spec !== 'object') return spec;
    var normalized = Object.assign({}, spec);
    if (Array.isArray(normalized.options)) {
      normalized.options = normalizeIncomingSpecStockFields(normalized.options);
    }
    var stockValue = Number(normalized.currentStock != null ? normalized.currentStock : normalized.stock != null ? normalized.stock : normalized.quantity || 0);
    if (!Array.isArray(normalized.options) || !normalized.options.length) {
      normalized.currentStock = Math.max(0, stockValue);
      normalized.stock = Math.max(0, stockValue);
      normalized.quantity = Math.max(0, stockValue);
    }
    return normalized;
  });
}

function normalizeInventoryRow(row) {
  const normalized = Object.assign({}, row);
  const sourceSpecs = Array.isArray(normalized.specifications) && normalized.specifications.length
    ? normalized.specifications
    : (normalized.attributes && Array.isArray(normalized.attributes.tree) && normalized.attributes.tree.length
      ? normalized.attributes.tree
      : (normalized.attributes && Array.isArray(normalized.attributes.specifications) && normalized.attributes.specifications.length
        ? normalized.attributes.specifications
        : []));
  const specStock = Array.isArray(normalized.specifications) && normalized.specifications.length
    ? calculateSpecStock(normalized.specifications)
    : null;
  const resolvedStock = Math.max(0, Number(specStock != null ? specStock : (normalized.currentStock || 0)));

  normalized.currentStock = resolvedStock;
  normalized.specifications = sourceSpecs.map((spec) => stripLegacyStockFields(Object.assign({}, spec)));
  delete normalized.quantity;
  delete normalized.totalStock;
  delete normalized.totalAvailable;
  delete normalized.stock;
  return normalized;
}

function getStockStatus(currentStock, lowStockThreshold) {
  const stock = Math.max(0, Number(currentStock || 0));
  const threshold = Math.max(0, Number(lowStockThreshold || 0));
  if (stock <= 0) return 'nostock';
  if (stock <= threshold) return 'lowstock';
  return 'instock';
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function getSelectedLeafPath(specs, selections) {
  const nodes = Array.isArray(specs) ? specs : [];
  const path = [];

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return null;

    for (let i = 0; i < specArray.length; i++) {
      const spec = specArray[i];
      const label = String(spec && (spec.label || spec.specLabel || '')).trim();
      if (!label) continue;

      const selectedValue = selections && selections[label];
      if (!selectedValue) continue;

      const options = Array.isArray(spec.options) ? spec.options : [];
      for (let j = 0; j < options.length; j++) {
        const option = options[j];
        if (normalizeText(option && option.value) !== normalizeText(selectedValue)) continue;

        path.push({ label: label, value: option.value, option: option });

        if (Array.isArray(option.specifications) && option.specifications.length) {
          const nested = traverse(option.specifications);
          if (nested) return nested;
          path.pop();
          continue;
        }

        return path.slice();
      }
    }

    return null;
  }

  return traverse(nodes);
}

function normalizeSelectedSpecsFromLeafPath(leafPath) {
  const selectedSpecs = {};
  (Array.isArray(leafPath) ? leafPath : []).forEach(function (entry) {
    if (!entry || !entry.label) return;
    selectedSpecs[String(entry.label).trim()] = String(entry.value || '').trim();
  });
  return selectedSpecs;
}

function specPathMatchesSelectedSpecs(leafPath, appointmentSpecs) {
  const targetSpecs = normalizeSelectedSpecsFromLeafPath(leafPath);
  const selectedSpecs = appointmentSpecs && typeof appointmentSpecs === 'object' ? appointmentSpecs : {};
  const targetKeys = Object.keys(targetSpecs);
  const selectedKeys = Object.keys(selectedSpecs).filter(function (key) {
    return String(selectedSpecs[key] || '').trim().length > 0;
  });

  if (!targetKeys.length) return false;
  if (selectedKeys.length !== targetKeys.length) return false;

  return targetKeys.every(function (key) {
    return String(selectedSpecs[key] || '').trim() === String(targetSpecs[key] || '').trim();
  });
}

function decrementLeafQuantity(specs, leafPath, amount) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return false;

  function traverse(specArray, depth) {
    if (!Array.isArray(specArray) || depth >= leafPath.length) return false;

    const step = leafPath[depth];
    for (let i = 0; i < specArray.length; i++) {
      const spec = specArray[i];
      if (normalizeText(spec && (spec.label || spec.specLabel || '')) !== normalizeText(step.label)) continue;

      const options = Array.isArray(spec.options) ? spec.options : [];
      for (let j = 0; j < options.length; j++) {
        const option = options[j];
        if (normalizeText(option && option.value) !== normalizeText(step.value)) continue;

        if (Array.isArray(option.specifications) && option.specifications.length) {
          return traverse(option.specifications, depth + 1);
        }

        const currentQty = Math.max(0, Number(option.currentStock != null ? option.currentStock : option.quantity || 0));
        if (currentQty < amount) return false;
        option.quantity = currentQty - amount;
        option.currentStock = currentQty - amount;
        return true;
      }
      return false;
    }

    return false;
  }

  return traverse(specs, 0);
}

function sumLeafQuantitiesFromTree(treeArray) {
  let total = 0;

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return;
    for (let i = 0; i < specArray.length; i++) {
      const spec = specArray[i];
      const options = Array.isArray(spec.options) ? spec.options : [];
      for (let j = 0; j < options.length; j++) {
        const option = options[j];
        if (Array.isArray(option.specifications) && option.specifications.length) {
          traverse(option.specifications);
        } else {
          total += Math.max(0, Number(option.currentStock != null ? option.currentStock : option.quantity || 0));
        }
      }
    }
  }

  traverse(treeArray);
  return total;
}

router.get('/force-sync/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const itemId = String(req.params.id || '').trim();
    if (!itemId) {
      return res.status(400).json({ error: 'Missing inventory item id' });
    }

    const itemDoc = await InventoryItem.findById(itemId);
    if (!itemDoc) {
      return res.status(404).json({ error: 'Inventory item not found: ' + itemId });
    }

    const oldStock = Math.max(0, Number(itemDoc.currentStock || 0));
    const treeExists = !!(itemDoc.attributes && Array.isArray(itemDoc.attributes.tree) && itemDoc.attributes.tree.length);
    const pendingAppointments = await Appointment.find({
      status: 'Pending',
      items: { $elemMatch: { inventoryItemId: itemId } },
    }).lean();

    const nextTree = treeExists ? JSON.parse(JSON.stringify(itemDoc.attributes.tree)) : null;
    const leafAdjustments = [];
    let pendingQuantity = 0;
    let skippedItems = 0;

    for (const appointment of pendingAppointments) {
      const matchingItems = Array.isArray(appointment.items)
        ? appointment.items.filter(function (itemSpec) {
            return String(itemSpec && itemSpec.inventoryItemId || '') === itemId;
          })
        : [];

      for (const itemSpec of matchingItems) {
        const qtyToDeduct = Math.max(1, Number(itemSpec.quantity || 1));
        pendingQuantity += qtyToDeduct;

        let applied = false;
        let leafPath = null;
        if (treeExists) {
          leafPath = getSelectedLeafPath(nextTree, itemSpec.selectedSpecs || {});
          if (leafPath) {
            applied = decrementLeafQuantity(nextTree, leafPath, qtyToDeduct);
          }
          if (!applied) {
            skippedItems++;
          }
        }

        leafAdjustments.push({
          appointmentId: String(appointment._id),
          quantity: qtyToDeduct,
          selectedSpecs: itemSpec.selectedSpecs || {},
          leafPath: leafPath ? leafPath.map(function (step) { return { label: step.label, value: step.value }; }) : null,
          applied: applied,
        });
      }
    }

    const newStock = treeExists
      ? sumLeafQuantitiesFromTree(nextTree)
      : Math.max(0, Number(itemDoc.totalStock != null ? itemDoc.totalStock : itemDoc.quantity || itemDoc.currentStock || 0) - pendingQuantity);

    const updatePayload = {
      currentStock: newStock,
      quantity: newStock,
      status: getStockStatus(newStock, itemDoc.lowStockThreshold),
    };

    if (treeExists) {
      updatePayload['attributes.tree'] = nextTree;
    }

    await InventoryItem.updateOne({ _id: itemDoc._id }, { $set: updatePayload });

    const refreshed = await InventoryItem.findById(itemDoc._id).lean();
    return res.json({
      ok: true,
      itemId: String(itemDoc._id),
      itemName: itemDoc.name,
      oldStock: oldStock,
      newStock: newStock,
      pendingAppointmentCount: pendingAppointments.length,
      pendingQuantity: pendingQuantity,
      skippedItems: skippedItems,
      changed: {
        currentStock: { old: oldStock, new: newStock },
        quantity: { old: Math.max(0, Number(itemDoc.quantity || 0)), new: newStock },
      },
      inventory: refreshed,
      leafAdjustments: leafAdjustments,
    });
  } catch (err) {
    console.error('[GET /inventory/force-sync/:id] Error:', err.message);
    return res.status(err.statusCode || 400).json({ error: err.message || 'Failed to force sync inventory' });
  }
});

router.get('/', requireAuth, async (_req, res) => {
  const rows = await InventoryItem.find().sort({ category: 1, name: 1 }).lean();

  // Build list of item ids to compute pending quantities for
  const ids = rows.map(function (r) { return String(r._id); });

  // Aggregate pending appointment quantities per inventory item (do not modify DB)
  const pendingAgg = await Appointment.aggregate([
    { $match: { status: 'Pending', 'items.inventoryItemId': { $in: ids } } },
    { $unwind: '$items' },
    { $match: { 'items.inventoryItemId': { $in: ids } } },
    { $group: { _id: '$items.inventoryItemId', pendingQty: { $sum: { $ifNull: ['$items.quantity', 1] } } } }
  ]).allowDiskUse(true);

  const pendingMap = {};
  pendingAgg.forEach(function (r) { pendingMap[String(r._id)] = Number(r.pendingQty || 0); });

  const reconciledRows = rows.map(function (row) {
    const normalized = normalizeInventoryRow(row);
    const resolved = resolveItemCurrentStock(normalized);

    // Compute virtual stock by subtracting pending quantities for this item
    const pendingQty = pendingMap[String(row._id)] || 0;
    const virtualStock = Math.max(0, Number(resolved || 0) - pendingQty);

    // Return virtual stock to the frontend while leaving DB untouched
    normalized.currentStock = virtualStock;
    normalized.virtualPending = pendingQty;

    if (normalized.specifications && normalized.specifications.length) {
      normalized.specifications = normalized.specifications.map((spec) => stripLegacyStockFields(Object.assign({}, spec)));
    }
    return normalized;
  });

  res.json(reconciledRows);
});

module.exports = router;

router.get('/:id', requireAuth, async (req, res) => {
  const row = await InventoryItem.findById(req.params.id).lean();
  if (!row) return res.status(404).json({ error: 'Item not found' });

  const normalized = normalizeInventoryRow(row);
  const resolved = resolveItemCurrentStock(normalized);

  // Compute pending quantity for this single item
  const pendingAgg = await Appointment.aggregate([
    { $match: { status: 'Pending', 'items.inventoryItemId': String(row._id) } },
    { $unwind: '$items' },
    { $match: { 'items.inventoryItemId': String(row._id) } },
    { $group: { _id: '$items.inventoryItemId', pendingQty: { $sum: { $ifNull: ['$items.quantity', 1] } } } }
  ]).allowDiskUse(true);

  const pendingQty = pendingAgg && pendingAgg.length ? Number(pendingAgg[0].pendingQty || 0) : 0;
  const virtualStock = Math.max(0, Number(resolved || 0) - pendingQty);

  normalized.currentStock = virtualStock;
  normalized.virtualPending = pendingQty;
  return res.json(normalized);
});

router.post('/', requireAuth, requireAdmin, async (req, res) => {
  console.log('Incoming POST /inventory', { body: req.body, headers: req.headers && { authorization: req.headers.authorization } });
  try {
    const itemSpecs = parseItemSpecs(
      req.body.specifications || req.body.item_specs || req.body.itemSpecs || req.body.attributes
    );
    const normalizedSpecs = isFlatLeafSpecArray(itemSpecs)
      ? wrapFlatLeafSpecs(itemSpecs)
      : (Array.isArray(itemSpecs) ? itemSpecs.map(normalizeSpecNode).filter(Boolean) : []);
    if (!normalizedSpecs.length) {
      return res.status(400).json({ message: 'specifications are required' });
    }
    console.log('Parsed specifications for save:', normalizedSpecs);
    const payload = Object.assign({}, req.body, {
      specifications: normalizedSpecs,
      attributes: req.body.attributes && typeof req.body.attributes === 'object'
        ? Object.assign({}, req.body.attributes, { tree: normalizedSpecs, specifications: normalizedSpecs })
        : { tree: normalizedSpecs, specifications: normalizedSpecs },
    });
    // currentStock is the source of truth; specifications determine the stored total when present.
    const specStock = calculateSpecStock(normalizedSpecs);
    const incomingCurrentStock = Number(payload.currentStock);
    const stockToUse = Number.isFinite(specStock) && specStock > 0
      ? specStock
      : Math.max(0, Number.isFinite(incomingCurrentStock) ? incomingCurrentStock : 0);
    payload.specifications = normalizeIncomingSpecStockFields(payload.specifications);
    payload.currentStock = Math.max(0, stockToUse);
    payload.status = getStockStatus(payload.currentStock, payload.lowStockThreshold);
    delete payload.totalStock;
    delete payload.totalAvailable;
    console.log('Normalized stock values - currentStock:', payload.currentStock);
    // Normalize away legacy fields
    delete payload.item_specs;
    delete payload.itemSpecs;

    const doc = await InventoryItem.create(payload);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/recalculate-stock', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const items = await InventoryItem.find().lean();
    let updatedCount = 0;

    for (const item of items) {
      const nextStock = resolveItemCurrentStock(item);
      const nextStatus = getStockStatus(nextStock, item.lowStockThreshold);
      await InventoryItem.findOneAndUpdate(
        { _id: item._id },
        { $set: { currentStock: nextStock, status: nextStatus } },
        { new: true, runValidators: true }
      );
      updatedCount++;
    }

    const inventory = await InventoryItem.find().sort({ category: 1, name: 1 }).lean();
    return res.json({ ok: true, updatedCount, inventory: inventory.map(normalizeInventoryRow) });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to recalculate inventory stock' });
  }
});

router.patch('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const updates = Object.assign({}, req.body);
    if (Array.isArray(updates.specifications) && updates.specifications.length) {
      updates.specifications = normalizeIncomingSpecStockFields(updates.specifications);
      updates.currentStock = Math.max(0, Number(calculateSpecStock(updates.specifications) || 0));
    } else if (updates.currentStock != null) {
      updates.currentStock = Math.max(0, Number(updates.currentStock || 0));
    } else {
      updates.currentStock = 0;
    }
    updates.status = getStockStatus(updates.currentStock, updates.lowStockThreshold != null ? updates.lowStockThreshold : 0);
    delete updates.totalStock;
    delete updates.totalAvailable;

    if (!Array.isArray(updates.specifications) || !updates.specifications.length) {
      delete updates.specifications;
    }
    if (updates.attributes && typeof updates.attributes === 'object') {
      if (!Array.isArray(updates.attributes.specifications) || !updates.attributes.specifications.length) {
        delete updates.attributes.specifications;
      }
      if (!Array.isArray(updates.attributes.tree) || !updates.attributes.tree.length) {
        delete updates.attributes.tree;
      }
    }

    const updated = await InventoryItem.findOneAndUpdate(
      { _id: req.params.id },
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Item not found' });
    return res.json(updated);
  } catch (err) {
    console.error('[PATCH /inventory/:id] Error:', err.message);
    return res.status(400).json({ error: 'Failed to update item' });
  }
});

router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const item = await InventoryItem.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    await item.deleteOne();
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: 'Failed to remove item from inventory' });
  }
});

router.post('/:id/restock', requireAuth, requireAdmin, async (req, res) => {
  try {
    const add = Number(req.body.amount || 0);
    if (add <= 0) return res.status(400).json({ error: 'Restock amount must be greater than zero' });

    const item = await InventoryItem.findOneAndUpdate(
      { _id: req.params.id },
      {
        $inc: { currentStock: add },
      },
      { new: true, runValidators: true }
    ).lean();
    if (!item) return res.status(404).json({ error: 'Item not found' });
    item.currentStock = Math.max(0, Number(item.currentStock || 0));
    item.status = getStockStatus(item.currentStock, item.lowStockThreshold);
    return res.json(item);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to restock item' });
  }
});

router.get('/:id/stock-metrics', requireAuth, async (req, res) => {
  try {
    const item = await InventoryItem.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    // Dual-window analysis: Recent demand vs. Seasonal historical demand
    const today = new Date();
    const currentYear = today.getFullYear();
    const requestedMonthIndex = Number(req.query.monthIndex);
    const currentMonth = Number.isInteger(requestedMonthIndex) && requestedMonthIndex >= 0 && requestedMonthIndex <= 11
      ? requestedMonthIndex
      : today.getMonth();
    const currentDate = today.getDate();

    // Window 1: Last 30 days (recent demand)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const completedOrders = await Appointment.find({
      inventoryItemId: req.params.id,
      status: 'Complete',
      createdAt: { $gte: thirtyDaysAgo },
    });

    const totalSold = completedOrders.reduce((sum, order) => sum + (order.qty || 0), 0);

    // Window 2: Last year's same calendar month (seasonal historical demand)
    const lastYearStart = new Date(currentYear - 1, currentMonth, 1);
    const lastYearEnd = new Date(currentYear - 1, currentMonth + 1, 0);

    const historicalOrders = await Appointment.find({
      inventoryItemId: req.params.id,
      status: 'Complete',
      createdAt: { $gte: lastYearStart, $lte: lastYearEnd },
    });

    const historicalSold = historicalOrders.reduce((sum, order) => sum + (order.qty || 0), 0);

    // Determine baseline: take the higher of recent or historical
    const baseline = Math.max(totalSold, historicalSold);
    const suggestedStock = baseline > 0 ? Math.ceil(baseline * 1.2) : 0;
    const lowStockThreshold = Math.ceil(suggestedStock * 0.25);

    // Determine which window is driving the suggestion
    let historicalNote = 'No historical demand data';
    if (baseline === 0) {
      historicalNote = 'No sales recorded';
    } else if (baseline === totalSold && baseline === historicalSold) {
      historicalNote = 'Current Demand and Seasonal Peak are equal';
    } else if (baseline === historicalSold) {
      historicalNote = `Last Year's Seasonal Peak (${new Date(currentYear - 1, currentMonth, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })})`;
    } else {
      historicalNote = 'Current Demand (Last 30 Days)';
    }

    return res.json({
      itemId: item._id,
      currentStock: Math.max(0, Number(item.currentStock || 0)),
      suggestedStock,
      lowStockThreshold,
      totalSoldLast30Days: totalSold,
      totalSoldLastYearSameMonth: historicalSold,
      baseline: baseline,
      historicalNote: historicalNote,
      status: Math.max(0, Number(item.currentStock || 0)) === 0 ? 'nostock' : (Math.max(0, Number(item.currentStock || 0)) < lowStockThreshold ? 'lowstock' : 'instock'),
    });
  } catch (err) {
    return res.status(400).json({ error: 'Failed to calculate stock metrics' });
  }
});

router.get('/:id/leaf-stock-metrics', requireAuth, async (req, res) => {
  try {
    const item = await InventoryItem.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    const lowStockThreshold = Number(item.lowStockThreshold || 10);
    const leafIndex = [];

    function normalizeSelectedSpecs(pathArray) {
      const selectedSpecs = {};
      (Array.isArray(pathArray) ? pathArray : []).forEach(function (entry) {
        if (!entry || !entry.label) return;
        selectedSpecs[String(entry.label).trim()] = String(entry.value || '').trim();
      });
      return selectedSpecs;
    }

    function traverseSpecifications(specs, pathArray) {
      (Array.isArray(specs) ? specs : []).forEach(function (spec) {
        if (!spec || !Array.isArray(spec.options)) return;

        spec.options.forEach(function (option) {
          if (!option) return;

          const currentPath = pathArray.concat([{ label: String(spec.label || spec.name || '').trim(), value: String(option.value || option.name || '').trim() }]);
          const leafId = currentPath.map(function (p) { return p.label + ':' + p.value; }).join('|');
          const leafPath = currentPath.map(function (p) { return p.label + ': ' + p.value; }).join(' > ');
          const currentStock = Number(option.currentStock || 0);
          const selectedSpecs = normalizeSelectedSpecs(currentPath);

          if (Array.isArray(option.specifications) && option.specifications.length) {
            traverseSpecifications(option.specifications, currentPath);
            return;
          }

          leafIndex.push({
            leafId: leafId,
            leafPath: leafPath,
            leafPathArray: currentPath.slice(),
            currentStock: currentStock,
            lowStockThreshold: lowStockThreshold,
            selectedSpecs: selectedSpecs,
          });
        });
      });
    }

    traverseSpecifications(item.specifications, []);

    // Get current month (May = 5 in date format, but 4 in JavaScript)
    const today = new Date();
    const currentYear = today.getFullYear();
    const requestedMonthIndex = Number(req.query.monthIndex);
    const currentMonth = Number.isInteger(requestedMonthIndex) && requestedMonthIndex >= 0 && requestedMonthIndex <= 11
      ? requestedMonthIndex
      : today.getMonth(); // JavaScript: 0-11 (May = 4)
    const currentMonthPadded = String(currentMonth + 1).padStart(2, '0'); // Months for date strings: 01-12 (May = 05)
    const monthName = new Date(currentYear, currentMonth, 1).toLocaleDateString('en-US', { month: 'long' });

    // Query all appointments for the current item
    const completedAppointments = await Appointment.find({
      status: 'Complete',
      items: { $elemMatch: { inventoryItemId: item._id } },
    }).lean();

    function specsMatch(appointmentSpecs, targetSpecs) {
      const targetKeys = Object.keys(targetSpecs || {});
      if (!targetKeys.length) return false;
      return targetKeys.every(function (key) {
        return String(appointmentSpecs && appointmentSpecs[key] != null ? appointmentSpecs[key] : '').trim() === String(targetSpecs[key] || '').trim();
      });
    }

    function sumVariantSalesByMonth(pathArray, targetMonth) {
      const targetLeafPath = Array.isArray(pathArray) ? pathArray : [];
      const monthMatches = completedAppointments.filter(function (appointment) {
        if (String(appointment.status || '').trim() !== 'Complete') return false;
        const appointmentDateStr = String(appointment.date || '');
        // Date format: YYYY-MM-DD; extract month part
        const appointmentMonth = appointmentDateStr.slice(5, 7);
        return appointmentMonth === targetMonth;
      });

      return monthMatches.reduce(function (total, appointment) {
        const matchingItems = Array.isArray(appointment.items) ? appointment.items.filter(function (appointmentItem) {
          return String(appointmentItem.inventoryItemId || '') === String(item._id) && specPathMatchesSelectedSpecs(targetLeafPath, appointmentItem.selectedSpecs || {});
        }) : [];

        return total + matchingItems.reduce(function (itemTotal, appointmentItem) {
          return itemTotal + Number(appointmentItem.quantity || 0);
        }, 0);
      }, 0);
    }

    const leaves = leafIndex.map(function (leaf) {
      // Get seasonal suggested stock: sum all sales from current month across all years * 1.2
      const seasonalSalesTotal = sumVariantSalesByMonth(leaf.leafPathArray || [], currentMonthPadded);
      const suggestedStock = seasonalSalesTotal > 0 ? Math.ceil(seasonalSalesTotal * 1.2) : 0;

      return {
        leafId: leaf.leafId,
        leafPath: leaf.leafPath,
        currentStock: leaf.currentStock,
        seasonalSalesTotal: seasonalSalesTotal,
        suggestedStock: suggestedStock,
        suggestedForMonth: monthName,
        lowStockThreshold: leaf.lowStockThreshold,
        isLowStock: leaf.currentStock < suggestedStock,
      };
    });

    return res.json({
      itemId: item._id,
      itemName: item.name,
      totalLeaves: leaves.length,
      currentMonth: monthName,
      leaves: leaves
    });
  } catch (err) {
    console.error('[GET /inventory/:id/leaf-stock-metrics] Error:', err.message);
    return res.status(400).json({ error: 'Failed to calculate leaf stock metrics' });
  }
});
