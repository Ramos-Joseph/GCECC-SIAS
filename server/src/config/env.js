const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

module.exports = {
  port: process.env.PORT || 5000,
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017',
  dbName: process.env.DB_NAME || 'gccas',
  registryMongoUri: process.env.REGISTRY_MONGO_URI || 'mongodb://localhost:27017/gc_official_records',
  registryDbName: process.env.REGISTRY_DB_NAME || 'gc_official_records',
  jwtSecret: process.env.JWT_SECRET || 'replace-me-in-env',
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
};
