const { connectDb, getRegistryConnection } = require('../server/src/config/db');

async function ensureRecord(master, record) {
  await master.updateOne(
    { gc_id: record.gc_id },
    { $set: record },
    { upsert: true }
  );
}

async function callVerify(gcId, currentPortal) {
  const res = await fetch('http://localhost:4100/api/auth/verify-id?currentPortal=' + encodeURIComponent(currentPortal), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gc_id: gcId }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  await connectDb();
  const registryDb = getRegistryConnection();
  const master = registryDb.collection('master_list');

  await ensureRecord(master, {
    gc_id: 'teststu01',
    firstName: 'Joseph',
    lastName: 'Cruz',
    name: 'Cruz, Joseph',
    department: 'CCS',
    role: 'Student',
    status: 'Active',
  });

  await ensureRecord(master, {
    gc_id: 'teststaff01',
    firstName: 'Francisco',
    lastName: 'Dela Cruz',
    name: 'Dela Cruz, Francisco',
    department: 'COOP Staff',
    role: 'Staff',
    status: 'Active',
  });

  const tests = [
    ['teststu01', 'Staff'],
    ['teststaff01', 'Student'],
    ['teststu01', 'Student'],
    ['teststaff01', 'Staff'],
  ];

  for (const [gcId, portal] of tests) {
    const result = await callVerify(gcId, portal);
    console.log(JSON.stringify({ gcId, portal, status: result.status, body: result.body }, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});