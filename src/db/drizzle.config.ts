import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env['SQL_MIGRATION_HOST'] || process.env['SQL_HOST'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_MIGRATION_USER'] || process.env['SQL_ADMIN_USER'];
const password = process.env['SQL_MIGRATION_PASSWORD'] || process.env['SQL_ADMIN_PASSWORD'];

if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
if (!user) throw new Error('SQL_MIGRATION_USER must be set for schema generation.');
if (!password) throw new Error('SQL_MIGRATION_PASSWORD must be set for schema generation.');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    port: Number(process.env['SQL_MIGRATION_PORT'] || process.env['SQL_PORT'] || 5432),
    user,
    password,
    database: sqlDbName,
    ssl: process.env['SQL_MIGRATION_SSL'] === 'true',
  },
  verbose: true,
});
