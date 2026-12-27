import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from './app';
import { prismaDb } from './lib/prisma-db';

// Load the repo-root .env for manual runs (Docker/hosting inject real env vars,
// which always take precedence because dotenv does not overwrite them).
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
const corsOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:3000';

createApp(prismaDb, corsOrigin).listen(port, () => {
  console.log(`Mini Morning Brief API listening on http://localhost:${port}`);
});
