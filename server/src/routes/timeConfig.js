const express = require('express');
const TimeConfig = require('../models/TimeConfig');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

async function getOrCreateConfig() {
  return TimeConfig.findOne();
}

router.get('/', requireAuth, async (_req, res) => {
  const cfg = await getOrCreateConfig();
  res.json(cfg || {});
});

router.patch('/', requireAuth, requireAdmin, async (req, res) => {
  const allowed = ['workStart', 'workEnd', 'breakStart', 'breakEnd', 'slotMinutes', 'dateOverrides', 'isInitialized', 'mondayEnabled', 'tuesdayEnabled', 'wednesdayEnabled', 'thursdayEnabled', 'fridayEnabled', 'saturdayEnabled', 'sundayEnabled'];
  const updates = {};
  allowed.forEach((k) => {
    if (Object.prototype.hasOwnProperty.call(req.body, k)) {
      updates[k] = req.body[k];
    }
  });

  const hasExisting = await TimeConfig.exists({});
  const cfg = await TimeConfig.findOneAndUpdate(
    {},
    { $set: updates },
    {
      new: true,
      upsert: !hasExisting && Object.keys(updates).length > 0,
      runValidators: true,
      setDefaultsOnInsert: false,
    }
  );

  if (!cfg) {
    return res.status(400).json({ error: 'No time config fields were provided.' });
  }

  res.json(cfg);
});

module.exports = router;
