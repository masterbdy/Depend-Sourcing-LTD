import {
  dispatchPopPushNotifications,
  processReminderUserAction,
} from '../services/serverReminderScheduler.js';
import { sendFcmPushMessage } from '../services/firebaseServerClient.js';
import type { ReminderActionType } from '../types.js';

const ALLOWED_REMINDER_ACTIONS = new Set<ReminderActionType>([
  'NOW_OPENED',
  'SNOOZE_10M',
  'NO_BILL_TODAY',
  'BILL_SUBMITTED_CONFIRMED',
]);

function resolveNotificationRoute(req: any): 'send-push' | 'reminder-action' | 'unknown' {
  const rawRoute = Array.isArray(req?.query?.route) ? req.query.route[0] : req?.query?.route;
  if (typeof rawRoute === 'string' && rawRoute.trim()) {
    const clean = rawRoute.trim().toLowerCase();
    if (clean === 'reminder-action') return 'reminder-action';
    if (clean === 'send-push') return 'send-push';
    return 'unknown';
  }
  const pathname = (typeof req?.url === 'string' ? req.url : '').split('?')[0].toLowerCase();
  if (pathname.endsWith('/api/reminders/action')) return 'reminder-action';
  return 'send-push';
}

export async function handleReminderAction(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { action, staffId, staffName, dateBn } = req.body || {};
    if (!action || !ALLOWED_REMINDER_ACTIONS.has(action)) {
      return res.status(400).json({ ok: false, error: 'Invalid reminder action' });
    }
    if (!staffId || typeof staffId !== 'string') {
      return res.status(400).json({ ok: false, error: 'Missing staffId' });
    }

    const result = await processReminderUserAction({
      action,
      staffId,
      staffName: staffName ? String(staffName) : undefined,
      dateBn: dateBn ? String(dateBn) : undefined,
    });

    return res.status(result.ok ? 200 : 500).json(result);
  } catch (err: any) {
    console.error('[/api/reminders/action] Error:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Action failed' });
  }
}

export async function handleSendPush(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const body = req.body || {};

    if (body.kind === 'POP_MESSAGE' || body.popupId) {
      if (!body.popupId || !body.targetUserId || !body.title || !body.message) {
        return res.status(400).json({
          ok: false,
          error: 'Missing popupId, targetUserId, title, or message',
        });
      }

      const result = await dispatchPopPushNotifications({
        popupId: String(body.popupId),
        targetUserId: String(body.targetUserId),
        title: String(body.title),
        message: String(body.message),
        senderName: body.senderName ? String(body.senderName) : undefined,
      });

      return res.status(200).json(result);
    }

    // Standard single-token direct push (used by notifications.ts sendPush)
    const { token, title, body: msgBody, data } = body;
    if (!token || !title) {
      return res.status(400).json({ ok: false, error: 'Missing token or title' });
    }

    const pushRes = await sendFcmPushMessage({
      token: String(token),
      title: String(title),
      body: String(msgBody || ''),
      link: data?.link || data?.tab || 'dashboard',
      url: data?.url,
      tag: data?.tag,
      category: data?.type,
    });

    return res.status(pushRes.ok ? 200 : pushRes.missingCredentials ? 503 : 500).json(pushRes);
  } catch (err: any) {
    console.error('[/api/send-push] Error:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Internal push error' });
  }
}

export default async function handler(req: any, res: any) {
  const route = resolveNotificationRoute(req);
  if (route === 'reminder-action') {
    return handleReminderAction(req, res);
  }
  if (route === 'send-push') {
    return handleSendPush(req, res);
  }
  return res.status(404).json({ ok: false, error: 'Unknown push/reminder route' });
}
