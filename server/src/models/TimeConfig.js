const mongoose = require('mongoose');

const timeConfigSchema = new mongoose.Schema(
  {
    workStart: { type: String, default: '08:00' },
    workEnd: { type: String, default: '17:00' },
    breakStart: { type: String, default: '11:00' },
    breakEnd: { type: String, default: '13:00' },
    slotMinutes: { type: Number, default: 30 },
    dateOverrides: { type: Map, of: Object, default: {} },
    isInitialized: { type: Boolean, default: false },
    bookingEnabled: { type: Boolean, default: true },
    mondayEnabled: { type: Boolean, default: true },
    tuesdayEnabled: { type: Boolean, default: true },
    wednesdayEnabled: { type: Boolean, default: true },
    thursdayEnabled: { type: Boolean, default: true },
    fridayEnabled: { type: Boolean, default: true },
    saturdayEnabled: { type: Boolean, default: true },
    sundayEnabled: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TimeConfig', timeConfigSchema);
