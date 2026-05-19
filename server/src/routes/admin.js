const express = require('express');
const InventoryItem = require('../models/InventoryItem');
const Appointment = require('../models/Appointment');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getRegistryConnection } = require('../config/db');

const router = express.Router();

async function isRegistryReachable() {
  try {
    const registryConnection = getRegistryConnection();
    if (!registryConnection || registryConnection.readyState !== 1) {
      return false;
    }

    await registryConnection.db.admin().ping();
    return true;
  } catch (err) {
    console.warn('[admin/dashboard-stats] registry health check failed:', err.message || err);
    return false;
  }
}

router.get('/dashboard-stats', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const next7Days = new Date(now);
    next7Days.setDate(next7Days.getDate() + 7);

    const [inventorySummary, pendingNext7Days, completeThisMonth, registryHealthy] = await Promise.all([
      InventoryItem.aggregate([
        {
          $group: {
            _id: null,
            totalItems: { $sum: 1 },
            lowStockItems: {
              $sum: { $cond: [{ $eq: ['$status', 'lowstock'] }, 1, 0] },
            },
            noStockItems: {
              $sum: { $cond: [{ $eq: ['$status', 'nostock'] }, 1, 0] },
            },
          },
        },
      ]),
      Appointment.countDocuments({
        status: 'Pending',
        date: { $gte: now.toISOString().slice(0, 10), $lte: next7Days.toISOString().slice(0, 10) },
      }),
      Appointment.countDocuments({
        status: 'Complete',
        date: { $gte: monthStart.toISOString().slice(0, 10), $lte: monthEnd.toISOString().slice(0, 10) },
      }),
      isRegistryReachable(),
    ]);

    const inventoryRow = Array.isArray(inventorySummary) && inventorySummary.length ? inventorySummary[0] : null;

    return res.json({
      inventory: {
        totalItems: Number(inventoryRow && inventoryRow.totalItems) || 0,
        lowstockItems: Number(inventoryRow && inventoryRow.lowStockItems) || 0,
        nostockItems: Number(inventoryRow && inventoryRow.noStockItems) || 0,
      },
      appointments: {
        pendingNext7Days,
        completeThisMonth,
      },
      registryHealthy,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load dashboard stats.' });
  }
});

module.exports = router;