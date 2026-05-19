const mongoose = require('mongoose');

function computeStatus(quantity, lowStockThreshold) {
  if (quantity <= 0) return 'nostock';
  if (quantity <= lowStockThreshold) return 'lowstock';
  return 'instock';
}

const inventoryItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
    variant: { type: String, default: '', trim: true },
    size: { type: String, default: '', trim: true },
    description: { type: String, default: '' },
    attributes: { type: mongoose.Schema.Types.Mixed, default: {} },
    specifications: { type: [mongoose.Schema.Types.Mixed], default: [] },
    currentStock: { type: Number, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 10, min: 0 },
    status: { type: String, enum: ['instock', 'lowstock', 'nostock'], default: 'instock' },
  },
  { timestamps: true, strict: false }
);

inventoryItemSchema.pre('save', function () {
  this.currentStock = Number.isFinite(Number(this.currentStock)) ? Math.max(0, Number(this.currentStock)) : 0;
  this.status = computeStatus(this.currentStock, this.lowStockThreshold);
});

module.exports = mongoose.model('InventoryItem', inventoryItemSchema);
