(async function () {
  try {
    const { connectDb, getRegistryConnection } = require('../server/src/config/db');
    await connectDb();
    const reg = getRegistryConnection();
    const master = reg.collection('master_list');
    const ids = ['202311330','staff001'];
    for (const id of ids) {
      let rec = await master.findOne({ gc_id: id });
      console.log('ID', id, '=>', rec);
      if (!rec && id === 'staff001') {
        await master.updateOne({ gc_id: 'staff001' }, { $set: { gc_id: 'staff001', firstName: 'Francisco', lastName: 'Gomez', name: 'Gomez, Francisco', department: 'COOP Staff', role: 'Staff', status: 'Active' } }, { upsert: true });
        rec = await master.findOne({ gc_id: 'staff001' });
        console.log('Inserted staff001 =>', rec);
      }
    }
    process.exit(0);
  } catch (err) {
    console.error('ERR', err);
    process.exit(1);
  }
})();
