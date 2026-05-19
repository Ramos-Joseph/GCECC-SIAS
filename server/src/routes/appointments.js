const express = require('express');
const Appointment = require('../models/Appointment');
const InventoryItem = require('../models/InventoryItem');
const TimeConfig = require('../models/TimeConfig');
const NotificationLog = require('../models/NotificationLog');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { canSetCompleted } = require('../utils/dateGuard');

const ALLOWED_STATUSES = ['Pending', 'Complete'];

function normalizeAppointmentStatus(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'pending' || raw === 'approved' || raw === 'confirmed') return 'Pending';
  if (raw === 'complete' || raw === 'completed') return 'Complete';
  if (raw === 'not complete' || raw === 'not-complete' || raw === 'notcomplete' || raw === 'cancelled' || raw === 'canceled' || raw === 'declined') return 'Not Complete';
  if (ALLOWED_STATUSES.includes(value)) return value;
  return null;
}

async function appendNotification(message, eventType, appointmentId, studentNumber) {
  try {
    await NotificationLog.create({
      message,
      eventType: eventType || 'appointment',
      appointmentId: appointmentId || null,
      studentNumber: String(studentNumber || '').trim(),
    });
  } catch (_err) {
    // non-fatal: appointment flow should still succeed
  }
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function sanitizeTimeRange(value) {
  return String(value || '').trim().replace(/12:00\s*AM/ig, '11:59 PM');
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildLeafMatchNode(leafPath, depth, qtyToDeduct) {
  const step = leafPath[depth];
  const labelPattern = '^' + escapeRegExp(step.label || '') + '$';
  const valuePattern = '^' + escapeRegExp(step.value || '') + '$';
  
  const node = {
    $or: [
      { label: { $regex: labelPattern, $options: 'i' } },
      { specLabel: { $regex: labelPattern, $options: 'i' } }
    ],
    options: {
      $elemMatch: {
        value: { $regex: valuePattern, $options: 'i' },
      },
    },
  };

  if (depth === leafPath.length - 1) {
    node.options.$elemMatch.quantity = { $gte: qtyToDeduct };
    return node;
  }

  node.options.$elemMatch.specifications = {
    $elemMatch: buildLeafMatchNode(leafPath, depth + 1, qtyToDeduct),
  };
  return node;
}

function buildAtomicLeafUpdate(itemId, leafPath, qtyToDeduct) {
  if (!itemId || !Array.isArray(leafPath) || !leafPath.length) {
    console.log('[deduction] TASK 1: buildAtomicLeafUpdate received invalid params:', { itemId, leafPathLength: Array.isArray(leafPath) ? leafPath.length : 'not-array', qtyToDeduct });
    return null;
  }

  // TASK 2: Log the server-side search parameters
  console.log('[deduction] TASK 2: Server-side deduction search:', {
    itemId: String(itemId),
    selectedSpecs: leafPath.map(function(node) { return { label: node.label, value: node.value }; }),
    quantityToDeduct: qtyToDeduct,
    leafPathDepth: leafPath.length
  });

  let path = 'attributes.tree';
  const arrayFilters = [];

  for (let i = 0; i < leafPath.length; i++) {
    const sName = 's' + i;
    const oName = 'o' + i;
    const hasNestedSpecifications = leafPath[i] && leafPath[i].option && Array.isArray(leafPath[i].option.specifications) && leafPath[i].option.specifications.length > 0;

    const labelPattern = '^' + escapeRegExp(leafPath[i].label || '') + '$';
    const valuePattern = '^' + escapeRegExp(leafPath[i].value || '') + '$';
    
    arrayFilters.push({ 
      $or: [
        { [sName + '.label']: { $regex: labelPattern, $options: 'i' } },
        { [sName + '.specLabel']: { $regex: labelPattern, $options: 'i' } }
      ]
    });
    arrayFilters.push({ [oName + '.value']: { $regex: valuePattern, $options: 'i' } });

    path += '.$[' + sName + '].options.$[' + oName + ']';
    if (i < leafPath.length - 1) {
      if (!hasNestedSpecifications) {
        console.log('[deduction] TASK 2: Path depth mismatch - selected option has no nested specifications:', {
          stepIndex: i,
          stepLabel: leafPath[i].label,
          stepValue: leafPath[i].value,
          currentPath: path
        });
        return null;
      }
      path += '.specifications';
    }
  }

  const fullPathQuantity = path + '.quantity';
  const queryObj = {
    _id: itemId,
    currentStock: { $gte: qtyToDeduct },
    quantity: { $gte: qtyToDeduct },
    'attributes.tree': {
      $elemMatch: buildLeafMatchNode(leafPath, 0, qtyToDeduct),
    },
  };

  console.log('[deduction] TASK 2: Built query with arrayFilters:', {
    queryItemId: String(queryObj._id),
    minStockRequired: qtyToDeduct,
    fieldPath: path,
    arrayFiltersCount: arrayFilters.length
  });

  return {
    query: queryObj,
    update: {
      $inc: {
        [fullPathQuantity]: -qtyToDeduct,
        currentStock: -qtyToDeduct,
      },
    },
    options: {
      arrayFilters,
      new: true,
      runValidators: true,
    },
  };
}

function buildAtomicLeafReturnUpdate(itemId, leafPath, qtyToRestore) {
  if (!itemId || !Array.isArray(leafPath) || !leafPath.length) {
    console.log('[release] buildAtomicLeafReturnUpdate received invalid params:', { itemId, leafPathLength: Array.isArray(leafPath) ? leafPath.length : 'not-array', qtyToRestore });
    return null;
  }

  console.log('[release] Server-side stock return search:', {
    itemId: String(itemId),
    selectedSpecs: leafPath.map(function(node) { return { label: node.label, value: node.value }; }),
    quantityToRestore: qtyToRestore,
    leafPathDepth: leafPath.length
  });

  let path = 'attributes.tree';
  const arrayFilters = [];

  for (let i = 0; i < leafPath.length; i++) {
    const sName = 's' + i;
    const oName = 'o' + i;
    const hasNestedSpecifications = leafPath[i] && leafPath[i].option && Array.isArray(leafPath[i].option.specifications) && leafPath[i].option.specifications.length > 0;

    const labelPattern = '^' + escapeRegExp(leafPath[i].label || '') + '$';
    const valuePattern = '^' + escapeRegExp(leafPath[i].value || '') + '$';

    arrayFilters.push({
      $or: [
        { [sName + '.label']: { $regex: labelPattern, $options: 'i' } },
        { [sName + '.specLabel']: { $regex: labelPattern, $options: 'i' } }
      ]
    });
    arrayFilters.push({ [oName + '.value']: { $regex: valuePattern, $options: 'i' } });

    path += '.$[' + sName + '].options.$[' + oName + ']';
    if (i < leafPath.length - 1) {
      if (!hasNestedSpecifications) {
        console.log('[release] Path depth mismatch - selected option has no nested specifications:', {
          stepIndex: i,
          stepLabel: leafPath[i].label,
          stepValue: leafPath[i].value,
          currentPath: path
        });
        return null;
      }
      path += '.specifications';
    }
  }

  const fullPathQuantity = path + '.quantity';

  return {
    query: {
      _id: itemId,
    },
    update: {
      $inc: {
        [fullPathQuantity]: qtyToRestore,
      },
    },
    options: {
      arrayFilters,
      new: true,
      runValidators: true,
    },
  };
}

async function deductItemStockAtomically(itemDoc, leafPath, qtyToDeduct) {
  const atomicUpdate = buildAtomicLeafUpdate(itemDoc && itemDoc._id, leafPath, qtyToDeduct);
  if (!atomicUpdate) {
    console.log('[deduction] TASK 2: buildAtomicLeafUpdate returned null - invalid parameters');
    return null;
  }

  console.log('[deduction] TASK 2: Executing findOneAndUpdate with query:', {
    _id: String(atomicUpdate.query._id),
    hasCurrentStockCheck: !!atomicUpdate.query.currentStock,
    hasQuantityCheck: !!atomicUpdate.query.quantity
  });

  const result = await InventoryItem.findOneAndUpdate(
    atomicUpdate.query,
    atomicUpdate.update,
    atomicUpdate.options
  );

  if (!result) {
    console.log('[deduction] TASK 2: findOneAndUpdate returned null - stock deduction FAILED (item not found or stock insufficient)');
    console.log('[deduction] TASK 2: This will trigger 409 "Item is no longer available" response');
    const err = new Error('Sorry, ' + (itemDoc && itemDoc.name ? itemDoc.name : 'Item') + ' just ran out of stock.');
    err.statusCode = 409;
    throw err;
  } else {
    var leafQtyAfterDeduction = null;
    try {
      leafQtyAfterDeduction = getLeafQuantityAtPath(result.attributes && result.attributes.tree, leafPath);
    } catch (_err) {
      leafQtyAfterDeduction = null;
    }
    console.log('[deduction] ATOMIC RESULT:', {
      itemId: String(result._id),
      currentStock: Number(result.currentStock || 0),
      leafQuantity: leafQtyAfterDeduction,
      deductedBy: qtyToDeduct,
    });
    console.log('[deduction] TASK 2: Stock deduction SUCCESS for item:', String(result._id));
  }

  return result;
}

function getLeafQuantityAtPath(specs, leafPath) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return null;

  var currentSpecs = specs;
  for (var i = 0; i < leafPath.length; i++) {
    var step = leafPath[i] || {};
    var label = normalizeText(step.label || '');
    var value = normalizeText(step.value || '');

    var matchedSpec = (Array.isArray(currentSpecs) ? currentSpecs : []).find(function(spec) {
      return normalizeText(spec && (spec.label || spec.specLabel || '')) === label;
    });
    if (!matchedSpec) return null;

    var matchedOption = (Array.isArray(matchedSpec.options) ? matchedSpec.options : []).find(function(opt) {
      return normalizeText(opt && opt.value) === value;
    });
    if (!matchedOption) return null;

    if (i === leafPath.length - 1) {
      return Math.max(0, Number(matchedOption.quantity || 0));
    }

    currentSpecs = Array.isArray(matchedOption.specifications) ? matchedOption.specifications : null;
  }

  return null;
}

async function returnItemStockAtomically(itemDoc, leafPath, qtyToRestore) {
  const atomicUpdate = buildAtomicLeafReturnUpdate(itemDoc && itemDoc._id, leafPath, qtyToRestore);
  if (!atomicUpdate) {
    console.log('[release] buildAtomicLeafReturnUpdate returned null - invalid parameters');
    return null;
  }

  console.log('[release] Executing findOneAndUpdate with query:', {
    _id: String(atomicUpdate.query._id)
  });

  const result = await InventoryItem.findOneAndUpdate(
    atomicUpdate.query,
    atomicUpdate.update,
    atomicUpdate.options
  );

  if (!result) {
    console.log('[release] findOneAndUpdate returned null - stock return FAILED (item not found)');
  } else {
    console.log('[release] Stock return SUCCESS for item:', String(result._id));
  }

  return result;
}

async function syncInventoryForAppointmentItems(appt, extraItemIds) {
  const seen = new Set();
  const ids = [];

  function addId(value) {
    const id = String(value || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  }

  if (Array.isArray(extraItemIds)) {
    extraItemIds.forEach(addId);
  }

  if (appt && Array.isArray(appt.items)) {
    for (const itemSpec of appt.items) {
      if (itemSpec && itemSpec.inventoryItemId) addId(itemSpec.inventoryItemId);
    }
  }

  for (const itemId of ids) {
    await syncInventoryCurrentStockFromPendingOrders(itemId);
  }
}

function getSelectedLeafPath(specs, selections) {
  var nodes = Array.isArray(specs) ? specs : [];
  var path = [];

  console.log('[getSelectedLeafPath] Starting leaf path search:', {
    specsLength: nodes.length,
    selectionsKeys: Object.keys(selections || {}),
    firstNodeKeys: nodes.length > 0 ? Object.keys(nodes[0]) : 'empty'
  });

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return null;

    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      var label = String(spec.label || spec.specLabel || '').trim();
      if (!label) {
        console.log('[getSelectedLeafPath] Spec has no label field. Available keys:', Object.keys(spec));
        continue;
      }

      var selectedValue = selections[label];
      console.log('[getSelectedLeafPath] Checking label:', { label: label, hasSelection: !!selectedValue, allSelectionsAvailable: Object.keys(selections || {}) });
      if (!selectedValue) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(selectedValue)) continue;

        path.push({ label: label, value: opt.value, option: opt });
        console.log('[getSelectedLeafPath] Matched option at level', path.length, ':', { label: label, value: opt.value, hasNestedSpecs: !!(Array.isArray(opt.specifications) && opt.specifications.length) });

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          var nested = traverse(opt.specifications);
          if (nested) return nested;
          path.pop();
          continue;
        }

        console.log('[getSelectedLeafPath] LEAF NODE FOUND - Path complete:', path.map(function(p) { return { label: p.label, value: p.value }; }));
        return path.slice();
      }
    }

    console.log('[getSelectedLeafPath] No match found at this level for any option');
    return null;
  }

  return traverse(nodes);
}

function decrementLeafQuantity(specs, leafPath, amount) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return false;

  function traverse(specArray, depth) {
    if (!Array.isArray(specArray) || depth >= leafPath.length) return false;

    var step = leafPath[depth];
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      if (normalizeText(spec.label) !== normalizeText(step.label)) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(step.value)) continue;

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          if (traverse(opt.specifications, depth + 1)) return true;
          return false;
        }

        var currentQty = Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        if (currentQty < amount) return false;
        opt.quantity = currentQty - amount;
        opt.currentStock = currentQty - amount;
        return true;
      }
      return false;
    }

    return false;
  }

  return traverse(specs, 0);
}

function incrementLeafQuantity(specs, leafPath, amount) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return false;

  function traverse(specArray, depth) {
    if (!Array.isArray(specArray) || depth >= leafPath.length) return false;

    var step = leafPath[depth];
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      if (normalizeText(spec.label) !== normalizeText(step.label)) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(step.value)) continue;

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          if (traverse(opt.specifications, depth + 1)) return true;
          return false;
        }

        var currentQty = Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        opt.quantity = currentQty + amount;
        opt.currentStock = currentQty + amount;
        return true;
      }
      return false;
    }

    return false;
  }

  return traverse(specs, 0);
}

async function restoreAppointmentInventory(appt) {
  const itemsToRestock = Array.isArray(appt.items) && appt.items.length ? appt.items : [];

  if (itemsToRestock.length) {
    for (const itemSpec of itemsToRestock) {
      if (!itemSpec.inventoryItemId) continue;

      const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
      if (!itemDoc) {
        throw new Error('Inventory item not found: ' + (itemSpec.itemName || itemSpec.inventoryItemId));
      }

      const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
      const qtyToRestore = Math.max(1, Number(itemSpec.quantity || 1));

      if (leafPath && Array.isArray(itemDoc.specifications) && itemDoc.specifications.length) {
        const restored = incrementLeafQuantity(itemDoc.specifications || [], leafPath, qtyToRestore);
        if (!restored) {
          throw new Error('Failed to restore inventory for ' + itemDoc.name + '. Specification path may have changed.');
        }

        itemDoc.quantity = sumLeafQuantities(itemDoc.specifications || []);
        itemDoc.currentStock = itemDoc.quantity;
        await itemDoc.save();
        continue;
      }

      const currentQty = Math.max(0, Number(itemDoc.currentStock != null ? itemDoc.currentStock : itemDoc.quantity || 0));
      itemDoc.quantity = currentQty + qtyToRestore;
      itemDoc.currentStock = currentQty + qtyToRestore;
      await itemDoc.save();
    }
    return;
  }

  if (appt.inventoryItemId && appt.stockDeducted) {
    const itemDoc = await InventoryItem.findById(appt.inventoryItemId);
    if (!itemDoc) {
      throw new Error('Inventory item not found');
    }

    const leafPath = getSelectedLeafPath(itemDoc.specifications || [], (appt.items && appt.items[0] && appt.items[0].selectedSpecs) || {});
    const qtyToRestore = Math.max(1, Number((appt.items && appt.items[0] && appt.items[0].quantity) || appt.qty || 1));

    if (leafPath && Array.isArray(itemDoc.specifications) && itemDoc.specifications.length) {
      const restored = incrementLeafQuantity(itemDoc.specifications || [], leafPath, qtyToRestore);
      if (!restored) {
        throw new Error('Failed to restore inventory for ' + itemDoc.name);
      }
      itemDoc.quantity = sumLeafQuantities(itemDoc.specifications || []);
      itemDoc.currentStock = itemDoc.quantity;
      await itemDoc.save();
      return;
    }

    const currentQty = Math.max(0, Number(itemDoc.currentStock != null ? itemDoc.currentStock : itemDoc.quantity || 0));
    itemDoc.quantity = currentQty + qtyToRestore;
    itemDoc.currentStock = currentQty + qtyToRestore;
    await itemDoc.save();
  }
}

async function returnAppointmentItemsToInventory(appt) {
  const itemsToRestock = Array.isArray(appt.items) ? appt.items : [];
  
  console.log('[returnAppointmentItemsToInventory] Processing ' + itemsToRestock.length + ' item(s)');

  for (const itemSpec of itemsToRestock) {
    if (!itemSpec || !itemSpec.inventoryItemId) {
      console.warn('[returnAppointmentItemsToInventory] Skipping item with missing inventoryItemId:', itemSpec);
      continue;
    }

    const qtyToRestore = Math.max(1, Number(itemSpec.quantity || 1));
    const searchId = String(itemSpec.inventoryItemId).trim();
    
    // Add ID Debugging: Print the actual ID being searched
    console.log('[Inventory] Searching for Item ID: ' + searchId + ' to restore ' + qtyToRestore + ' unit(s) of ' + (itemSpec.itemName || 'Unknown'));
    
    const itemDoc = await InventoryItem.findById(searchId);
    if (!itemDoc) {
      const errMsg = 'Inventory item not found: ' + (itemSpec.itemName || searchId);
      console.error('[returnAppointmentItemsToInventory] FAILED TO FIND ITEM: ID=' + searchId + ', Name=' + itemSpec.itemName);
      throw new Error(errMsg);
    }

    const currentQty = Math.max(0, Number(itemDoc.currentStock != null ? itemDoc.currentStock : itemDoc.quantity || 0));
    const totalStockValue = Math.max(0, Number(itemDoc.totalStock != null ? itemDoc.totalStock : itemDoc.quantity || 0));
    let nextQty = currentQty + qtyToRestore;
    
    // Safety Recalculation: If currentStock > totalStock after restoration, cap it at totalStock
    const safeCappedQty = Math.min(nextQty, totalStockValue);
    if (nextQty > totalStockValue) {
      console.warn('[returnAppointmentItemsToInventory] SAFETY CAP APPLIED: nextQty (' + nextQty + ') > totalStock (' + totalStockValue + '), capping at totalStock');
      nextQty = safeCappedQty;
    }
    
    console.log('[returnAppointmentItemsToInventory] Before: currentStock=' + currentQty + ', totalStock=' + totalStockValue + ', After: ' + nextQty);

    const updateResult = await InventoryItem.updateOne(
      { _id: itemDoc._id },
      {
        $inc: {
          currentStock: Math.max(0, nextQty - currentQty),
          quantity: Math.max(0, nextQty - currentQty),
        },
        $set: {
          status: computeInventoryStatus(nextQty, itemDoc.lowStockThreshold),
        },
      }
    );

    // Check for Modified Count: Verify result.nModified > 0
    if (!updateResult.matchedCount || updateResult.nModified === 0) {
      const specificErr = 'Error: Item ID ' + searchId + ' not found in Inventory. Stock not returned.';
      console.error('[returnAppointmentItemsToInventory] ' + specificErr);
      throw new Error(specificErr);
    }
    
    console.log('[returnAppointmentItemsToInventory] Successfully restored ' + Math.max(0, nextQty - currentQty) + ' unit(s) for ' + itemSpec.itemName + ' (ID: ' + searchId + '), New Stock: ' + nextQty);
  }
  
  console.log('[returnAppointmentItemsToInventory] All items restored successfully');
}

function sumLeafQuantities(specs) {
  var total = 0;

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return;
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          traverse(opt.specifications);
        } else {
          total += Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        }
      }
    }
  }

  traverse(specs);
  return total;
}

function computeInventoryStatus(quantity, lowStockThreshold) {
  if (quantity <= 0) return 'nostock';
  if (quantity <= Number(lowStockThreshold || 0)) return 'lowstock';
  return 'instock';
}

async function getPendingOrderDeductionsForItem(itemId) {
  const pendingAppointments = await Appointment.find({
    status: 'Pending',
    items: { $elemMatch: { inventoryItemId: itemId } },
  }).lean();

  return pendingAppointments.reduce(function (total, appointment) {
    const matchingItems = Array.isArray(appointment.items) ? appointment.items.filter(function (itemSpec) {
      return String(itemSpec.inventoryItemId || '') === String(itemId);
    }) : [];

    return total + matchingItems.reduce(function (sum, itemSpec) {
      return sum + Math.max(0, Number(itemSpec.quantity || 1));
    }, 0);
  }, 0);
}

function sumLeafQuantitiesFromTree(treeArray) {
  var total = 0;

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return;
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          traverse(opt.specifications);
        } else {
          total += Math.max(0, Number(opt.quantity || 0));
        }
      }
    }
  }

  traverse(treeArray);
  return total;
}

async function syncInventoryCurrentStockFromPendingOrders(itemId) {
  const searchId = String(itemId).trim();
  console.log('[syncInventoryCurrentStockFromPendingOrders] Syncing Item ID: ' + searchId);
  
  const itemDoc = await InventoryItem.findById(searchId);
  if (!itemDoc) {
    const errMsg = 'Inventory item not found during sync: ' + searchId;
    console.error('[syncInventoryCurrentStockFromPendingOrders] ' + errMsg);
    throw new Error(errMsg);
  }

  let nextStock = 0;

  if (itemDoc.attributes && Array.isArray(itemDoc.attributes.tree) && itemDoc.attributes.tree.length) {
    nextStock = sumLeafQuantitiesFromTree(itemDoc.attributes.tree);
    console.log('[syncInventoryCurrentStockFromPendingOrders] Item ID: ' + searchId + ', Summed tree leaf quantities: ' + nextStock);
  } else {
    const totalStock = Math.max(0, Number(itemDoc.totalStock != null ? itemDoc.totalStock : itemDoc.quantity || itemDoc.currentStock || 0));
    const pendingDeduction = await getPendingOrderDeductionsForItem(searchId);
    nextStock = Math.max(0, totalStock - pendingDeduction);
    console.log('[syncInventoryCurrentStockFromPendingOrders] Item ID: ' + searchId + ', TotalStock: ' + totalStock + ', PendingDeduction: ' + pendingDeduction + ', Calculated: ' + nextStock);
  }

  const currentStockValue = Math.max(0, Number(itemDoc.currentStock || 0));
  const calculatedStock = Math.max(0, Number(nextStock || 0));
  const nextSyncedStock = (itemDoc.attributes && Array.isArray(itemDoc.attributes.tree) && itemDoc.attributes.tree.length)
    ? calculatedStock
    : (calculatedStock < currentStockValue ? calculatedStock : currentStockValue);

  const updateResult = await InventoryItem.updateOne(
    { _id: itemDoc._id },
    {
      $set: {
        currentStock: nextSyncedStock,
        quantity: nextSyncedStock,
        status: computeInventoryStatus(nextSyncedStock, itemDoc.lowStockThreshold),
      },
    }
  );

  console.log('[syncInventoryCurrentStockFromPendingOrders] Sync decision:', {
    itemId: searchId,
    currentStock: currentStockValue,
    calculatedStock: calculatedStock,
    appliedStock: nextSyncedStock,
    lowered: calculatedStock < currentStockValue,
  });

  // Check for Modified Count
  if (!updateResult.matchedCount) {
    console.error('[syncInventoryCurrentStockFromPendingOrders] Item not found during update: ' + searchId);
    throw new Error('Inventory item not found: ' + searchId);
  }

  if (updateResult.nModified === 0) {
    console.warn('[syncInventoryCurrentStockFromPendingOrders] No modification made for Item ID: ' + searchId + ' (values may be unchanged)');
  }

  return itemDoc;
}

function getSlotCapacity(config, dateValue, timeRange) {
  var dateKey = String(dateValue || '').trim();
  var baseCapacity = Number(config && config.maxCapacity);
  if (!baseCapacity || baseCapacity <= 0) baseCapacity = 1;

  if (config && config.dateOverrides && dateKey && config.dateOverrides[dateKey]) {
    var override = config.dateOverrides[dateKey];
    if (override && Number(override.maxCapacity) > 0) return Number(override.maxCapacity);
    if (override && override.capacity && Number(override.capacity[timeRange]) > 0) return Number(override.capacity[timeRange]);
  }

  if (config && config.capacity && Number(config.capacity[timeRange]) > 0) {
    return Number(config.capacity[timeRange]);
  }

  return baseCapacity;
}

async function ensureSlotIsAvailable(config, dateValue, timeRange, excludeAppointmentId) {
  const filter = {
    date: dateValue,
    timeRange: timeRange,
    status: { $in: ALLOWED_STATUSES },
  };

  if (excludeAppointmentId) {
    filter._id = { $ne: excludeAppointmentId };
  }

  const booked = await Appointment.countDocuments(filter);
  const maxCapacity = getSlotCapacity(config, dateValue, timeRange);
  if (booked >= maxCapacity) {
    const err = new Error('Selected time slot is full');
    err.statusCode = 409;
    throw err;
  }
}

const router = express.Router();

router.get('/inventory/force-sync/:id', requireAuth, requireAdmin, async (req, res) => {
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
    const matchedAppointments = [];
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

        const leafPath = treeExists ? getSelectedLeafPath(nextTree, itemSpec.selectedSpecs || {}) : null;
        let applied = false;
        if (treeExists && leafPath) {
          applied = decrementLeafQuantity(nextTree, leafPath, qtyToDeduct);
        }

        if (!applied && treeExists) {
          skippedItems++;
        }

        matchedAppointments.push({
          appointmentId: String(appointment._id),
          quantity: qtyToDeduct,
          selectedSpecs: itemSpec.selectedSpecs || {},
          leafApplied: applied,
        });
      }
    }

    const newStock = treeExists
      ? sumLeafQuantities(nextTree)
      : Math.max(0, Number(itemDoc.totalStock != null ? itemDoc.totalStock : itemDoc.quantity || itemDoc.currentStock || 0) - pendingQuantity);

    const updatePayload = {
      currentStock: newStock,
      quantity: newStock,
      status: computeInventoryStatus(newStock, itemDoc.lowStockThreshold),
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
      appointments: matchedAppointments,
    });
  } catch (err) {
    console.error('[GET /inventory/force-sync/:id] Error:', err.message);
    return res.status(err.statusCode || 400).json({ error: err.message || 'Failed to force sync inventory' });
  }
});

router.get('/', requireAuth, async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { studentNumber: req.user.studentNumber };
    const rows = await Appointment.find(filter).sort({ date: 1, createdAt: -1 }).lean();
  res.json(rows);
});

router.post('/', requireAuth, async (req, res) => {
  try {
    // Support both multi-item (new) and single-item (legacy) orders
    let items = req.body.items || [];
    let inventoryItemId = null;
    let qty = 1;

    const config = await TimeConfig.findOne().lean();

    // Validate date format and enforce per-weekday booking toggles
    const dateValue = String(req.body.date || '');
    const apptDate = new Date(dateValue + 'T00:00:00');
    if (isNaN(apptDate.getTime())) {
      return res.status(400).json({ error: 'Invalid date format; expected YYYY-MM-DD' });
    }
    const dayNames = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    const dayIndex = new Date(dateValue).getDay();
    const dayProp = dayNames[dayIndex] + 'Enabled';
    if (config && Object.prototype.hasOwnProperty.call(config, dayProp) && config[dayProp] === false) {
      return res.status(403).json({ error: 'Appointments are not allowed on ' + dayNames[apptDate.getDay()] });
    }

    // If multi-item structure is provided
    if (Array.isArray(items) && items.length > 0) {
      // Validate all items exist and slots are available
      for (const itemSpec of items) {
        const item = await InventoryItem.findById(itemSpec.inventoryItemId);
        if (!item) {
          return res.status(404).json({ error: 'Inventory item not found: ' + itemSpec.itemName });
        }
      }
    } else if (req.body.inventoryItemId) {
      // Legacy single-item structure
      const item = await InventoryItem.findById(req.body.inventoryItemId);
      if (!item) return res.status(404).json({ error: 'Inventory item not found' });
      inventoryItemId = item._id;
      qty = Math.max(1, Number(req.body.qty || 1));
      items = [{
        inventoryItemId: item._id,
        itemName: item.name,
        selectedSpecs: {},
        quantity: qty
      }];
    } else {
      return res.status(400).json({ error: 'No items provided in order' });
    }

    if (!req.body.date || !req.body.timeRange) {
      return res.status(400).json({ error: 'Date and time range are required' });
    }

    const sanitizedTimeRange = sanitizeTimeRange(req.body.timeRange);
    if (sanitizedTimeRange !== String(req.body.timeRange || '').trim()) {
      console.log('[POST /appointments] Sanitized timeRange from "' + req.body.timeRange + '" to "' + sanitizedTimeRange + '"');
    }

    await ensureSlotIsAvailable(config, req.body.date, sanitizedTimeRange);

    const requestedByItemId = new Map();
    for (const itemSpec of items) {
      const key = String(itemSpec && itemSpec.inventoryItemId || '').trim();
      if (!key) {
        return res.status(400).json({ error: 'Missing inventory item in order payload' });
      }
      const qtyRequested = Math.max(1, Number(itemSpec.quantity || 1));
      requestedByItemId.set(key, (requestedByItemId.get(key) || 0) + qtyRequested);
    }

    for (const [requestedItemId, totalRequested] of requestedByItemId.entries()) {
      const stockDoc = await InventoryItem.findById(requestedItemId).select('_id name currentStock');
      if (!stockDoc) {
        return res.status(404).json({ error: 'Inventory item not found: ' + requestedItemId });
      }
      const currentStock = Math.max(0, Number(stockDoc.currentStock || 0));
      if (totalRequested > currentStock) {
        const oversellErr = new Error('Oversell');
        oversellErr.statusCode = 409;
        throw oversellErr;
      }
    }

    const inventoryUpdates = [];
    for (const itemSpec of items) {
      // TASK 3: Log frontend-sent ID vs database-found ID
      console.log('[POST /appointments] TASK 3: Item lookup:', {
        frontendSentId: String(itemSpec.inventoryItemId),
        itemName: itemSpec.itemName,
        foundInDb: true
      });
      
      const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
      if (!itemDoc) {
        console.log('[POST /appointments] TASK 3: Item NOT found in database - frontend sent ID:', String(itemSpec.inventoryItemId));
        return res.status(404).json({ error: 'Inventory item not found: ' + itemSpec.itemName });
      }

      console.log('[POST /appointments] TASK 3: Database item found:', {
        dbItemId: String(itemDoc._id),
        dbItemName: itemDoc.name,
        frontendMatchesDb: String(itemSpec.inventoryItemId) === String(itemDoc._id)
      });

      
      if (!itemDoc.specifications || !Array.isArray(itemDoc.specifications) || itemDoc.specifications.length === 0) {
        console.log('[POST /appointments] TASK 3: Item has no specifications:', {
          itemId: String(itemDoc._id),
          itemName: itemDoc.name
        });
        return res.status(400).json({ error: 'Item does not have specification structure' });
      }
        const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
      if (!leafPath) {
        console.log('[POST /appointments] TASK 3: Could not find leaf path for specs:', itemSpec.selectedSpecs);
        return res.status(400).json({ error: 'Selected specifications are invalid for ' + itemSpec.itemName });
      }

      const qtyToDeduct = Math.max(1, Number(itemSpec.quantity || 1));
      console.log('[POST /appointments] TASK 3: Preparing deduction:', {
        itemId: String(itemDoc._id),
        leafPathLength: leafPath.length,
        qtyToDeduct: qtyToDeduct,
        specs: leafPath.map(function(n) { return { label: n.label, value: n.value }; })
      });
      inventoryUpdates.push({ itemDoc, leafPath, qtyToDeduct, snapshot: itemDoc.toObject() });
    }

    try {
      for (const update of inventoryUpdates) {
        const updatedItem = await deductItemStockAtomically(update.itemDoc, update.leafPath, update.qtyToDeduct);
        if (!updatedItem) {
          return res.status(409).json({ error: 'Item is no longer available.' });
        }
        update.itemDoc = updatedItem;
      }
    } catch (err) {
      // Attempt best-effort restore from snapshots for any partial changes
      for (const restore of inventoryUpdates) {
        try {
          await InventoryItem.findByIdAndUpdate(restore.itemDoc._id, restore.snapshot);
        } catch (_restoreErr) {
          // ignore restore failures; the original error will surface
        }
      }
      throw err;
    }

    const payload = {
      orderId: req.body.orderId || `ord-${Date.now()}`,
      student: req.user.id,
      studentNumber: req.user.studentNumber,
      studentName: req.body.studentName || req.user.studentNumber,
      itemSummary: req.body.itemSummary,
      date: req.body.date,
      timeRange: sanitizedTimeRange,
      bookedOn: req.body.bookedOn || new Date().toISOString().slice(0, 10),
      items: items,
      // Backward compatibility
      inventoryItemId: inventoryItemId || (items.length > 0 ? items[0].inventoryItemId : null),
      qty: qty,
      stockDeducted: true,
      // Persist with pending status immediately so pending-order sync sees this booking.
      status: 'Pending',
    };
    const doc = await Appointment.create(payload);

    // Ensure the visible currentStock reflects the new pending order immediately.
    for (const update of inventoryUpdates) {
      await syncInventoryCurrentStockFromPendingOrders(update.itemDoc._id);
    }

    const logDate = String(payload.bookedOn || new Date().toISOString().slice(0, 10));
    await appendNotification(
      `[${logDate}] New appointment booked by ${payload.studentName}`,
      'booking',
      doc._id,
      payload.studentNumber
    );
    res.status(201).json(doc);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'Failed to create appointment' });
  }
});

router.patch('/:id/status', requireAuth, async (req, res) => {
  try {
    const appt = await Appointment.findById(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    const isOwner = appt.studentNumber === req.user.studentNumber;
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const nextStatus = normalizeAppointmentStatus(req.body.status);
    if (!nextStatus) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const prevStatus = normalizeAppointmentStatus(appt.status) || 'Pending';

    if (nextStatus === 'Complete' && !canSetCompleted(appt.date, appt.timeRange)) {
      return res.status(400).json({ error: 'Date guard: cannot complete future appointments.' });
    }

    if (prevStatus === 'Not Complete' && nextStatus === 'Pending') {
      if (!Array.isArray(appt.items) || !appt.items.length) {
        return res.status(400).json({ error: 'No items available for re-reservation' });
      }

      for (const itemSpec of appt.items) {
        if (!itemSpec || !itemSpec.inventoryItemId) {
          return res.status(400).json({ error: 'Missing inventory item on appointment' });
        }

        const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
        if (!itemDoc) {
          return res.status(404).json({ error: 'Inventory item not found: ' + (itemSpec.itemName || itemSpec.inventoryItemId) });
        }

        const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
        if (!leafPath) {
          return res.status(400).json({ error: 'Selected specifications are invalid for ' + itemSpec.itemName });
        }

        const qtyToDeduct = Math.max(1, Number(itemSpec.quantity || 1));
        const updatedItem = await deductItemStockAtomically(itemDoc, leafPath, qtyToDeduct);
        if (!updatedItem) {
          return res.status(409).json({ error: 'Item is no longer available.' });
        }
      }

      appt.stockDeducted = true;
    }

    if (nextStatus === 'Not Complete' && appt.stockDeducted === true) {
      if (!Array.isArray(appt.items) || !appt.items.length) {
        return res.status(400).json({ error: 'No items available to return' });
      }

      for (const itemSpec of appt.items) {
        if (!itemSpec || !itemSpec.inventoryItemId) {
          return res.status(400).json({ error: 'Missing inventory item on appointment' });
        }

        const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
        if (!itemDoc) {
          return res.status(404).json({ error: 'Inventory item not found: ' + (itemSpec.itemName || itemSpec.inventoryItemId) });
        }

        const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
        if (!leafPath) {
          return res.status(400).json({ error: 'Selected specifications are invalid for ' + itemSpec.itemName });
        }

        const qtyToRestore = Math.max(1, Number(itemSpec.quantity || 1));
        const updatedItem = await returnItemStockAtomically(itemDoc, leafPath, qtyToRestore);
        if (!updatedItem) {
          return res.status(409).json({ error: 'Failed to return stock for ' + itemSpec.itemName });
        }
      }

      appt.stockDeducted = false;
    }

    const affectedItemIds = Array.isArray(appt.items)
      ? appt.items.map(function(itemSpec) { return itemSpec && itemSpec.inventoryItemId; })
      : [];

    appt.status = nextStatus;
    await appt.save();

    if (nextStatus === 'Not Complete' || (prevStatus === 'Not Complete' && nextStatus === 'Pending')) {
      await syncInventoryForAppointmentItems(appt, affectedItemIds);
    }

    const statusLabel = {
      Pending: 'Pending',
      Complete: 'Complete',
      'Not Complete': 'Not Complete',
    }[nextStatus] || nextStatus;
    const stamp = new Date().toISOString().slice(0, 10);
    if (prevStatus !== nextStatus) {
      await appendNotification(
        `[${stamp}] Appointment status changed to ${statusLabel} for ${appt.studentName}`,
        'status_change',
        appt._id,
        appt.studentNumber
      );
    }
    return res.json(appt);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to update appointment status' });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const appt = await Appointment.findById(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    const isOwner = appt.studentNumber === req.user.studentNumber;
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // Log appointment status for debugging
    console.log('[DELETE /appointments/:id] Appointment ID: ' + appt._id);
    console.log('[DELETE /appointments/:id] Status: ' + appt.status + ', StockDeducted: ' + appt.stockDeducted);
    console.log('[DELETE /appointments/:id] Items count: ' + (Array.isArray(appt.items) ? appt.items.length : 0));
    
    // Debug: Log each item's ID for ID mapping verification
    if (Array.isArray(appt.items) && appt.items.length > 0) {
      console.log('[DELETE /appointments/:id] Item IDs to be restored:');
      for (const item of appt.items) {
        console.log('  - inventoryItemId: ' + String(item.inventoryItemId).trim() + ', itemName: ' + item.itemName + ', quantity: ' + item.quantity);
      }
    }

    // Only return stock for appointments that are still Pending and have stock deducted
    if (appt.status === 'Pending' && appt.stockDeducted && Array.isArray(appt.items) && appt.items.length) {
      console.log('[DELETE /appointments/:id] Restoring inventory for ' + appt.items.length + ' item(s)...');
      try {
        for (const itemSpec of appt.items) {
          if (!itemSpec || !itemSpec.inventoryItemId) continue;

          const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
          if (!itemDoc) {
            throw new Error('Inventory item not found: ' + (itemSpec.itemName || itemSpec.inventoryItemId));
          }

          const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
          if (!leafPath) {
            throw new Error('Selected specifications are invalid for ' + itemSpec.itemName);
          }

          const qtyToRestore = Math.max(1, Number(itemSpec.quantity || 1));
          const returnedItem = await returnItemStockAtomically(itemDoc, leafPath, qtyToRestore);
          if (!returnedItem) {
            throw new Error('Failed to return stock for ' + itemSpec.itemName);
          }
        }
        console.log('[DELETE /appointments/:id] Inventory restoration successful.');
      } catch (restoreErr) {
        console.error('[DELETE /appointments/:id] Inventory restoration failed:', restoreErr.message);
        return res.status(409).json({ error: 'Failed to restore inventory: ' + (restoreErr.message || 'Unknown error') });
      }
    } else {
      // Log why restoration was skipped
      if (appt.status !== 'Pending') {
        console.log('[DELETE /appointments/:id] Skipped stock restoration: status is "' + appt.status + '", not "Pending"');
      }
      if (!appt.stockDeducted) {
        console.log('[DELETE /appointments/:id] Skipped stock restoration: stockDeducted is ' + appt.stockDeducted);
      }
      if (!Array.isArray(appt.items) || !appt.items.length) {
        console.log('[DELETE /appointments/:id] Skipped stock restoration: no items in order');
      }
    }

    await Appointment.findByIdAndDelete(req.params.id);

    await syncInventoryForAppointmentItems({ items: appt.items });

    const stamp = new Date().toISOString().slice(0, 10);
    await appendNotification(
      `[${stamp}] Appointment for ${appt.studentName} cancelled; items returned to inventory.`,
      'appointment_delete',
      appt._id,
      appt.studentNumber
    );

    return res.json({ success: true, message: 'Appointment cancelled and items returned to inventory' });
  } catch (err) {
    console.error('[DELETE /appointments/:id] Error:', err.message);
    return res.status(400).json({ error: err.message || 'Failed to delete appointment' });
  }
});

router.post('/sync-inventory', requireAuth, requireAdmin, async (_req, res) => {
  try {
    console.log('[POST /sync-inventory] Starting inventory sync for all items...');
    const items = await InventoryItem.find().select('_id name totalStock').lean();
    console.log('[POST /sync-inventory] Found ' + items.length + ' items to sync');
    
    let syncedCount = 0;
    for (const item of items) {
      try {
        const totalStockValue = Math.max(0, Number(item.totalStock || 0));
        const pendingDeduction = await getPendingOrderDeductionsForItem(item._id);
        const resultStock = Math.max(0, totalStockValue - pendingDeduction);
        
        // Detailed Sync Log: Log the full math for each item
        console.log('[Sync] Item: ' + (item.name || item._id) + ' | Total: ' + totalStockValue + ' | Pending: ' + pendingDeduction + ' | Result: ' + resultStock);
        
        await syncInventoryCurrentStockFromPendingOrders(item._id);
        syncedCount++;
      } catch (itemErr) {
        console.error('[POST /sync-inventory] Failed to sync item ' + item._id + ' (' + item.name + '):', itemErr.message);
      }
    }
    
    console.log('[POST /sync-inventory] Inventory sync completed. Successfully synced ' + syncedCount + ' out of ' + items.length + ' items');
    const inventorySnapshot = await InventoryItem.find().select('_id name category specifications currentStock quantity totalStock lowStockThreshold status').lean();
    const inventoryVersion = new Date().toISOString();
    return res.json({
      ok: true,
      syncedItems: syncedCount,
      totalItems: items.length,
      inventoryVersion: inventoryVersion,
      inventory: inventorySnapshot,
    });
  } catch (err) {
    console.error('[POST /sync-inventory] Fatal error:', err.message);
    return res.status(400).json({ error: err.message || 'Failed to sync inventory' });
  }
});

async function handleRescheduleAppointment(req, res) {
  try {
    const appt = await Appointment.findById(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    const isOwner = appt.studentNumber === req.user.studentNumber;
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // If date/time are changing, validate new slot availability
    const newDate = req.body.date || appt.date;
    const newTime = req.body.timeRange || appt.timeRange;
    const dateChanged = newDate !== appt.date || newTime !== appt.timeRange;

    if (dateChanged) {
      const config = await TimeConfig.findOne().lean();
      await ensureSlotIsAvailable(config, newDate, newTime, appt._id);
    }

    // If items changed (student modified their order), restore old stock before assigning new items
    const itemsChanged = req.body.items && 
                         Array.isArray(req.body.items) && 
                         Array.isArray(appt.items) &&
                         JSON.stringify(req.body.items.map(i => i.inventoryItemId).sort()) !== 
                         JSON.stringify(appt.items.map(i => i.inventoryItemId).sort());

    let previousItemIds = [];

    if (itemsChanged && appt.stockDeducted) {
      try {
        // Restore old inventory before assigning new items
        previousItemIds = Array.isArray(appt.items) ? appt.items.map(function(itemSpec) { return itemSpec && itemSpec.inventoryItemId; }) : [];
        await restoreAppointmentInventory(appt);
        appt.stockDeducted = false;
        
        // Deduct new items from inventory using the atomic helper shared with POST /appointments
        const inventoryUpdates = [];
        for (const itemSpec of req.body.items) {
          const itemDoc = await InventoryItem.findById(itemSpec.inventoryItemId);
          if (!itemDoc) {
            return res.status(404).json({ error: 'Inventory item not found: ' + itemSpec.itemName });
          }

          
      if (!itemDoc.specifications || !Array.isArray(itemDoc.specifications) || itemDoc.specifications.length === 0) {
        console.log('[POST /appointments] TASK 3: Item has no specifications:', {
          itemId: String(itemDoc._id),
          itemName: itemDoc.name
        });
        return res.status(400).json({ error: 'Item does not have specification structure' });
      }
            const leafPath = getSelectedLeafPath(itemDoc.specifications || [], itemSpec.selectedSpecs || {});
          if (!leafPath) {
            return res.status(400).json({ error: 'Selected specifications are invalid for ' + itemSpec.itemName });
          }

          const qtyToDeduct = Math.max(1, Number(itemSpec.quantity || 1));
          inventoryUpdates.push({ itemDoc, leafPath, qtyToDeduct, snapshot: itemDoc.toObject() });
        }

        for (const update of inventoryUpdates) {
          const updatedItem = await deductItemStockAtomically(update.itemDoc, update.leafPath, update.qtyToDeduct);
          if (!updatedItem) {
            return res.status(409).json({ error: 'Item is no longer available.' });
          }
          update.itemDoc = updatedItem;
        }
        
        appt.items = req.body.items;
        appt.stockDeducted = true;
      } catch (itemErr) {
        return res.status(409).json({ error: itemErr.message || 'Failed to update items' });
      }
    }

    // Update appointment date/time and reset status
    appt.date = newDate;
    appt.timeRange = newTime;
    appt.status = 'Pending';
    await appt.save();

    if (itemsChanged && appt.stockDeducted) {
      await syncInventoryForAppointmentItems(appt, previousItemIds);
    }

    const stamp = new Date().toISOString().slice(0, 10);
    await appendNotification(
      `[${stamp}] Appointment rescheduled for ${appt.studentName} to ${newDate} ${newTime}`,
      'reschedule',
      appt._id,
      appt.studentNumber
    );

    return res.json(appt);
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message || 'Failed to reschedule appointment' });
  }
}

router.patch('/:id/reschedule', requireAuth, handleRescheduleAppointment);
router.put('/:id/reschedule', requireAuth, handleRescheduleAppointment);

module.exports = router;



