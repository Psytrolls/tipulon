import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

import { initDatabase } from './db.js';
import { authenticateUser, mustChangePinGuard } from './auth.js';
import { startBackupScheduler } from './backupService.js';
import { startWeeklyFleetSyncCron } from './services/fleetSyncService.js';
import { startGarageStatusCron } from './services/dispatchService.js';
import { startEdiIngestCron } from './services/emailIngestService.js';
import { securityHeadersMiddleware, csrfOriginGuard, generalApiRateLimit } from './securityService.js';
import { safeError } from './utils/logger.js';

import authRoutes from './routes/authRoutes.js';
import busRoutes from './routes/busRoutes.js';
import treatmentRoutes from './routes/treatmentRoutes.js';
import productRoutes from './routes/productRoutes.js';
import userRoutes from './routes/userRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import takalotRoutes from './routes/takalotRoutes.js';
import pushRoutes from './routes/pushRoutes.js';
import widgetRoutes from './routes/widgetRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize DB and Seed Data
initDatabase();
startBackupScheduler();
startWeeklyFleetSyncCron();
startGarageStatusCron();
startEdiIngestCron();

const app = express();
const PORT = process.env.PORT || 3000;

// Trust reverse proxy (for TrueNAS Scale / Nginx reverse proxy SSL & IP forwarding)
app.set('trust proxy', 1);

// Security hardening & CSP headers
app.disable('x-powered-by');
app.use(securityHeadersMiddleware);

// Body Parsers & Cookies (strict 256kb limit to mitigate memory exhaustion)
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb', parameterLimit: 100 }));
app.use(cookieParser());

// CSRF Origin verification for all mutating requests (POST, PUT, PATCH, DELETE)
app.use(csrfOriginGuard);

// General rate limiting across all API endpoints
app.use('/api', generalApiRateLimit);

// Public, token-guarded widget endpoints — mounted BEFORE auth so the phone
// widget (which has no session) can read them with WIDGET_TOKEN.
app.use('/api/widget', widgetRoutes);

// Authentication session middleware
app.use(authenticateUser);

// Server-side guard: block all non-auth API calls if must_change_pin is required
app.use(mustChangePinGuard);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/buses', busRoutes);
app.use('/api/treatments', treatmentRoutes);
app.use('/api/products', productRoutes);
app.use('/api/users', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/takalot', takalotRoutes);
app.use('/api/push', pushRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Setup Frontend serving (Vite middleware in dev, dist in prod)
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, '../dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`=============================================`);
    console.log(`🚌 טיפולון - מערכת טיפול מונע באוטובוסים`);
    console.log(`🚀 השרת פועל בכתובת: http://0.0.0.0:${PORT}`);
    console.log(`=============================================`);
  });
}

startServer().catch((err) => {
  safeError('Failed to start server:', err);
  process.exit(1);
});
