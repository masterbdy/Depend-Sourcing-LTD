// Consolidated Vercel Serverless Function: /api/health.ts
// Serves /api/health, /api/app-version, and /api/system-health/status via Vercel rewrites.

function resolveHealthRoute(req: any): 'health' | 'app-version' | 'system-health-status' | 'unknown' {
  const rawRoute = Array.isArray(req?.query?.route) ? req.query.route[0] : req?.query?.route;
  if (typeof rawRoute === 'string' && rawRoute.trim()) {
    const clean = rawRoute.trim().toLowerCase();
    if (clean === 'health') return 'health';
    if (clean === 'app-version') return 'app-version';
    if (clean === 'system-health-status') return 'system-health-status';
    return 'unknown';
  }

  const rawUrl = typeof req?.url === 'string' ? req.url : '';
  const pathname = rawUrl.split('?')[0].toLowerCase();
  if (pathname.endsWith('/api/app-version')) return 'app-version';
  if (pathname.endsWith('/api/system-health/status')) return 'system-health-status';
  return 'health';
}

export async function handleAppVersion(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Correlation-ID');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  return res.status(200).json({
    version: '1.1.0',
    buildTimestamp: process.env.BUILD_TIMESTAMP || '2026-10-21T12:00:00.000Z',
    commit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.COMMIT_REF || 'prod-build',
    minSupportedVersion: '1.0.0',
    releaseName: 'Safe Update & Recovery Center',
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
    runtime: 'Vercel Serverless',
    serviceStatus: 'HEALTHY',
    timestamp: new Date().toISOString(),
  });
}

export async function handleSystemHealthStatus(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const memory = process.memoryUsage ? process.memoryUsage() : null;
    return res.status(200).json({
      status: 'OK',
      service: 'Depend Sourcing API',
      runtime: 'Vercel Serverless / Node.js',
      uptime: Math.floor(process.uptime ? process.uptime() : 0),
      timestamp: new Date().toISOString(),
      nodeVersion: process.version,
      memoryMb: memory
        ? {
            rss: Math.round(memory.rss / (1024 * 1024)),
            heapTotal: Math.round(memory.heapTotal / (1024 * 1024)),
            heapUsed: Math.round(memory.heapUsed / (1024 * 1024)),
          }
        : undefined,
      capabilities: {
        emailService: true,
        aiTutor: Boolean(process.env.GEMINI_API_KEY),
      },
    });
  } catch (err: any) {
    return res.status(500).json({
      status: 'ERROR',
      error: err?.message || 'Internal health check error',
    });
  }
}

export async function handleHealthProbe(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  return res.status(200).json({
    status: 'OK',
    healthy: true,
    service: 'Depend Sourcing API',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime ? process.uptime() : 0),
  });
}

export default async function handler(req: any, res: any) {
  const route = resolveHealthRoute(req);
  if (route === 'app-version') {
    return handleAppVersion(req, res);
  }
  if (route === 'system-health-status') {
    return handleSystemHealthStatus(req, res);
  }
  if (route === 'health') {
    return handleHealthProbe(req, res);
  }
  return res.status(404).json({ ok: false, error: 'Unknown health route' });
}
