const User = require('./models/User');
const Appointment = require('./models/Appointment');
const TimeConfig = require('./models/TimeConfig');
const { getRegistryConnection } = require('./config/db');

async function seedDefaultData() {
  const config = await TimeConfig.findOne();
  if (!config) {
    await TimeConfig.create({
      workStart: '08:00',
      workEnd: '17:00',
      breakStart: '11:00',
      breakEnd: '13:00',
      slotMinutes: 30,
      isInitialized: false,
      dateOverrides: {},
    });
  }

  const admin = await User.findOne({ role: 'admin' });
  const apptCount = await Appointment.countDocuments();
  if (apptCount === 0 && admin) {
    await Appointment.insertMany([
      {
        orderId: 'ab9dE42268d',
        student: admin._id,
        studentNumber: '202311330',
        studentName: 'RAMOS, Joseph Daniel B.',
        itemSummary: 'Type A Uniform (Male) - Medium - 1 Set',
        date: '2026-04-27',
        timeRange: '9:00 am - 9:30 am',
        bookedOn: '2026-04-19',
        status: 'Pending',
      },
    ]);
  }
}

async function seedRegistryMasterList() {
  try {
    const registryDb = getRegistryConnection();
    const master = registryDb.collection('master_list');
    // Ensure example entries exist for local testing
    await master.updateOne(
      { gc_id: '202311330' },
      { $setOnInsert: { gc_id: '202311330', firstName: 'Joseph Daniel', lastName: 'Ramos', name: 'Ramos, Joseph Daniel', department: 'CCS', role: 'Student', status: 'Active' } },
      { upsert: true }
    );
    await master.updateOne(
      { gc_id: 'staff001' },
      { $setOnInsert: { gc_id: 'staff001', firstName: 'Francisco', lastName: 'Gomez', name: 'Gomez, Francisco', department: 'COOP Staff', role: 'Staff', status: 'Active' } },
      { upsert: true }
    );
    // eslint-disable-next-line no-console
    console.log('[seed] Ensured registry master_list sample records');
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[seed] failed to seed registry master_list:', err.message || err);
  }
}

module.exports = { seedDefaultData, seedRegistryMasterList };
