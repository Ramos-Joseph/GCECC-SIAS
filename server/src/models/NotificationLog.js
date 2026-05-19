const mongoose = require('mongoose');

const notificationLogSchema = new mongoose.Schema(
  {
    message: { type: String, required: true, trim: true },
    eventType: { type: String, default: 'appointment', trim: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    role: { type: String, default: '', trim: true },
    recipientId: { type: String, default: '', trim: true },
    studentNumber: { type: String, default: '', trim: true },
    readBy: { type: [String], default: [] },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationLogSchema.index({ createdAt: -1 });
notificationLogSchema.index({ studentNumber: 1, createdAt: -1 });
notificationLogSchema.index({ role: 1, recipientId: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationLog', notificationLogSchema);
