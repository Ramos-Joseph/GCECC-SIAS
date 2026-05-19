const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const env = require('../config/env');
const { getRegistryConnection, getAppConnection } = require('../config/db');

const router = express.Router();

function normalizeGcId(value) {
  return String(value || '').trim();
}

function registryRoleToPortal(role) {
  const r = String(role || '').toLowerCase();
  if (!r) return 'Student';
  if (r === 'admin' || r === 'staff' || r === 'employee' || r.indexOf('staff') !== -1) return 'Staff';
  return 'Student';
}

function readPortalValue(req) {
  const sources = [req.body || {}, req.query || {}];
  const names = ['currentPortal', 'current_portal', 'portal'];
  for (const source of sources) {
    for (const name of names) {
      if (Object.prototype.hasOwnProperty.call(source, name) && source[name] != null) {
        return String(source[name]).trim();
      }
    }
    const lowerMap = Object.create(null);
    Object.keys(source).forEach((key) => {
      lowerMap[String(key).toLowerCase()] = source[key];
    });
    for (const name of names) {
      const value = lowerMap[name.toLowerCase()];
      if (value != null) return String(value).trim();
    }
  }
  return '';
}

function readSelectedRoleValue(req) {
  const sources = [req.body || {}, req.query || {}];
  const names = ['selectedRole', 'selected_role', 'portal', 'currentPortal', 'current_portal'];
  for (const source of sources) {
    for (const name of names) {
      if (Object.prototype.hasOwnProperty.call(source, name) && source[name] != null) {
        return String(source[name]).trim();
      }
    }
    const lowerMap = Object.create(null);
    Object.keys(source).forEach((key) => {
      lowerMap[String(key).toLowerCase()] = source[key];
    });
    for (const name of names) {
      const value = lowerMap[name.toLowerCase()];
      if (value != null) return String(value).trim();
    }
  }
  return '';
}

function buildPortalMismatchMessage(registryPortal) {
  if (String(registryPortal || '').toLowerCase() === 'student') {
    return 'This ID is registered as a Student. Please switch to the Student portal.';
  }
  if (String(registryPortal || '').toLowerCase() === 'staff') {
    return 'This ID is registered as Staff. Please switch to the Staff portal.';
  }
  return `Unauthorized: This is a ${registryPortal} ID. Please use the correct Sign Up page.`;
}

function registryRoleToInternalRole(role) {
  const raw = String(role || '').trim().toLowerCase();
  if (raw === 'admin' || raw === 'staff' || raw === 'employee' || raw.indexOf('staff') !== -1) {
    return 'admin';
  }
  return 'student';
}

function getRegistryMasterListCollectionSafe() {
  try {
    const registryDb = getRegistryConnection();
    return registryDb.collection('master_list');
  } catch (err) {
    console.warn('[auth] registry database unavailable:', err.message || err);
    return null;
  }
}

async function findRegistryRecordByGcId(collection, gcId) {
  const normalized = normalizeGcId(gcId);
  if (!normalized) return null;

  // Log the lookup so we can confirm the incoming ID reaches the registry query.
  // eslint-disable-next-line no-console
  console.log('[auth/verify-id] registry lookup gc_id =', normalized);

  return collection.findOne({
    $or: [
      { gc_id: normalized },
      { gc_id: Number.isNaN(Number(normalized)) ? normalized : Number(normalized) },
    ],
  });
}

async function refreshLocalUserFromRegistry(user) {
  if (!user || !user.studentNumber) {
    return { user, refreshed: false };
  }

  const masterListCollection = getRegistryMasterListCollectionSafe();
  if (!masterListCollection) {
    return { user, refreshed: false };
  }

  let registryRecord = null;
  try {
    registryRecord = await findRegistryRecordByGcId(masterListCollection, user.studentNumber);
  } catch (err) {
    console.warn('[auth/login] registry lookup failed; continuing with local data:', err.message || err);
    return { user, refreshed: false };
  }

  if (!registryRecord) {
    return { user, refreshed: false };
  }

  const nextFirstName = String(registryRecord.firstName || '').trim();
  const nextLastName = String(registryRecord.lastName || '').trim();
  const nextRole = registryRoleToInternalRole(registryRecord.role);

  const updates = {};
  if (nextFirstName && nextFirstName !== String(user.firstName || '').trim()) {
    updates.firstName = nextFirstName;
  }
  if (nextLastName && nextLastName !== String(user.lastName || '').trim()) {
    updates.lastName = nextLastName;
  }
  if (nextRole && nextRole !== String(user.role || '').trim()) {
    updates.role = nextRole;
  }

  if (!Object.keys(updates).length) {
    return { user, refreshed: false };
  }

  updates.verifiedAt = new Date();
  const updatedUser = await User.findByIdAndUpdate(user._id, { $set: updates }, { new: true });
  if (!updatedUser) {
    throw new Error('Failed to refresh local account from registry.');
  }

  return { user: updatedUser, refreshed: true };
}

/**
 * POST /auth/verify-id
 * Step A & B: Verify gc_id against gc_official_records.master_list
 * and check for duplicate accounts in local gcecc_ias_db.users
 */
router.post('/verify-id', async (req, res) => {
  try {
    const gc_id = normalizeGcId(
      req.body.gc_id || req.body.studentId || req.body.studentNumber || req.body.id || ''
    );
    const role = req.body.role;
    const selectedRole = readSelectedRoleValue(req);
    const currentPortal = readPortalValue(req);
    const requestedPortal = selectedRole || currentPortal;

    // eslint-disable-next-line no-console
    console.log('[auth/verify-id] request body =', req.body);
    // Add clear, structured logs for debugging
    console.log(`[auth/verify-id] Received ID: ${gc_id}`);
    console.log(`[auth/verify-id] Selected Role: ${selectedRole || 'unspecified'}`);
    console.log(`[auth/verify-id] Portal: ${currentPortal || 'unspecified'}`);
    
    if (!gc_id) {
      return res.status(400).json({ error: 'gc_id is required' });
    }

    // STEP A: Query gc_official_records.master_list
    const registryDb = getRegistryConnection();
    const masterListCollection = registryDb.collection('master_list');
    
    const registryRecord = await findRegistryRecordByGcId(masterListCollection, gc_id);
    
    if (!registryRecord) {
      // eslint-disable-next-line no-console
      console.log('[auth/verify-id] registry record not found for gc_id =', normalizeGcId(gc_id));
      return res.status(404).json({
        error: 'Your ID is not recognized in the Gordon College registry.',
      });
    }

    // eslint-disable-next-line no-console
    console.log('[auth/verify-id] registry record found =', {
      gc_id: registryRecord.gc_id,
      status: registryRecord.status,
      name: registryRecord.name,
      firstName: registryRecord.firstName,
      lastName: registryRecord.lastName,
      department: registryRecord.department,
      role: registryRecord.role,
    });

    // Log database role explicitly
    console.log(`[auth/verify-id] Database Role: ${String(registryRecord.role || '')}`);

    if (registryRecord.status === 'Inactive') {
      return res.status(403).json({
        error: 'This ID is no longer active. Please contact the Registrar.',
      });
    }

    // If the frontend provided a selected role, ensure it matches the registry role
    if (requestedPortal) {
      const registryPortal = registryRoleToPortal(registryRecord.role);
      const match = String(registryPortal || '').toLowerCase() === String(requestedPortal || '').toLowerCase();
      console.log(`[auth/verify-id] Match Status: ${match ? 'Success' : 'Mismatch'}`);
      if (!match) {
        // eslint-disable-next-line no-console
        console.log('[auth/verify-id] portal mismatch: registry=', registryPortal, 'requestedPortal=', requestedPortal);
        return res.status(403).json({
          error: buildPortalMismatchMessage(registryPortal),
        });
      }
    } else {
      console.log('[auth/verify-id] Match Status: portal not supplied by client (skipping strict portal check)');
    }

    // STEP B: Check for duplicate in gcecc_ias_db.users
    const existingUser = await User.findOne({ gc_id: normalizeGcId(gc_id) }).lean();
    if (existingUser) {
      // eslint-disable-next-line no-console
      console.log('[auth/verify-id] duplicate local account found for gc_id =', normalizeGcId(gc_id));
      return res.status(409).json({
        error: 'An account is already registered with this ID. Please Login.',
      });
    }

    const firstName = String(registryRecord.firstName || '').trim();
    const lastName = String(registryRecord.lastName || '').trim();
    const department = String(registryRecord.department || '').trim();
    const name = String(registryRecord.name || `${firstName} ${lastName}`).trim();
    const officialRole = String(registryRecord.role || role || 'student').trim();

    // Verification passed: return official data from registry
    return res.json({
      success: true,
      verified: true,
      gc_id: normalizeGcId(registryRecord.gc_id || gc_id),
      name,
      firstName,
      lastName,
      department,
      role: officialRole,
      message: `Verified: Welcome, ${name || 'User'} from ${department || 'Gordon College'}!`,
    });
  } catch (err) {
    console.error('[auth/verify-id] error:', err);
    return res.status(500).json({ error: 'Verification failed. Please try again.' });
  }
});

/**
 * POST /auth/signup
 * Creates a new user with verified data from the registry.
 * All fields except password should come from the verify-id response.
 */
router.post('/signup', async (req, res) => {
  try {
    const gc_id = normalizeGcId(
      req.body.gc_id || req.body.studentId || req.body.studentNumber || req.body.id || ''
    );
    const { firstName, lastName, department, password, role } = req.body;
    const selectedRole = readSelectedRoleValue(req);
    const currentPortal = readPortalValue(req);
    const requestedPortal = selectedRole || currentPortal;
    console.log('[auth/signup] request body =', {
      gc_id,
      firstName,
      lastName,
      department,
      role,
      selectedRole,
      hasPassword: !!password,
    });
    
    if (!gc_id || !firstName || !lastName || !password) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Double-check that the registry record still exists and is active
    const masterListCollection = getRegistryMasterListCollectionSafe();
    if (!masterListCollection) {
      return res.status(503).json({ error: 'Registry service is temporarily unavailable. Please try again later.' });
    }

    const registryRecord = await findRegistryRecordByGcId(masterListCollection, gc_id);
    
    if (!registryRecord) {
      console.log('[auth/signup] registry record not found for gc_id =', normalizeGcId(gc_id));
      return res.status(404).json({
        error: 'ID verification failed. Please verify again.',
      });
    }

    console.log('[auth/signup] registry record confirmed =', {
      gc_id: registryRecord.gc_id,
      status: registryRecord.status,
      department: registryRecord.department,
    });

    if (registryRecord.status === 'Inactive') {
      return res.status(403).json({
        error: 'This ID is no longer active.',
      });
    }

    // Enforce that the registry role matches the portal supplied at signup
    if (requestedPortal) {
      const registryPortal = registryRoleToPortal(registryRecord.role);
      if (String(registryPortal || '').toLowerCase() !== String(requestedPortal || '').toLowerCase()) {
        console.log('[auth/signup] portal mismatch at signup: registry=', registryPortal, 'requestedPortal=', requestedPortal);
        return res.status(403).json({ error: buildPortalMismatchMessage(registryPortal) });
      }
    }

    // Check for duplicate in local database
    const existingByGcId = await User.findOne({ gc_id: normalizeGcId(gc_id) }).lean();
    if (existingByGcId) {
      console.log('[auth/signup] duplicate gc_id found =', normalizeGcId(gc_id));
      return res.status(409).json({
        error: 'An account is already registered with this ID.',
      });
    }

    // Create unique studentNumber from gc_id (e.g., for login)
    const studentNumber = normalizeGcId(gc_id);
    const existingByStudentNumber = await User.findOne({ studentNumber }).lean();
    if (existingByStudentNumber) {
      console.log('[auth/signup] duplicate studentNumber found =', studentNumber);
      return res.status(409).json({
        error: 'An account is already registered with this ID.',
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Determine official role from registry only (do not trust frontend role)
    const registryRoleRaw = String(registryRecord.role || '').trim();
    const registryRoleLower = registryRoleRaw.toLowerCase();
    // Map registry roles to internal roles: staff/admin/employee => 'admin', otherwise 'student'
    const officialRole = (registryRoleLower === 'admin' || registryRoleLower === 'staff' || registryRoleLower === 'employee') ? 'admin' : 'student';

    // Log role before saving for verification
    console.log('Saving user with role:', officialRole, '(registry role raw:', registryRoleRaw, ')');

    // Create user with official registry data (user cannot override these)
    const user = await User.create({
      gc_id: normalizeGcId(gc_id),
      firstName: String(registryRecord.firstName || firstName || '').trim(),
      lastName: String(registryRecord.lastName || lastName || '').trim(),
      studentNumber,
      department: String(registryRecord.department || department || '').trim(),
      passwordHash,
      role: officialRole,
      verifiedAt: new Date(),
    });

    return res.status(201).json({
      success: true,
      id: user._id,
      gc_id: user.gc_id,
      firstName: user.firstName,
      lastName: user.lastName,
      department: user.department,
      studentNumber: user.studentNumber,
      role: user.role,
      message: 'Account created successfully. Redirecting to login...',
    });
  } catch (err) {
    console.error('[auth/signup] error:', err);
    return res.status(500).json({ error: 'Failed to sign up. Please try again.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const identifier = String(
      req.body.identifier || req.body.studentId || req.body.studentNumber || req.body.id || ''
    ).trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const roleHintRaw = String(req.body.role || req.body.loginRole || '').trim().toLowerCase();
    const roleHint = roleHintRaw === 'staff' || roleHintRaw === 'admin' ? 'admin' : roleHintRaw === 'student' ? 'student' : '';
    if (!password) return res.status(400).json({ error: 'Password is required.' });

    let user = null;
    if (identifier && /^\d{6,12}$/.test(identifier)) {
      user = await User.findOne({ studentNumber: identifier });
    }
    if (!user && identifier) {
      const safe = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      user = await User.findOne({ studentNumber: new RegExp(`^${safe}$`, 'i') });
    }
    if (!user && identifier && identifier.includes('@')) {
      const safe = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      user = await User.findOne({ studentNumber: new RegExp(`^${safe}$`, 'i') });
    }
    if (!user && email) {
      user = await User.findOne({ studentNumber: email.split('@')[0] });
    }
    console.log('[auth/login] lookup result =', user ? { id: String(user._id), studentNumber: user.studentNumber, role: user.role } : null);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const ok = await bcrypt.compare(password, user.passwordHash);
    console.log('[auth/login] password matched =', ok);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    try {
      const refreshResult = await refreshLocalUserFromRegistry(user);
      user = refreshResult.user;
      if (refreshResult.refreshed) {
        console.log('[auth/login] local user refreshed from registry =', {
          studentNumber: user.studentNumber,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
        });
      }
    } catch (refreshErr) {
      console.warn('[auth/login] registry refresh failed; continuing with local data:', refreshErr.message || refreshErr);
    }

    if (roleHint && user.role !== roleHint) {
      console.log('[auth/login] role mismatch =', { requested: roleHint, actual: user.role });
      return res.status(401).json({ error: 'Account role does not match selected portal.' });
    }

    const token = jwt.sign(
      { id: String(user._id), studentNumber: user.studentNumber, role: user.role },
      env.jwtSecret,
      { expiresIn: '12h' }
    );

    return res.json({
      token,
      user: user.toPublicJSON(),
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to login' });
  }
});

module.exports = router;
