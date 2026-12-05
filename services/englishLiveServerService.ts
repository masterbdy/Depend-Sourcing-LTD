import { GoogleGenAI, LiveServerMessage, Modality, type Session } from '@google/genai';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Socket } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { ENGLISH_LIVE_MODEL } from './englishLiveConfig.js';
import {
  classifyGeminiError,
  DEFAULT_ENGLISH_LIVE_VOICE,
  getEnglishLiveCapabilities,
  getServerGeminiKey,
  mintEnglishLiveEphemeralToken,
  validateLiveSessionParams,
  type MintTokenError,
  type MintTokenRequest,
  type MintTokenResult,
  type MintTokenSuccess,
} from './englishLiveTokenService.js';
import {
  resolveVerifiedCallerFromRequest,
  sanitizePermissionKey,
} from './liveAiAuthService.js';
import {
  checkLiveAiChatPermission,
  registerLiveSessionRevocationHook,
  verifyLiveAiAccessForCaller,
} from './liveAiPermissionService.js';

export {
  getEnglishLiveCapabilities,
  mintEnglishLiveEphemeralToken,
  validateLiveSessionParams,
  type MintTokenError,
  type MintTokenRequest,
  type MintTokenResult,
  type MintTokenSuccess,
};

const DEFAULT_VOICE = DEFAULT_ENGLISH_LIVE_VOICE;

function sendWsJson(ws: WebSocket, payload: Record<string, any>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

interface ActiveLiveSessionHandle {
  userId: string;
  staffRecordId?: string;
  terminateRevoked: () => void;
}

const activeLiveSocketsByUser = new Map<string, Set<ActiveLiveSessionHandle>>();

function registerActiveLiveSession(handle: ActiveLiveSessionHandle): () => void {
  const keys = new Set<string>([sanitizePermissionKey(handle.userId)]);
  if (handle.staffRecordId) {
    keys.add(sanitizePermissionKey(handle.staffRecordId));
    keys.add(`staff_${sanitizePermissionKey(handle.staffRecordId)}`);
  }
  for (const key of keys) {
    if (!key) continue;
    let bucket = activeLiveSocketsByUser.get(key);
    if (!bucket) {
      bucket = new Set();
      activeLiveSocketsByUser.set(key, bucket);
    }
    bucket.add(handle);
  }
  return () => {
    for (const key of keys) {
      const bucket = activeLiveSocketsByUser.get(key);
      if (bucket) {
        bucket.delete(handle);
        if (bucket.size === 0) activeLiveSocketsByUser.delete(key);
      }
    }
  };
}

export function revokeLiveSessionsForUser(userId: string, staffRecordId?: string): number {
  const keys = new Set<string>([sanitizePermissionKey(userId)]);
  if (staffRecordId) {
    keys.add(sanitizePermissionKey(staffRecordId));
    keys.add(`staff_${sanitizePermissionKey(staffRecordId)}`);
  }
  const terminated = new Set<ActiveLiveSessionHandle>();
  for (const key of keys) {
    const bucket = activeLiveSocketsByUser.get(key);
    if (!bucket) continue;
    for (const handle of bucket) {
      if (!terminated.has(handle)) {
        terminated.add(handle);
        try {
          handle.terminateRevoked();
        } catch {}
      }
    }
  }
  return terminated.size;
}

registerLiveSessionRevocationHook((userId, staffRecordId) => {
  revokeLiveSessionsForUser(userId, staffRecordId);
});

export function attachEnglishLiveWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (reqUrl.pathname !== '/api/english-live/ws') {
        return;
      }

      wss.handleUpgrade(req, socket, head, (clientWs) => {
        wss.emit('connection', clientWs, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req: IncomingMessage) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    // 1. Cryptographically authenticate caller before any Gemini resource access
    const caller = await resolveVerifiedCallerFromRequest(
      {
        headers: req.headers as Record<string, string | string[] | undefined>,
        url: req.url,
      },
      { forceFreshStaffLookup: true },
    );

    if (caller.ok === false) {
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: caller.errorCode,
        message: caller.error,
      });
      clientWs.close(1008, caller.errorCode);
      return;
    }

    // 2. Enforce authoritative Admin-controlled Live AI Chat permission
    const accessCheck = await verifyLiveAiAccessForCaller(caller);
    if (accessCheck.ok === false) {
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: 'PERMISSION_DENIED',
        message: accessCheck.error,
      });
      clientWs.close(4003, 'PERMISSION_DENIED');
      return;
    }

    const apiKey = getServerGeminiKey();
    if (!apiKey) {
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: 'API_KEY_MISSING',
        message: 'Gemini API key is not configured on the server.',
      });
      clientWs.close(1011, 'API key missing');
      return;
    }

    const validated = validateLiveSessionParams({
      language: reqUrl.searchParams.get('language') || 'en',
      mode: reqUrl.searchParams.get('mode') || 'free',
      practiceTopic: reqUrl.searchParams.get('topic') || 'Daily Life',
      voiceName: reqUrl.searchParams.get('voice') || DEFAULT_VOICE,
      userName: caller.userName || reqUrl.searchParams.get('name') || '',
      resumeSummary: reqUrl.searchParams.get('resumeSummary') || '',
      teacherContext: reqUrl.searchParams.get('teacherContext') || '',
    });

    if (validated.ok === false) {
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: validated.errorCode,
        message: validated.error,
      });
      clientWs.close(1008, validated.error);
      return;
    }

    const resumeHandle = (reqUrl.searchParams.get('resumeHandle') || '').trim() || undefined;
    let session: Session | null = null;
    let closedByClient = false;
    const pendingAudioFrames: string[] = [];

    let permissionWatchTimer: ReturnType<typeof setInterval> | null = null;
    let unregisterSession: () => void = () => {};

    const terminateForRevocation = () => {
      if (closedByClient) return;
      closedByClient = true;
      if (permissionWatchTimer) {
        clearInterval(permissionWatchTimer);
        permissionWatchTimer = null;
      }
      unregisterSession();
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: 'PERMISSION_REVOKED',
        message: 'Your Live AI Chat access was revoked by an Admin. Ending the active session now.',
      });
      try {
        session?.close();
      } catch {}
      session = null;
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(4003, 'PERMISSION_REVOKED');
      }
    };

    unregisterSession = registerActiveLiveSession({
      userId: caller.userId,
      staffRecordId: caller.staffRecordId,
      terminateRevoked: terminateForRevocation,
    });

    // Periodic permission re-verification to catch revocations across multi-instance deployments
    permissionWatchTimer = setInterval(() => {
      checkLiveAiChatPermission(caller)
        .then((perm) => {
          if (!perm.allowed) {
            terminateForRevocation();
          }
        })
        .catch(() => {});
    }, 10_000);

    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1alpha',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      session = await ai.live.connect({
        model: ENGLISH_LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: validated.voiceName,
              },
            },
          },
          systemInstruction: validated.systemInstruction,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          realtimeInputConfig: {
            automaticActivityDetection: {
              disabled: false,
            },
          },
          ...(resumeHandle ? { sessionResumption: { handle: resumeHandle } } : { sessionResumption: {} }),
        },
        callbacks: {
          onopen: () => {
            sendWsJson(clientWs, {
              type: 'status',
              state: 'OPENING',
            });
          },
          onmessage: (message: LiveServerMessage) => {
            if (message.setupComplete) {
              sendWsJson(clientWs, {
                type: 'ready',
                model: ENGLISH_LIVE_MODEL,
                voiceName: validated.voiceName,
                mode: validated.mode,
              });
            }

            const serverContent = message.serverContent;
            if (serverContent) {
              if (serverContent.interrupted) {
                sendWsJson(clientWs, { type: 'interrupted' });
              }

              if (serverContent.inputTranscription?.text) {
                sendWsJson(clientWs, {
                  type: 'inputTranscript',
                  text: serverContent.inputTranscription.text,
                  finished: Boolean((serverContent.inputTranscription as any).finished),
                });
              }

              if (serverContent.outputTranscription?.text) {
                sendWsJson(clientWs, {
                  type: 'outputTranscript',
                  text: serverContent.outputTranscription.text,
                  finished: Boolean((serverContent.outputTranscription as any).finished),
                });
              }

              for (const part of serverContent.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendWsJson(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                    mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                  });
                }
              }

              if (serverContent.turnComplete) {
                sendWsJson(clientWs, { type: 'turnComplete' });
              }
            }

            const resumptionUpdate = (message as any).sessionResumptionUpdate;
            if (resumptionUpdate?.newHandle) {
              sendWsJson(clientWs, {
                type: 'sessionResumption',
                handle: resumptionUpdate.newHandle,
                resumable: Boolean(resumptionUpdate.resumable),
              });
            }

            if ((message as any).goAway) {
              sendWsJson(clientWs, {
                type: 'goAway',
                timeLeft: (message as any).goAway?.timeLeft,
              });
            }
          },
          onerror: (err: any) => {
            const classified = classifyGeminiError(err);
            sendWsJson(clientWs, {
              type: 'error',
              errorCode: classified.errorCode,
              message: classified.message,
            });
          },
          onclose: (event: any) => {
            if (!closedByClient) {
              sendWsJson(clientWs, {
                type: 'closed',
                code: event?.code,
                reason: event?.reason || 'Live voice session closed',
              });
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.close(1000, 'Upstream closed');
              }
            }
          },
        },
      });

      if (closedByClient) {
        try {
          session.close();
        } catch {}
        return;
      }

      sendWsJson(clientWs, {
        type: 'ready',
        model: ENGLISH_LIVE_MODEL,
        voiceName: validated.voiceName,
        mode: validated.mode,
      });

      // Flush any early audio chunks captured while connect() awaited setupComplete
      while (pendingAudioFrames.length > 0 && session) {
        const chunk = pendingAudioFrames.shift()!;
        session.sendRealtimeInput({
          audio: { data: chunk, mimeType: 'audio/pcm;rate=16000' },
        });
      }
    } catch (err: any) {
      const classified = classifyGeminiError(err);
      sendWsJson(clientWs, {
        type: 'error',
        errorCode: classified.errorCode,
        message: classified.message,
      });
      clientWs.close(1011, classified.errorCode);
      return;
    }

    clientWs.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());
        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          if (!session) {
            if (pendingAudioFrames.length < 30) pendingAudioFrames.push(msg.data);
            return;
          }
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'audioStreamEnd' && session) {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } else if (msg.type === 'greeting' && typeof msg.text === 'string' && session) {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.slice(0, 400) }] }],
            turnComplete: true,
          });
        } else if (msg.type === 'close') {
          closedByClient = true;
          if (permissionWatchTimer) {
            clearInterval(permissionWatchTimer);
            permissionWatchTimer = null;
          }
          unregisterSession();
          try {
            session?.close();
          } catch {}
          clientWs.close(1000, 'Client ended call');
        }
      } catch {
        // Ignore malformed frame safely
      }
    });

    clientWs.on('close', () => {
      closedByClient = true;
      if (permissionWatchTimer) {
        clearInterval(permissionWatchTimer);
        permissionWatchTimer = null;
      }
      unregisterSession();
      try {
        session?.close();
      } catch {}
      session = null;
    });

    clientWs.on('error', () => {
      closedByClient = true;
      if (permissionWatchTimer) {
        clearInterval(permissionWatchTimer);
        permissionWatchTimer = null;
      }
      unregisterSession();
      try {
        session?.close();
      } catch {}
      session = null;
    });
  });

  return wss;
}
