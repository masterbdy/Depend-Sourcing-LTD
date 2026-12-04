import { GoogleGenAI, LiveServerMessage, Modality, type Session } from '@google/genai';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Socket } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import {
  buildEnglishFriendSystemInstruction,
  ENGLISH_LIVE_MODEL,
  ENGLISH_LIVE_VOICES,
  isValidEnglishLiveVoice,
  normalizeEnglishLiveLanguage,
  normalizeEnglishLiveMode,
  sanitizePracticeTopic,
  type EnglishLiveConversationMode,
  type EnglishLiveVoiceId,
} from './englishLiveConfig.js';
import {
  resolveVerifiedCallerFromRequest,
  sanitizePermissionKey,
} from './liveAiAuthService.js';
import {
  checkLiveAiChatPermission,
  registerLiveSessionRevocationHook,
  verifyLiveAiAccessForCaller,
} from './liveAiPermissionService.js';

export interface MintTokenRequest {
  language?: string;
  mode?: string;
  practiceTopic?: string;
  voiceName?: string;
  userId?: string;
  userName?: string;
  resumeSummary?: string;
  teacherContext?: string;
}

export interface MintTokenSuccess {
  ok: true;
  authToken: string;
  wsUrl: string;
  model: string;
  voiceName: EnglishLiveVoiceId;
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  language: 'en';
  speedSupported: false;
  expiresAt: string;
  newSessionExpiresAt: string;
  setupPayload: Record<string, any>;
}

export interface MintTokenError {
  ok: false;
  httpStatus: number;
  errorCode:
    | 'API_KEY_MISSING'
    | 'UNSUPPORTED_LANGUAGE'
    | 'INVALID_VOICE'
    | 'QUOTA_EXHAUSTED'
    | 'AUTH_ERROR'
    | 'MODEL_NOT_FOUND'
    | 'TOKEN_MINT_FAILED';
  error: string;
}

export type MintTokenResult = MintTokenSuccess | MintTokenError;

const DEFAULT_VOICE: EnglishLiveVoiceId = 'Zephyr';

function getServerGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function getEnglishLiveCapabilities() {
  return {
    ok: true,
    model: ENGLISH_LIVE_MODEL,
    configured: Boolean(getServerGeminiKey()),
    language: 'en',
    supportedLanguages: ['en'],
    modes: ['free', 'practice', 'teacher'],
    voices: ENGLISH_LIVE_VOICES,
    speedSupported: false,
    transports: ['server-ws', 'ephemeral-token'],
    audioFormat: {
      inputMimeType: 'audio/pcm;rate=16000',
      inputSampleRateHz: 16000,
      outputSampleRateHz: 24000,
    },
  };
}

export function validateLiveSessionParams(input: MintTokenRequest): {
  ok: true;
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  voiceName: EnglishLiveVoiceId;
  systemInstruction: string;
  userName?: string;
} | {
  ok: false;
  httpStatus: number;
  errorCode: 'UNSUPPORTED_LANGUAGE' | 'INVALID_VOICE';
  error: string;
} {
  const lang = normalizeEnglishLiveLanguage(input.language);
  if (!lang) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'UNSUPPORTED_LANGUAGE',
      error: 'English AI Live Friend currently supports English ("en") only.',
    };
  }

  const requestedVoice = input.voiceName?.trim() || DEFAULT_VOICE;
  if (!isValidEnglishLiveVoice(requestedVoice)) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_VOICE',
      error: `Unsupported voice "${requestedVoice}". Supported voices: ${ENGLISH_LIVE_VOICES.map((v) => v.id).join(', ')}.`,
    };
  }

  const mode = normalizeEnglishLiveMode(input.mode);
  const practiceTopic = sanitizePracticeTopic(input.practiceTopic);
  const systemInstruction = buildEnglishFriendSystemInstruction({
    mode,
    practiceTopic,
    userName: input.userName,
    resumeSummary: input.resumeSummary,
    teacherContext: input.teacherContext,
  });

  return {
    ok: true,
    mode,
    practiceTopic,
    voiceName: requestedVoice,
    systemInstruction,
    userName: input.userName,
  };
}

function classifyGeminiError(err: any): {
  httpStatus: number;
  errorCode: 'QUOTA_EXHAUSTED' | 'AUTH_ERROR' | 'MODEL_NOT_FOUND' | 'TOKEN_MINT_FAILED';
  message: string;
} {
  const rawMsg = String(err?.message || err || 'Live session initialization failed');
  const lower = rawMsg.toLowerCase();

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      httpStatus: 429,
      errorCode: 'QUOTA_EXHAUSTED',
      message: 'Live voice API quota limit reached temporarily. Please try again in a moment.',
    };
  }
  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('401') || lower.includes('403')) {
    return {
      httpStatus: 403,
      errorCode: 'AUTH_ERROR',
      message: 'Server Gemini API credentials were rejected. Please check Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      httpStatus: 404,
      errorCode: 'MODEL_NOT_FOUND',
      message: `Gemini Live model "${ENGLISH_LIVE_MODEL}" is unavailable on the configured endpoint.`,
    };
  }

  return {
    httpStatus: 500,
    errorCode: 'TOKEN_MINT_FAILED',
    message: rawMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]'),
  };
}

export async function mintEnglishLiveEphemeralToken(
  input: MintTokenRequest,
): Promise<MintTokenResult> {
  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'API_KEY_MISSING',
      error: 'Gemini API key is not configured on the server.',
    };
  }

  const validated = validateLiveSessionParams(input);
  if (validated.ok === false) {
    return validated;
  }

  const now = Date.now();
  const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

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

    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        liveConnectConstraints: {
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
          },
        },
      },
    });

    if (!token?.name) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'TOKEN_MINT_FAILED',
        error: 'Ephemeral token service returned an empty token.',
      };
    }

    const wsUrl =
      `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained` +
      `?access_token=${encodeURIComponent(token.name)}`;

    // Setup frame matching liveConnectParametersToMldev format for direct constrained WS
    const setupPayload = {
      setup: {
        model: `models/${ENGLISH_LIVE_MODEL}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: validated.voiceName,
              },
            },
          },
        },
        systemInstruction: {
          parts: [{ text: validated.systemInstruction }],
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
          },
        },
      },
    };

    return {
      ok: true,
      authToken: token.name,
      wsUrl,
      model: ENGLISH_LIVE_MODEL,
      voiceName: validated.voiceName,
      mode: validated.mode,
      practiceTopic: validated.practiceTopic,
      language: 'en',
      speedSupported: false,
      expiresAt: expireTime,
      newSessionExpiresAt: newSessionExpireTime,
      setupPayload,
    };
  } catch (err: any) {
    const classified = classifyGeminiError(err);
    return {
      ok: false,
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      error: classified.message,
    };
  }
}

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
