const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/User');

const router = express.Router();

router.get('/', async (_req, res) => {
  try {
    const users = await User.find().sort({ studentNumber: 1 });
    return res.json(users.map((u) => u.toPublicJSON()));
  } catch (err) {
    return res.status(500).json({ error: 'Could not load users.' });
  }
});

router.get('/:studentId', async (req, res) => {
  try {
    const studentId = String(req.params.studentId || '').trim();
    const user = await User.findOne({ studentNumber: studentId });
    if (!user) return res.status(404).json({ error: 'User not found.' });
    return res.json(user.toPublicJSON());
  } catch (err) {
    return res.status(500).json({ error: 'Could not load user.' });
  }
});

router.post('/', async (req, res) => {
  try {
    const studentId = String(
      req.body.studentId || req.body.studentNumber || req.body.id || ''
    ).trim();
    const firstNameRaw = String(req.body.firstName || '').trim();
    const lastNameRaw = String(req.body.lastName || '').trim();
    const fullName = String(req.body.fullName || '').trim();
    const password = String(req.body.password || '');

    if (!studentId || !password) {
      return res.status(400).json({ error: 'studentId and password are required.' });
    }
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

    const exists = await User.findOne({ studentNumber: studentId });
    if (exists) {
      return res.status(409).json({ error: 'That student number is already registered.' });
    }

    let firstName = firstNameRaw;
    let lastName = lastNameRaw;
    if (!firstName || !lastName) {
      const chunks = fullName.split(',');
      lastName = lastName || (chunks[0] || '').trim() || 'Student';
      firstName = firstName || (chunks.slice(1).join(',') || '').trim() || 'User';
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      gc_id: studentId,
      firstName,
      lastName,
      studentNumber: studentId,
      passwordHash,
      role: 'student',
    });
    return res.status(201).json(user.toPublicJSON());
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({ error: 'That student number is already registered.' });
    }
    // Log the error to aid debugging
    // eslint-disable-next-line no-console
    console.error('[users] registration error:', err && err.stack ? err.stack : err);
    return res.status(500).json({ error: 'Registration failed.' });
  }
});

module.exports = router;
