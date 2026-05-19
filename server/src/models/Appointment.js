const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, trim: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    studentNumber: { type: String, required: true, trim: true },
    studentName: { type: String, required: true, trim: true },
    itemSummary: { type: String, required: true, trim: true },
    date: { type: String, required: true },
    timeRange: { type: String, required: true },
    bookedOn: { type: String, required: true },
    items: [{
      inventoryItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true },
      itemName: { type: String, required: true },
      selectedSpecs: { type: mongoose.Schema.Types.Mixed, default: {} },
      quantity: { type: Number, required: true, min: 1 }
    }],
    inventoryItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', default: null },
    qty: { type: Number, default: 1, min: 1 },
    stockDeducted: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['Pending', 'Complete', 'Not Complete'],
      default: 'Pending',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Appointment', appointmentSchema);
