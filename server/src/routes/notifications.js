const express = require('express');
const NotificationLog = require('../models/NotificationLog');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function getCurrentUserKey(user) {
  if (!user) return '';
  return String(user.id || user._id || user.studentNumber || '').trim();
}

function getAdminNotificationFilter(user) {
  const studentNumber = String(user && user.studentNumber || '').trim();
  const userKey = getCurrentUserKey(user);

  return {
    $or: [
      { role: 'admin' },
      { recipientId: userKey },
      { recipientId: studentNumber },
      { studentNumber: studentNumber },
      { role: { $exists: false }, recipientId: { $exists: false } },
    ],
  };
}

router.get('/', requireAuth, async (req, res) => {
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
  const unreadOnly = String(req.query.unreadOnly || '').trim() === 'true';

  const filter = {};
  if (req.user.role !== 'admin') {
    filter.studentNumber = String(req.user.studentNumber || '').trim();
  } else if (req.query.studentNumber) {
    filter.studentNumber = String(req.query.studentNumber).trim();
  }

  filter.deletedAt = null;

  let rows = await NotificationLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  const currentStudentNumber = String(req.user.studentNumber || '').trim();
  const currentUserKey = getCurrentUserKey(req.user);

  rows = rows.map((row) => {
    const readBy = Array.isArray(row.readBy) ? row.readBy : [];
    const isRead = Boolean(
      (currentStudentNumber && readBy.includes(currentStudentNumber)) ||
      (currentUserKey && readBy.includes(currentUserKey))
    );
    return Object.assign({}, row, { isRead: isRead });
  });

  if (unreadOnly) {
    rows = rows.filter((row) => !row.isRead);
  }

  res.json(rows);
});

router.patch('/:id/read', requireAuth, async (req, res) => {
  const note = await NotificationLog.findById(req.params.id);
  if (!note) return res.status(404).json({ error: 'Notification not found' });

  if (req.user.role !== 'admin') {
    const owner = String(note.studentNumber || '').trim();
    if (!owner || owner !== String(req.user.studentNumber || '').trim()) {
      return res.status(403).json({ error: 'Forbidden' });
    }
  }

  const studentNumber = String(req.user.studentNumber || '').trim();
  if (studentNumber) {
    await NotificationLog.updateOne(
      { _id: note._id },
      { $addToSet: { readBy: studentNumber } }
    );
  }

  const updated = await NotificationLog.findById(note._id).lean();
  const readBy = Array.isArray(updated.readBy) ? updated.readBy : [];
  res.json(Object.assign({}, updated, { isRead: studentNumber ? readBy.includes(studentNumber) : false }));
});

router.patch('/read-all/me', requireAuth, async (req, res) => {
  const studentNumber = String(req.user.studentNumber || '').trim();
  if (!studentNumber) {
    return res.status(400).json({ error: 'Student number is required.' });
  }

  await NotificationLog.updateMany(
    getAdminNotificationFilter(req.user),
    { $addToSet: { readBy: studentNumber } }
  );

  return res.json({ success: true });
});

router.delete('/clear-admin', requireAuth, requireAdmin, async (req, res) => {
  const studentNumber = String(req.user.studentNumber || '').trim();
  const userKey = getCurrentUserKey(req.user);

  if (!studentNumber && !userKey) {
    return res.status(400).json({ error: 'Admin identifier is required.' });
  }

  const result = await NotificationLog.updateMany(
    getAdminNotificationFilter(req.user),
    { $addToSet: { readBy: studentNumber || userKey } }
  );

  return res.json({
    success: true,
    matchedCount: Number(result.matchedCount || result.n || 0),
    modifiedCount: Number(result.modifiedCount || result.nModified || 0),
  });
});

// Hard delete admin-targeted notifications
router.delete('/admin/clear', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await NotificationLog.deleteMany({ role: 'admin' });
    return res.json({ success: true, deletedCount: Number(result.deletedCount || result.n || 0) });
  } catch (err) {
    return res.status(400).json({ error: 'Failed to delete admin notifications' });
  }
});

// General delete route: students delete their own, admins delete all
router.delete('/', requireAuth, async (req, res) => {
  try {
    let result;
    if (req.user.role === 'admin') {
      // Admin deletes all notifications
      result = await NotificationLog.deleteMany({});
    } else {
      // Student deletes their own notifications
      const studentNumber = String(req.user.studentNumber || '').trim();
      if (!studentNumber) {
        return res.status(400).json({ error: 'Student number is required' });
      }
      result = await NotificationLog.deleteMany({ studentNumber: studentNumber });
    }
    return res.json({ success: true, deletedCount: Number(result.deletedCount || result.n || 0) });
  } catch (err) {
    return res.status(400).json({ error: 'Failed to delete notifications' });
  }
});

module.exports = router;
