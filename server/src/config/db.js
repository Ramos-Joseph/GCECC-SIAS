const mongoose = require('mongoose');
const env = require('./env');

let appConnection = null;
let registryConnection = null;

async function connectDb() {
  mongoose.set('strictQuery', true);

  const connectionOptions = {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    family: 4,
  };

  // Main application database uses the default mongoose connection so existing models keep working.
  appConnection = await mongoose.connect(env.mongoUri, {
    ...connectionOptions,
    dbName: env.dbName,
  });

  // Secondary connection for the read-only registry.
  registryConnection = mongoose.createConnection(env.registryMongoUri, connectionOptions);
  await registryConnection.asPromise();

  registryConnection.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('[db] registry connection error:', err.message || err);
  });

  const registrySource =
    env.registryMongoUri.includes('localhost') || env.registryMongoUri.includes('127.0.0.1')
      ? 'local'
      : 'remote';

  // Helpful startup logs so we can see both databases are available.
  // eslint-disable-next-line no-console
  console.log('[db] connected app db:', env.dbName);
  // eslint-disable-next-line no-console
  console.log('[db] connected registry db source:', registrySource);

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
