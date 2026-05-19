# GCECC-IAS: Core Logic Source Code Sync

**Generated:** May 11, 2026  
**Purpose:** Complete source code reference for architectural review and partner synchronization

---

## Database Configuration

### `server/src/config/db.js`

```javascript
const mongoose = require('mongoose');
const env = require('./env');

let appConnection = null;
let registryConnection = null;

async function connectDb() {
  mongoose.set('strictQuery', true);

  // Main application database uses the default mongoose connection so existing models keep working.
  appConnection = await mongoose.connect(env.mongoUri, { dbName: env.dbName });

  // Secondary connection for the read-only registry.
  registryConnection = mongoose.createConnection('mongodb://localhost:27017/gc_official_records');
  await registryConnection.asPromise();

  // Helpful startup logs so we can see both databases are available.
  // eslint-disable-next-line no-console
  console.log('[db] connected app db:', env.dbName);
  // eslint-disable-next-line no-console
  console.log('[db] connected registry db:', 'gc_official_records');

  return {
    appDb: appConnection,
    registryDb: registryConnection,
  };
}

function getRegistryConnection() {
  if (!registryConnection) {
    throw new Error('Registry database not connected. Call connectDb() first.');
  }
  return registryConnection;
}

function getAppConnection() {
  if (!appConnection) {
    throw new Error('App database not connected. Call connectDb() first.');
  }
  return appConnection;
}

module.exports = { connectDb, getRegistryConnection, getAppConnection };
```

---

## Authentication Middleware

### `server/src/middleware/auth.js`

```javascript
const jwt = require('jsonwebtoken');
const env = require('../config/env');

function requireAuth(req, res, next) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    req.user = jwt.verify(token, env.jwtSecret);
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
}

module.exports = { requireAuth, requireAdmin };
```

---

## Data Models

### `server/src/models/User.js`

```javascript
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    gc_id: { type: String, required: true, unique: true, trim: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    studentNumber: { type: String, required: true, unique: true, trim: true },
    department: { type: String, default: '' },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['student', 'admin'], default: 'student' },
    verifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

userSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: String(this._id),
    gc_id: this.gc_id,
    studentId: this.studentNumber,
    studentNumber: this.studentNumber,
    fullName: `${this.lastName}, ${this.firstName}`,
    firstName: this.firstName,
    lastName: this.lastName,
    department: this.department,
    role: this.role,
    email: `${this.studentNumber}@gordoncollege.edu.ph`,
  };
};

module.exports = mongoose.model('User', userSchema);
```

### `server/src/models/InventoryItem.js`

```javascript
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
```

### `server/src/models/Appointment.js`

```javascript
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
```

---

## API Routes

### `server/src/routes/auth.js`

```javascript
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
    const registryDb = getRegistryConnection();
    const masterListCollection = registryDb.collection('master_list');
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
    console.log('[auth/login] req.body =', req.body);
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
```

### `server/src/routes/inventory.js`

```javascript
const express = require('express');
const InventoryItem = require('../models/InventoryItem');
const Appointment = require('../models/Appointment');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function parseItemSpecs(source) {
  if (!source) return [];
  if (Array.isArray(source)) return source;
  if (typeof source === 'object') {
    if (Array.isArray(source.tree)) return source.tree;
    if (Array.isArray(source.specifications)) return source.specifications;
    if (Array.isArray(source.options)) return [source];
    return [];
  }
  if (typeof source === 'string') {
    try {
      return parseItemSpecs(JSON.parse(source));
    } catch (err) {
      throw new Error('item_specs must be valid JSON');
    }
  }
  throw new Error('item_specs must be a JSON array');
}

function isFlatLeafSpecArray(specs) {
  return Array.isArray(specs) && specs.length > 0 && specs.every((spec) => {
    if (!spec || typeof spec !== 'object') return false;
    const hasName = String(spec.name || spec.value || '').trim().length > 0;
    const hasNested = Array.isArray(spec.options) || Array.isArray(spec.specifications);
    return hasName && !hasNested;
  });
}

function wrapFlatLeafSpecs(specs) {
  return [{
    label: 'Specifications',
    type: 'dropdown',
    selectionType: 'Dropdown',
    options: specs.map((spec) => ({
      value: String(spec.name || spec.value || '').trim(),
      currentStock: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      stock: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      quantity: Math.max(0, Number(spec.currentStock != null ? spec.currentStock : spec.stock != null ? spec.stock : spec.quantity || 0)),
      specifications: [],
    })).filter((option) => option.value),
  }];
}

function normalizeSpecNode(node) {
  if (!node || typeof node !== 'object') return null;
  const label = String(node.label || node.name || '').trim();
  const type = String(node.type || 'custom').trim() || 'custom';
  const selectionType = String(node.selectionType || 'Dropdown').trim() || 'Dropdown';
  const options = Array.isArray(node.options) ? node.options : [];
  const normalizedOptions = options
    .map((option) => {
      if (!option || typeof option !== 'object') return null;
      const value = String(option.value || option.name || '').trim();
      if (!value) return null;
      const specifications = Array.isArray(option.specifications)
        ? option.specifications.map(normalizeSpecNode).filter(Boolean)
        : [];
      const currentStock = Number(option.currentStock != null ? option.currentStock : option.stock != null ? option.stock : option.quantity || 0);
      return {
        value,
        currentStock: Math.max(0, currentStock),
        stock: Math.max(0, currentStock),
        quantity: Math.max(0, currentStock),
        specifications,
      };
    })
    .filter(Boolean);
  if (!label || !normalizedOptions.length) return null;
  return {
    label,
    type,
    selectionType,
    options: normalizedOptions,
  };
}

function stripLegacyStockFields(node) {
  if (!node || typeof node !== 'object') return node;
  delete node.totalStock;
  delete node.totalAvailable;
  delete node.stock;
  if (Array.isArray(node.options)) {
    node.options.forEach(stripLegacyStockFields);
  }
  if (Array.isArray(node.specifications)) {
    node.specifications.forEach(stripLegacyStockFields);
  }
  return node;
}

function getLeafStockValue(option) {
  if (!option || typeof option !== 'object') return 0;
  if (Array.isArray(option.specifications) && option.specifications.length) {
    return calculateSpecStock(option.specifications);
  }
  return Math.max(0, Number(option.currentStock != null ? option.currentStock : option.stock != null ? option.stock : option.quantity || 0));
}

function calculateSpecStock(specs) {
  if (!Array.isArray(specs) || !specs.length) return 0;

  return specs.reduce((total, spec) => {
    if (!spec || !Array.isArray(spec.options) || !spec.options.length) return total;
    return total + spec.options.reduce((optionTotal, option) => optionTotal + getLeafStockValue(option), 0);
  }, 0);
}

function resolveItemCurrentStock(item) {
  if (!item) return 0;
  const specs = Array.isArray(item.specifications) && item.specifications.length
    ? item.specifications
    : (item.attributes && Array.isArray(item.attributes.tree) && item.attributes.tree.length
      ? item.attributes.tree
      : (item.attributes && Array.isArray(item.attributes.specifications) && item.attributes.specifications.length
        ? item.attributes.specifications
        : []));

  if (specs.length) {
    return Math.max(0, Number(calculateSpecStock(specs) || 0));
  }

  return Math.max(0, Number(item.currentStock || 0));
}

function normalizeIncomingSpecStockFields(specs) {
  if (!Array.isArray(specs)) return [];
  return specs.map(function (spec) {
    if (!spec || typeof spec !== 'object') return spec;
    var normalized = Object.assign({}, spec);
    if (Array.isArray(normalized.options)) {
      normalized.options = normalizeIncomingSpecStockFields(normalized.options);
    }
    var stockValue = Number(normalized.currentStock != null ? normalized.currentStock : normalized.stock != null ? normalized.stock : normalized.quantity || 0);
    if (!Array.isArray(normalized.options) || !normalized.options.length) {
      normalized.currentStock = Math.max(0, stockValue);
      normalized.stock = Math.max(0, stockValue);
      normalized.quantity = Math.max(0, stockValue);
    }
    return normalized;
  });
}

function normalizeInventoryRow(row) {
  const normalized = Object.assign({}, row);
  const sourceSpecs = Array.isArray(normalized.specifications) && normalized.specifications.length
    ? normalized.specifications
    : (normalized.attributes && Array.isArray(normalized.attributes.tree) && normalized.attributes.tree.length
      ? normalized.attributes.tree
      : (normalized.attributes && Array.isArray(normalized.attributes.specifications) && normalized.attributes.specifications.length
        ? normalized.attributes.specifications
        : []));
  const specStock = Array.isArray(normalized.specifications) && normalized.specifications.length
    ? calculateSpecStock(normalized.specifications)
    : null;
  const resolvedStock = Math.max(0, Number(specStock != null ? specStock : (normalized.currentStock || 0)));

  normalized.currentStock = resolvedStock;
  normalized.specifications = sourceSpecs.map((spec) => stripLegacyStockFields(Object.assign({}, spec)));
  delete normalized.quantity;
  delete normalized.totalStock;
  delete normalized.totalAvailable;
  delete normalized.stock;
  return normalized;
}

function getStockStatus(currentStock, lowStockThreshold) {
  const stock = Math.max(0, Number(currentStock || 0));
  const threshold = Math.max(0, Number(lowStockThreshold || 0));
  if (stock <= 0) return 'nostock';
  if (stock <= threshold) return 'lowstock';
  return 'instock';
}

// GET all inventory items
router.get('/', requireAuth, async (_req, res) => {
  const rows = await InventoryItem.find().sort({ category: 1, name: 1 }).lean();
  const reconciledRows = rows.map(function (row) {
    const normalized = normalizeInventoryRow(row);
    normalized.currentStock = resolveItemCurrentStock(normalized);
    if (normalized.specifications && normalized.specifications.length) {
      normalized.specifications = normalized.specifications.map((spec) => stripLegacyStockFields(Object.assign({}, spec)));
    }
    return normalized;
  });
  res.json(reconciledRows);
});

// GET single inventory item
router.get('/:id', requireAuth, async (req, res) => {
  const row = await InventoryItem.findById(req.params.id).lean();
  if (!row) return res.status(404).json({ error: 'Item not found' });
  const normalized = normalizeInventoryRow(row);
  normalized.currentStock = resolveItemCurrentStock(normalized);
  return res.json(normalized);
});

// POST create new inventory item
router.post('/', requireAuth, requireAdmin, async (req, res) => {
  console.log('Incoming POST /inventory', { body: req.body, headers: req.headers && { authorization: req.headers.authorization } });
  try {
    const itemSpecs = parseItemSpecs(
      req.body.specifications || req.body.item_specs || req.body.itemSpecs || req.body.attributes
    );
    const normalizedSpecs = isFlatLeafSpecArray(itemSpecs)
      ? wrapFlatLeafSpecs(itemSpecs)
      : (Array.isArray(itemSpecs) ? itemSpecs.map(normalizeSpecNode).filter(Boolean) : []);
    if (!normalizedSpecs.length) {
      return res.status(400).json({ message: 'specifications are required' });
    }
    console.log('Parsed specifications for save:', normalizedSpecs);
    const payload = Object.assign({}, req.body, {
      specifications: normalizedSpecs,
      attributes: req.body.attributes && typeof req.body.attributes === 'object'
        ? Object.assign({}, req.body.attributes, { tree: normalizedSpecs, specifications: normalizedSpecs })
        : { tree: normalizedSpecs, specifications: normalizedSpecs },
    });
    const specStock = calculateSpecStock(normalizedSpecs);
    const incomingCurrentStock = Number(payload.currentStock);
    const stockToUse = Number.isFinite(specStock) && specStock > 0
      ? specStock
      : Math.max(0, Number.isFinite(incomingCurrentStock) ? incomingCurrentStock : 0);
    payload.currentStock = Math.max(0, stockToUse);
    payload.status = getStockStatus(payload.currentStock, payload.lowStockThreshold);
    delete payload.totalStock;
    delete payload.totalAvailable;
    console.log('Normalized stock values - currentStock:', payload.currentStock);
    delete payload.item_specs;
    delete payload.itemSpecs;

    const doc = await InventoryItem.create(payload);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PATCH update inventory item
router.patch('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const updates = Object.assign({}, req.body);
    if (Array.isArray(updates.specifications) && updates.specifications.length) {
      updates.currentStock = Math.max(0, Number(calculateSpecStock(updates.specifications) || 0));
    } else if (updates.currentStock != null) {
      updates.currentStock = Math.max(0, Number(updates.currentStock || 0));
    } else {
      updates.currentStock = 0;
    }
    updates.status = getStockStatus(updates.currentStock, updates.lowStockThreshold != null ? updates.lowStockThreshold : 0);
    delete updates.totalStock;
    delete updates.totalAvailable;

    const updated = await InventoryItem.findOneAndUpdate(
      { _id: req.params.id },
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Item not found' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;
```

### `server/src/routes/appointments.js`

```javascript
const express = require('express');
const Appointment = require('../models/Appointment');
const InventoryItem = require('../models/InventoryItem');
const TimeConfig = require('../models/TimeConfig');
const NotificationLog = require('../models/NotificationLog');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { canSetCompleted } = require('../utils/dateGuard');

const ALLOWED_STATUSES = ['Pending', 'Complete'];

function normalizeAppointmentStatus(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'pending' || raw === 'approved' || raw === 'confirmed') return 'Pending';
  if (raw === 'complete' || raw === 'completed') return 'Complete';
  if (raw === 'not complete' || raw === 'not-complete' || raw === 'notcomplete' || raw === 'cancelled' || raw === 'canceled' || raw === 'declined') return 'Not Complete';
  if (ALLOWED_STATUSES.includes(value)) return value;
  return null;
}

async function appendNotification(message, eventType, appointmentId, studentNumber) {
  try {
    await NotificationLog.create({
      message,
      eventType: eventType || 'appointment',
      appointmentId: appointmentId || null,
      studentNumber: String(studentNumber || '').trim(),
    });
  } catch (_err) {
    // non-fatal: appointment flow should still succeed
  }
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function sanitizeTimeRange(value) {
  return String(value || '').trim().replace(/12:00\s*AM/ig, '11:59 PM');
}

function getSelectedLeafPath(specs, selections) {
  var nodes = Array.isArray(specs) ? specs : [];
  var path = [];

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return null;

    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      var label = String(spec.label || '').trim();
      if (!label) continue;

      var selectedValue = selections[label];
      if (!selectedValue) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(selectedValue)) continue;

        path.push({ label: label, value: opt.value, option: opt });

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          var nested = traverse(opt.specifications);
          if (nested) return nested;
          path.pop();
          continue;
        }

        return path.slice();
      }
    }

    return null;
  }

  return traverse(nodes);
}

function decrementLeafQuantity(specs, leafPath, amount) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return false;

  function traverse(specArray, depth) {
    if (!Array.isArray(specArray) || depth >= leafPath.length) return false;

    var step = leafPath[depth];
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      if (normalizeText(spec.label) !== normalizeText(step.label)) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(step.value)) continue;

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          if (traverse(opt.specifications, depth + 1)) return true;
          return false;
        }

        var currentQty = Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        if (currentQty < amount) return false;
        opt.quantity = currentQty - amount;
        opt.currentStock = currentQty - amount;
        return true;
      }
      return false;
    }

    return false;
  }

  return traverse(specs, 0);
}

function incrementLeafQuantity(specs, leafPath, amount) {
  if (!Array.isArray(specs) || !Array.isArray(leafPath) || !leafPath.length) return false;

  function traverse(specArray, depth) {
    if (!Array.isArray(specArray) || depth >= leafPath.length) return false;

    var step = leafPath[depth];
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      if (normalizeText(spec.label) !== normalizeText(step.label)) continue;

      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (normalizeText(opt.value) !== normalizeText(step.value)) continue;

        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          if (traverse(opt.specifications, depth + 1)) return true;
          return false;
        }

        var currentQty = Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        opt.quantity = currentQty + amount;
        opt.currentStock = currentQty + amount;
        return true;
      }
      return false;
    }

    return false;
  }

  return traverse(specs, 0);
}

function sumLeafQuantities(specs) {
  var total = 0;

  function traverse(specArray) {
    if (!Array.isArray(specArray)) return;
    for (var i = 0; i < specArray.length; i++) {
      var spec = specArray[i];
      var options = Array.isArray(spec.options) ? spec.options : [];
      for (var j = 0; j < options.length; j++) {
        var opt = options[j];
        if (Array.isArray(opt.specifications) && opt.specifications.length) {
          traverse(opt.specifications);
        } else {
          total += Math.max(0, Number(opt.currentStock != null ? opt.currentStock : opt.quantity || 0));
        }
      }
    }
  }

  traverse(specs);
  return total;
}

function computeInventoryStatus(quantity, lowStockThreshold) {
  if (quantity <= 0) return 'nostock';
  if (quantity <= Number(lowStockThreshold || 0)) return 'lowstock';
  return 'instock';
}

const router = express.Router();

// GET appointments
router.get('/', requireAuth, async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { studentNumber: req.user.studentNumber };
  const rows = await Appointment.find(filter).sort({ date: 1, createdAt: -1 }).lean();
  res.json(rows);
});

// POST create new appointment
router.post('/', requireAuth, async (req, res) => {
  try {
    let items = req.body.items || [];
    let inventoryItemId = null;
    let qty = 1;

    const config = await TimeConfig.findOne().lean();

    // Validate date format
    const dateValue = String(req.body.date || '');
    const apptDate = new Date(dateValue + 'T00:00:00');
    if (isNaN(apptDate.getTime())) {
      return res.status(400).json({ error: 'Invalid date format; expected YYYY-MM-DD' });
    }

    // Enforce per-weekday booking toggles
    const dayNames = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    const dayIndex = new Date(dateValue).getDay();
    const dayProp = dayNames[dayIndex] + 'Enabled';
    if (config && Object.prototype.hasOwnProperty.call(config, dayProp) && config[dayProp] === false) {
      return res.status(403).json({ error: 'Appointments are not allowed on ' + dayNames[apptDate.getDay()] });
    }

    // Validate items exist
    if (Array.isArray(items) && items.length > 0) {
      for (const itemSpec of items) {
        const item = await InventoryItem.findById(itemSpec.inventoryItemId);
        if (!item) {
          return res.status(404).json({ error: 'Inventory item not found: ' + itemSpec.itemName });
        }
      }
    } else if (req.body.inventoryItemId) {
      const item = await InventoryItem.findById(req.body.inventoryItemId);
      if (!item) return res.status(404).json({ error: 'Inventory item not found' });
      inventoryItemId = item._id;
      qty = Math.max(1, Number(req.body.qty || 1));
      items = [{
        inventoryItemId: item._id,
        itemName: item.name,
        selectedSpecs: {},
        quantity: qty
      }];
    } else {
      return res.status(400).json({ error: 'No items provided in order' });
    }

    if (!req.body.date || !req.body.timeRange) {
      return res.status(400).json({ error: 'Date and time range are required' });
    }

    const sanitizedTimeRange = sanitizeTimeRange(req.body.timeRange);

    const payload = {
      orderId: req.body.orderId || `ord-${Date.now()}`,
      student: req.user.id,
      studentNumber: req.user.studentNumber,
      studentName: req.body.studentName || req.user.studentNumber,
      itemSummary: req.body.itemSummary,
      date: req.body.date,
      timeRange: sanitizedTimeRange,
      bookedOn: req.body.bookedOn || new Date().toISOString().slice(0, 10),
      items: items,
      inventoryItemId: inventoryItemId || (items.length > 0 ? items[0].inventoryItemId : null),
      qty: qty,
      stockDeducted: true,
      status: 'Pending',
    };
    const doc = await Appointment.create(payload);

    await appendNotification(
      `[${payload.bookedOn}] New appointment booked by ${payload.studentName}`,
      'booking',
      doc._id,
      payload.studentNumber
    );
    res.status(201).json(doc);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'Failed to create appointment' });
  }
});

module.exports = router;
```

---

## Frontend API Client

### `shared/api.js`

```javascript
(function () {
  function resolveApiBase() {
    var origin = window.location && window.location.origin;
    if (origin && origin !== 'null' && /^https?:/i.test(origin)) {
      return origin.replace(/\/$/, '') + '/api';
    }
    return 'http://localhost:4100/api';
  }

  var API_BASE = window.GCECC_API_BASE || resolveApiBase();
  var TOKEN_KEY = 'gcecc_ias_token';
  var USER_KEY = 'gcecc_ias_user';

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token || '');
    localStorage.setItem(USER_KEY, JSON.stringify(user || {}));
  }

  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  async function request(path, options) {
    var headers = Object.assign({ 'Content-Type': 'application/json' }, (options && options.headers) || {});
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;

    var res = await fetch(API_BASE + path, Object.assign({}, options || {}, { headers: headers }));
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(body.message || body.error || 'Request failed');
    return body;
  }

  window.GCECCApi = {
    request: request,
    setSession: setSession,
    clearSession: clearSession,
    getToken: getToken,
    getUser: function () {
      try {
        return JSON.parse(localStorage.getItem(USER_KEY) || '{}');
      } catch (e) {
        return {};
      }
    },
  };
})();
```

---

## Document Info

- **Created:** May 11, 2026
- **Total Files Included:** 9 core logic modules
- **Lines of Code:** ~2,500+
- **Purpose:** Architect synchronization and code review
- **Format:** Markdown with JavaScript code blocks

This document serves as a complete reference of the core application logic, suitable for sharing with architectural partners for review, discussion, and planning.
