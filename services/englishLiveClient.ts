import type {
  EnglishLiveConversationMode,
  EnglishLiveVoiceId,
} from './englishLiveConfig.js';

export type LiveConnectionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'ENDED'
  | 'ERROR';

export interface LiveSessionCallbacks {
  onStateChange: (state: LiveConnectionState, detail?: string) => void;
  onUserSpeakingChange: (speaking: boolean, level: number) => void;
  onAiSpeakingChange: (speaking: boolean, level: number) => void;
  onInputTranscript: (text: string, finished: boolean) => void;
  onOutputTranscript: (text: string, finished: boolean) => void;
  onTurnComplete?: () => void;
  onInterrupted: () => void;
  onError: (code: string, message: string) => void;
}

export interface LiveConnectOptions {
  userId: string;
  userName?: string;
  idToken?: string;
  mode: EnglishLiveConversationMode;
  practiceTopic: string;
  voiceName: EnglishLiveVoiceId;
  resumeSummary?: string;
  teacherContext?: string;
  initialGreetingPrompt?: string;
  preferredTransport?: 'auto' | 'server-ws' | 'ephemeral-token';
}

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MAX_RECONNECT_ATTEMPTS = 3;

export function downsampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number = INPUT_SAMPLE_RATE,
): Float32Array {
  if (!input.length || fromRate === toRate || fromRate <= 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    result[i] = s0 + (s1 - s0) * frac;
  }
  return result;
}

export function float32ToPcm16Bytes(floatSamples: Float32Array): Uint8Array {
  const int16 = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, floatSamples[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return new Uint8Array(int16.buffer);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

export function base64ToPcm16Float32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const floatSamples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floatSamples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floatSamples;
}

export function computeRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

async function decodeWsPayload(data: unknown): Promise<any | null> {
  try {
    if (typeof data === 'string') {
      return JSON.parse(data);
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      const txt = await data.text();
      return JSON.parse(txt);
    }
    if (data instanceof ArrayBuffer) {
      const txt = new TextDecoder().decode(data);
      return JSON.parse(txt);
    }
    if (ArrayBuffer.isView(data)) {
      const txt = new TextDecoder().decode(data);
      return JSON.parse(txt);
    }
  } catch {
    return null;
  }
  return null;
}

export class EnglishLiveSessionClient {
  private callbacks: LiveSessionCallbacks;
  private options: LiveConnectOptions | null = null;
  private ws: WebSocket | null = null;
  private transportUsed: 'server-ws' | 'ephemeral-token' = 'server-ws';
  private isMuted = false;
  private isEnded = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private resumeHandle: string | null = null;

  // Audio Capture
  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private inputSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private workletUrl: string | null = null;
  private micBufferAccum: Float32Array[] = [];
  private micAccumSamples = 0;
  private userVoiceHoldUntil = 0;

  // Audio Playback
  private outputCtx: AudioContext | null = null;
  private analyserNode: AnalyserNode | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private aiMeterTimer: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (muted) {
      this.callbacks.onUserSpeakingChange(false, 0);
      this.sendAudioStreamEnd();
    }
  }

  public async connect(options: LiveConnectOptions): Promise<void> {
    this.options = options;
    this.isEnded = false;
    this.reconnectAttempts = 0;
    this.callbacks.onStateChange('CONNECTING', 'Requesting microphone & connecting to AI Friend...');

    await this.initAudioPipelines();
    await this.openSocketWithFallback(options);
  }

  private async initAudioPipelines(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const err = new Error('Microphone access is not supported on this browser/device.');
      this.callbacks.onError('MIC_UNSUPPORTED', err.message);
      throw err;
    }

    const AudioCtxClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxClass) {
      const err = new Error('Web Audio API is unavailable on this browser.');
      this.callbacks.onError('AUDIO_UNSUPPORTED', err.message);
      throw err;
    }

    // Create & unlock 24kHz playback AudioContext inside user gesture before async mic prompt
    if (!this.outputCtx || this.outputCtx.state === 'closed') {
      try {
        this.outputCtx = new AudioCtxClass({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        this.outputCtx = new AudioCtxClass();
      }
      this.analyserNode = this.outputCtx.createAnalyser();
      this.analyserNode.fftSize = 64;
      this.analyserNode.connect(this.outputCtx.destination);
    }
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'Microphone permission was denied. Please allow microphone access to talk with your English AI Friend.'
          : err?.name === 'NotFoundError'
            ? 'No microphone was detected on this device.'
            : err?.message || 'Could not access device microphone.';
      this.callbacks.onError('MIC_PERMISSION_ERROR', msg);
      throw new Error(msg);
    }

    if (!this.inputCtx || this.inputCtx.state === 'closed') {
      try {
        this.inputCtx = new AudioCtxClass({ sampleRate: INPUT_SAMPLE_RATE });
      } catch {
        this.inputCtx = new AudioCtxClass();
      }
    }
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    this.inputSource = this.inputCtx.createMediaStreamSource(this.micStream);
    this.silentGain = this.inputCtx.createGain();
    this.silentGain.gain.value = 0;

    const handleMicChunk = (rawChunk: Float32Array) => {
      if (this.isEnded || this.isMuted) {
        this.callbacks.onUserSpeakingChange(false, 0);
        return;
      }

      const rms = computeRms(rawChunk);
      const now = performance.now();
      if (rms > 0.022) {
        this.userVoiceHoldUntil = now + 260;
      }
      const speaking = rms > 0.022 || now < this.userVoiceHoldUntil;
      const normalizedLevel = Math.min(1, rms * 6.5);
      this.callbacks.onUserSpeakingChange(speaking, normalizedLevel);

      const actualRate = this.inputCtx?.sampleRate || INPUT_SAMPLE_RATE;
      const resampled = downsampleFloat32(rawChunk, actualRate, INPUT_SAMPLE_RATE);
      this.micBufferAccum.push(resampled);
      this.micAccumSamples += resampled.length;

      // Batch into ~80ms (1280 samples @ 16kHz) frames for low latency without flooding mobile WebViews
      if (this.micAccumSamples >= 1280) {
        const merged = new Float32Array(this.micAccumSamples);
        let offset = 0;
        for (const piece of this.micBufferAccum) {
          merged.set(piece, offset);
          offset += piece.length;
        }
        this.micBufferAccum = [];
        this.micAccumSamples = 0;

        const pcmBytes = float32ToPcm16Bytes(merged);
        const b64 = bytesToBase64(pcmBytes);
        this.sendAudioFrame(b64);
      }
    };

    let workletReady = false;
    if (typeof this.inputCtx.audioWorklet?.addModule === 'function' && typeof Blob !== 'undefined') {
      try {
        const processorCode = `
          class MicPcmCaptureProcessor extends AudioWorkletProcessor {
            process(inputs) {
              const input = inputs[0];
              if (input && input[0] && input[0].length > 0) {
                this.port.postMessage(new Float32Array(input[0]));
              }
              return true;
            }
          }
          registerProcessor('mic-pcm-capture-processor', MicPcmCaptureProcessor);
        `;
        const blob = new Blob([processorCode], { type: 'application/javascript' });
        this.workletUrl = URL.createObjectURL(blob);
        await this.inputCtx.audioWorklet.addModule(this.workletUrl);
        this.workletNode = new AudioWorkletNode(this.inputCtx, 'mic-pcm-capture-processor');
        this.workletNode.port.onmessage = (event) => {
          if (event.data instanceof Float32Array) {
            handleMicChunk(event.data);
          }
        };
        this.inputSource.connect(this.workletNode);
        this.workletNode.connect(this.silentGain);
        this.silentGain.connect(this.inputCtx.destination);
        workletReady = true;
      } catch {
        workletReady = false;
      }
    }

    if (!workletReady) {
      this.scriptProcessor = this.inputCtx.createScriptProcessor(2048, 1, 1);
      this.scriptProcessor.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        handleMicChunk(new Float32Array(data));
      };
      this.inputSource.connect(this.scriptProcessor);
      this.scriptProcessor.connect(this.silentGain);
      this.silentGain.connect(this.inputCtx.destination);
    }

    this.startAiMeterLoop();
  }

  private startAiMeterLoop() {
    if (this.aiMeterTimer) clearInterval(this.aiMeterTimer);
    const bins = new Uint8Array(32);
    this.aiMeterTimer = setInterval(() => {
      if (!this.analyserNode || this.activeSources.size === 0) {
        this.callbacks.onAiSpeakingChange(false, 0);
        return;
      }
      this.analyserNode.getByteTimeDomainData(bins);
      let peak = 0;
      for (let i = 0; i < bins.length; i++) {
        const diff = Math.abs(bins[i] - 128) / 128;
        if (diff > peak) peak = diff;
      }
      this.callbacks.onAiSpeakingChange(true, Math.min(1, peak * 2.4));
    }, 60);
  }

  private async openSocketWithFallback(options: LiveConnectOptions): Promise<void> {
    const modePref = options.preferredTransport || 'auto';

    if (modePref === 'ephemeral-token') {
      await this.connectViaEphemeralToken(options);
      return;
    }

    try {
      await this.connectViaExpressWs(options);
      this.transportUsed = 'server-ws';
      return;
    } catch (wsErr: any) {
      if (modePref === 'server-ws') {
        throw wsErr;
      }
      // Express WebSocket unavailable (e.g. Vercel Serverless runtime) -> mint ephemeral token securely
      await this.connectViaEphemeralToken(options);
      this.transportUsed = 'ephemeral-token';
    }
  }

  private connectViaExpressWs(options: LiveConnectOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      if (typeof window === 'undefined' || !window.location?.host) {
        reject(new Error('Window location unavailable for WebSocket bridge'));
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({
        uid: options.userId,
        name: options.userName || '',
        mode: options.mode,
        topic: options.practiceTopic,
        voice: options.voiceName,
        language: 'en',
      });
      if (options.idToken) qs.set('token', options.idToken);
      if (this.resumeHandle) qs.set('resumeHandle', this.resumeHandle);
      if (options.resumeSummary) qs.set('resumeSummary', options.resumeSummary);
      if (options.teacherContext) qs.set('teacherContext', options.teacherContext);

      const url = `${proto}//${window.location.host}/api/english-live/ws?${qs.toString()}`;
      const ws = new WebSocket(url);
      let settled = false;

      const handshakeTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {}
          reject(new Error('Express WebSocket bridge handshake timed out'));
        }
      }, 4500);

      ws.onopen = () => {
        // Wait for server 'ready' event confirming upstream Gemini Live connection
      };

      ws.onmessage = async (event) => {
        const msg = await decodeWsPayload(event.data);
        if (!msg) return;

        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            clearTimeout(handshakeTimer);
            this.ws = ws;
            this.reconnectAttempts = 0;
            this.callbacks.onStateChange('CONNECTED', 'Live voice call connected');
            this.sendInitialGreetingIfFresh(options);
            resolve();
          }
          return;
        }

        if (msg.type === 'error' && !settled) {
          settled = true;
          clearTimeout(handshakeTimer);
          const err = new Error(msg.message || 'Live bridge error');
          this.callbacks.onError(msg.errorCode || 'CONNECTION_ERROR', err.message);
          reject(err);
          return;
        }

        this.handleBridgeMessage(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(handshakeTimer);
          reject(new Error('Express WebSocket connection failed'));
        }
      };

      ws.onclose = (event) => {
        if (!settled) {
          settled = true;
          clearTimeout(handshakeTimer);
          reject(new Error(`Express WebSocket closed (${event.code})`));
          return;
        }
        this.handleUnexpectedClose(event.code, event.reason);
      };
    });
  }

  private async connectViaEphemeralToken(options: LiveConnectOptions): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-User-ID': options.userId,
    };
    if (options.idToken) {
      headers.Authorization = `Bearer ${options.idToken}`;
    }
    if (options.userName) {
      headers['X-User-Name'] = options.userName;
    }

    const resp = await fetch('/api/english-live/token', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        language: 'en',
        mode: options.mode,
        practiceTopic: options.practiceTopic,
        voiceName: options.voiceName,
        userId: options.userId,
        userName: options.userName,
        resumeSummary: options.resumeSummary,
        teacherContext: options.teacherContext,
      }),
    });

    const rawText = await resp.text().catch(() => '');
    let data: any = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }

    if (!resp.ok || !data?.ok || !data?.wsUrl || !data?.setupPayload) {
      const code = data?.errorCode || 'TOKEN_MINT_FAILED';
      const rawSnippet = !data && rawText
        ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
        : '';
      if (data?.diagnosticDetail || data?.upstreamStatus || rawSnippet) {
        console.error('[EnglishLiveClient] Token endpoint failure:', {
          httpStatus: resp.status,
          errorCode: code,
          upstreamStatus: data?.upstreamStatus,
          detail: data?.diagnosticDetail || rawSnippet || data?.error,
        });
      }
      const message =
        data?.error ||
        (rawSnippet
          ? `Failed to obtain live session token (HTTP ${resp.status}: ${rawSnippet}).`
          : `Failed to obtain live session token (HTTP ${resp.status}).`);
      this.callbacks.onError(code, message);
      throw new Error(message);
    }

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(data.wsUrl);
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {}
          const err = new Error('Timed out connecting to Gemini Live voice server.');
          this.callbacks.onError('CONNECTION_TIMEOUT', err.message);
          reject(err);
        }
      }, 10000);

      ws.onopen = () => {
        try {
          ws.send(JSON.stringify(data.setupPayload));
        } catch (sendErr: any) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            const err = new Error(sendErr?.message || 'Failed to send Live setup payload.');
            this.callbacks.onError('CONNECTION_ERROR', err.message);
            reject(err);
          }
        }
      };

      ws.onmessage = async (event) => {
        const msg = await decodeWsPayload(event.data);
        if (!msg) return;

        if (msg?.error?.message && !settled) {
          settled = true;
          clearTimeout(timer);
          const err = new Error(msg.error.message);
          this.callbacks.onError('LIVE_ERROR', err.message);
          try {
            ws.close();
          } catch {}
          reject(err);
          return;
        }

        if (msg.setupComplete && !settled) {
          settled = true;
          clearTimeout(timer);
          this.ws = ws;
          this.transportUsed = 'ephemeral-token';
          this.reconnectAttempts = 0;
          this.callbacks.onStateChange('CONNECTED', 'Live voice call connected');
          this.sendInitialGreetingIfFresh(options);
          resolve();
        }

        this.handleRawGeminiServerMessage(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          const err = new Error('Live WebSocket error occurred.');
          this.callbacks.onError('CONNECTION_ERROR', err.message);
          reject(err);
        }
      };

      ws.onclose = (event) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          const err = new Error(event.reason || `Live connection closed (${event.code})`);
          this.callbacks.onError('CONNECTION_CLOSED', err.message);
          reject(err);
          return;
        }
        this.handleUnexpectedClose(event.code, event.reason);
      };
    });
  }

  private sendInitialGreetingIfFresh(options: LiveConnectOptions) {
    if (this.reconnectAttempts > 0) return;
    const greetingTrigger = options.initialGreetingPrompt
      ? options.initialGreetingPrompt
      : options.resumeSummary
        ? 'Hello again! Please welcome me back briefly and pick up our English conversation naturally.'
        : 'Hey! Start our English voice call with a short, warm greeting like a real friend.';

    this.sendTextTurn(greetingTrigger);
  }

  public sendTextTurn(promptText: string) {
    const clean = String(promptText || '').trim().slice(0, 400);
    if (!clean || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    if (this.transportUsed === 'server-ws') {
      this.sendWsJson({ type: 'greeting', text: clean });
    } else {
      this.sendWsJson({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: clean }] }],
          turnComplete: true,
        },
      });
    }
  }

  private handleBridgeMessage(msg: any) {
    if (msg.type === 'audio' && msg.data) {
      this.enqueueOutputPcm(msg.data);
    } else if (msg.type === 'interrupted') {
      this.interruptPlayback();
      this.callbacks.onInterrupted();
    } else if (msg.type === 'inputTranscript' && msg.text) {
      this.callbacks.onInputTranscript(msg.text, Boolean(msg.finished));
    } else if (msg.type === 'outputTranscript' && msg.text) {
      this.callbacks.onOutputTranscript(msg.text, Boolean(msg.finished));
    } else if (msg.type === 'turnComplete') {
      this.callbacks.onTurnComplete?.();
    } else if (msg.type === 'sessionResumption' && msg.handle) {
      this.resumeHandle = msg.handle;
    } else if (msg.type === 'error') {
      const code = msg.errorCode || 'LIVE_ERROR';
      const message = msg.message || 'Live voice session error';
      this.callbacks.onError(code, message);
      if (code === 'PERMISSION_REVOKED' || code === 'PERMISSION_DENIED' || code === 'AUTH_ERROR') {
        this.isEnded = true;
        this.callbacks.onStateChange('ERROR', message);
        void this.disconnect();
      }
    }
  }

  private handleRawGeminiServerMessage(msg: any) {
    const sc = msg?.serverContent;
    if (sc) {
      if (sc.interrupted) {
        this.interruptPlayback();
        this.callbacks.onInterrupted();
      }
      if (sc.inputTranscription?.text) {
        this.callbacks.onInputTranscript(
          sc.inputTranscription.text,
          Boolean(sc.inputTranscription.finished),
        );
      }
      if (sc.outputTranscription?.text) {
        this.callbacks.onOutputTranscript(
          sc.outputTranscription.text,
          Boolean(sc.outputTranscription.finished),
        );
      }
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part?.inlineData?.data) {
          this.enqueueOutputPcm(part.inlineData.data);
        }
      }
      if (sc.turnComplete) {
        this.callbacks.onTurnComplete?.();
      }
    }
    if (msg?.sessionResumptionUpdate?.newHandle) {
      this.resumeHandle = msg.sessionResumptionUpdate.newHandle;
    }
    if (msg?.error?.message) {
      this.callbacks.onError('LIVE_ERROR', msg.error.message);
    }
  }

  private sendWsJson(payload: Record<string, any>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private sendAudioFrame(base64Pcm16k: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.transportUsed === 'server-ws') {
      this.sendWsJson({ type: 'audio', data: base64Pcm16k });
    } else {
      this.sendWsJson({
        realtimeInput: {
          audio: {
            data: base64Pcm16k,
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      });
    }
  }

  private sendAudioStreamEnd() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.transportUsed === 'server-ws') {
      this.sendWsJson({ type: 'audioStreamEnd' });
    } else {
      this.sendWsJson({
        realtimeInput: {
          audioStreamEnd: true,
        },
      });
    }
  }

  private enqueueOutputPcm(base64Pcm24k: string) {
    if (!this.outputCtx || this.isEnded) return;
    if (this.outputCtx.state === 'suspended') {
      this.outputCtx.resume().catch(() => {});
    }

    const floatSamples = base64ToPcm16Float32(base64Pcm24k);
    if (!floatSamples.length) return;

    const buffer = this.outputCtx.createBuffer(1, floatSamples.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(floatSamples);

    const source = this.outputCtx.createBufferSource();
    source.buffer = buffer;
    if (this.analyserNode) {
      source.connect(this.analyserNode);
    } else {
      source.connect(this.outputCtx.destination);
    }

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      try {
        source.disconnect();
      } catch {}
    };

    try {
      source.start(startAt);
    } catch {
      this.activeSources.delete(source);
    }
  }

  public interruptPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {}
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.callbacks.onAiSpeakingChange(false, 0);
  }

  private handleUnexpectedClose(code: number, reason?: string) {
    if (this.isEnded || code === 1000) {
      return;
    }

    if (
      code === 4003 ||
      code === 1008 ||
      /PERMISSION_(REVOKED|DENIED)|AUTH_ERROR/i.test(reason || '')
    ) {
      this.isEnded = true;
      const revokedMsg = reason || 'Live AI Chat access is disabled or has been revoked by Admin.';
      this.callbacks.onStateChange('ERROR', revokedMsg);
      this.callbacks.onError(code === 1008 ? 'AUTH_ERROR' : 'PERMISSION_REVOKED', revokedMsg);
      void this.disconnect();
      return;
    }

    if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS && this.options) {
      this.reconnectAttempts += 1;
      const delayMs = 900 * Math.pow(2, this.reconnectAttempts - 1);
      this.callbacks.onStateChange(
        'RECONNECTING',
        `Connection interrupted. Reconnecting (${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`,
      );
      this.reconnectTimer = setTimeout(() => {
        if (!this.isEnded && this.options) {
          this.openSocketWithFallback(this.options).catch((err) => {
            if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
              this.callbacks.onStateChange('ERROR', err?.message || 'Unable to reconnect.');
              this.callbacks.onError('RECONNECT_FAILED', err?.message || 'Unable to reconnect.');
            }
          });
        }
      }, delayMs);
      return;
    }

    const msg = reason || 'Network connection lost.';
    this.callbacks.onStateChange('ERROR', msg);
    this.callbacks.onError('NETWORK_DISCONNECTED', msg);
  }

  public async disconnect(): Promise<void> {
    this.isEnded = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.aiMeterTimer) {
      clearInterval(this.aiMeterTimer);
      this.aiMeterTimer = null;
    }

    this.interruptPlayback();

    if (this.ws) {
      try {
        if (this.transportUsed === 'server-ws' && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'close' }));
        }
        this.ws.close(1000, 'Session ended by user');
      } catch {}
      this.ws = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }
    if (this.scriptProcessor) {
      try {
        this.scriptProcessor.onaudioprocess = null;
        this.scriptProcessor.disconnect();
      } catch {}
      this.scriptProcessor = null;
    }
    if (this.inputSource) {
      try {
        this.inputSource.disconnect();
      } catch {}
      this.inputSource = null;
    }
    if (this.silentGain) {
      try {
        this.silentGain.disconnect();
      } catch {}
      this.silentGain = null;
    }
    if (this.workletUrl) {
      try {
        URL.revokeObjectURL(this.workletUrl);
      } catch {}
      this.workletUrl = null;
    }
    if (this.micStream) {
      try {
        this.micStream.getTracks().forEach((t) => t.stop());
      } catch {}
      this.micStream = null;
    }
    if (this.inputCtx && this.inputCtx.state !== 'closed') {
      try {
        await this.inputCtx.close();
      } catch {}
      this.inputCtx = null;
    }
    if (this.outputCtx && this.outputCtx.state !== 'closed') {
      try {
        await this.outputCtx.close();
      } catch {}
      this.outputCtx = null;
      this.analyserNode = null;
    }

    this.callbacks.onUserSpeakingChange(false, 0);
    this.callbacks.onAiSpeakingChange(false, 0);
    this.callbacks.onStateChange('ENDED', 'Conversation ended');
  }
}
