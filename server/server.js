const fs = require('fs');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const env = require('./src/config/env');
const { connectDb } = require('./src/config/db');
const { seedDefaultData } = require('./src/seed');
const app = require('./src/app');
const User = require('./src/models/User');
const Appointment = require('./src/models/Appointment');
const InventoryItem = require('./src/models/InventoryItem');

const projectRoot = path.resolve(__dirname, '..');

function firstExisting(paths) {
  for (const rel of paths) {
    const full = path.join(projectRoot, rel);
    if (fs.existsSync(full)) return `/${rel.replace(/\\/g, '/')}`;
  }
  return null;
}

function setupStaticMiddleware() {
  // Serve the whole frontend project and explicit aliases used in GCCAS-like paths.
  app.use(express.static(projectRoot));
  app.use('/pages', express.static(path.join(projectRoot, 'src', 'pages')));
  app.use('/src/pages', express.static(path.join(projectRoot, 'src', 'pages')));
  app.use('/assets', express.static(path.join(projectRoot, 'src', 'assets')));

  app.get('/', (_req, res) => {
    const loginTarget = firstExisting([
      path.join('src', 'pages', 'loginPage', 'loginPage_gccas.html'),
      path.join('pages', 'loginPage', 'loginPage_gccas.html'),
      path.join('loginPage', 'loginPage.html'),
    ]);

    if (!loginTarget) {
      return res.status(404).send('Login page not found.');
    }
    return res.redirect(loginTarget);
  });
}

function setupChangePasswordRoute() {
  const handler = async (req, res) => {
    try {
      const studentId = String(
        req.body.identifier ||
          req.body.student_id ||
          req.body.studentId ||
          req.body.studentNumber ||
          ''
      ).trim();
      const currentPassword = String(req.body.currentPassword || '');
      const newPassword = String(req.body.newPassword || '');
      const confirmNewPassword = String(req.body.confirmNewPassword || '');

      if (!studentId || !currentPassword || !newPassword || !confirmNewPassword) {
        return res.status(400).json({
          error: 'identifier, currentPassword, newPassword, and confirmNewPassword are required.',
        });
      }

      let user = null;
      if (/^\d{6,12}$/.test(studentId)) {
        user = await User.findOne({ studentNumber: studentId });
      }
      if (!user && studentId.includes('@')) {
        user = await User.findOne({ studentNumber: studentId.split('@')[0] });
      }
      if (!user) {
        const safe = studentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        user = await User.findOne({ studentNumber: new RegExp(`^${safe}$`, 'i') });
      }
      if (!user) return res.status(404).json({ error: 'Student/Staff ID not found.' });

      const currentOk = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!currentOk) {
        return res.status(400).json({ error: 'Current password incorrect.' });
      }

      if (newPassword !== confirmNewPassword) {
        return res.status(400).json({ error: 'New passwords do not match.' });
      }
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters.' });
      }

      user.passwordHash = await bcrypt.hash(newPassword, 10);
      await user.save();
      return res.json({ ok: true, message: 'Password updated successfully.' });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to change password.' });
    }
  };

  app.post('/change-password', handler);
  app.post('/api/change-password', handler);
}

async function verifyDatabaseSync() {
  const [userCount, appointmentCount, inventoryCount] = await Promise.all([
    User.countDocuments(),
    Appointment.countDocuments(),
    InventoryItem.countDocuments(),
  ]);

  // eslint-disable-next-line no-console
  console.log(
    `MongoDB sync OK [db=${env.dbName}] users=${userCount} appointments=${appointmentCount} inventory=${inventoryCount}`
  );
}

async function start() {
  try {
    await connectDb();
    setupStaticMiddleware();
    setupChangePasswordRoute();
    const [userCount, appointmentCount, inventoryCount] = await Promise.all([
      User.countDocuments(),
      Appointment.countDocuments(),
      InventoryItem.countDocuments(),
    ]);

    if (userCount === 0 && appointmentCount === 0 && inventoryCount === 0) {
      try {
        await seedDefaultData();
        const { seedRegistryMasterList } = require('./src/seed');
        if (typeof seedRegistryMasterList === 'function') {
          await seedRegistryMasterList();
        }
      } catch (seedErr) {
        // eslint-disable-next-line no-console
        console.error('Seed step failed, continuing with server startup:', seedErr);
      }
    }
    try {
      await verifyDatabaseSync();
    } catch (syncErr) {
      // eslint-disable-next-line no-console
      console.error('Database sync check failed, continuing with server startup:', syncErr);
    }
    app.listen(env.port, () => {
      // eslint-disable-next-line no-console
      console.log(`GCECC-IAS server running on http://localhost:${env.port}`);
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

start();
