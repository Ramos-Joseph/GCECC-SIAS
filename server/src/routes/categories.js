const express = require('express');
const Category = require('../models/Category');
const InventoryItem = require('../models/InventoryItem');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (_req, res) => {
  const rows = await Category.find().sort({ name: 1 }).lean();
  res.json(rows);
});

router.post('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    if (!name) return res.status(400).json({ error: 'Category name is required' });

    const existing = await Category.findOne({ name: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') });
    if (existing) return res.status(409).json({ error: 'Category already exists' });

    const doc = await Category.create({ name, description });
    return res.status(201).json(doc);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to create category' });
  }
});

router.patch('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ error: 'Category not found' });
    const previousName = String(category.name || '').trim();

    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();

    if (!name) return res.status(400).json({ error: 'Category name is required' });

    const duplicate = await Category.findOne({
      _id: { $ne: category._id },
      name: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'),
    });
    if (duplicate) return res.status(409).json({ error: 'Category already exists' });

    category.name = name;
    category.description = description;
    await category.save();

    if (previousName && previousName.toLowerCase() !== name.toLowerCase()) {
      await InventoryItem.updateMany(
        { category: new RegExp('^' + previousName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') },
        { $set: { category: name } }
      );
    }

    return res.json(category);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to update category' });
  }
});

router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ error: 'Category not found' });

    await InventoryItem.updateMany(
      { category: new RegExp('^' + String(category.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') },
      { $set: { category: 'Uncategorized', categoryId: null } }
    );

    await category.deleteOne();
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: 'Failed to remove category' });
  }
});

module.exports = router;
