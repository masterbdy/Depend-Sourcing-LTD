import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PhoneCall,
  PhoneOff,
  Mic,
  MicOff,
  Volume2,
  MessageSquareText,
  History,
  Trash2,
  RotateCcw,
  Sparkles,
  Briefcase,
  Plane,
  Coffee,
  Globe,
  AlertCircle,
  WifiOff,
  CheckCircle2,
  Eye,
  EyeOff,
  ChevronRight,
  Clock,
  ShieldCheck,
  Radio,
  X,
  Languages,
  GraduationCap,
  Lock,
} from 'lucide-react';
import friendAvatarUrl from '../../src/assets/images/english_friend_avatar_1795504180229.jpg';
import { UserRole } from '../../types';
import {
  resolveActiveBearerToken,
  subscribeLiveAiAuthChanges,
} from '../../services/liveAiAuthClient';
import { useLiveAiAccessState } from '../../services/liveAiPermissionClient';
import {
  ENGLISH_LIVE_VOICES,
  ENGLISH_LIVE_PRACTICE_TOPICS,
  EnglishLiveConversationMode,
  EnglishLivePracticeTopic,
  EnglishLiveVoiceId,
} from '../../services/englishLiveConfig';
import {
  EnglishLiveSessionClient,
  LiveConnectionState,
} from '../../services/englishLiveClient';
import {
  EnglishLiveSessionRecord,
  EnglishLiveTranscriptTurn,
  buildResumeSummary,
  clearEnglishLiveHistory,
  deleteEnglishLiveSession,
  loadEnglishLivePreferences,
  loadEnglishLiveSessions,
  resolveEnglishLiveUserId,
  saveEnglishLivePreferences,
  saveEnglishLiveSession,
} from '../../services/englishLiveHistoryService';
import { SessionCorrectionTracker } from '../../services/englishCorrectionClient';
import type { EnglishSentenceCorrection } from '../../services/englishCorrectionTypes';
import {
  SessionTranslationTracker,
  type TurnTranslationState,
} from '../../services/englishTranslationClient';
import { EnglishCorrectionCard } from './EnglishCorrectionCard';
import {
  AiEnglishTeacherPanel,
  TeacherBanglaCorrectionCard,
} from './AiEnglishTeacherPanel';
import {
  getLessonById,
  selectNextCurriculumLesson,
  STRUCTURED_ENGLISH_CURRICULUM,
} from '../../services/englishTeacherCurriculum';
import {
  appendSessionSummaryToState,
  loadTeacherProgressState,
  resetTeacherProgressState,
  saveTeacherProgressState,
} from '../../services/englishTeacherHistoryService';
import {
  buildTeacherInitialGreetingPrompt,
  buildTeacherLiveContextSummary,
  requestTeacherStep,
} from '../../services/englishTeacherClient';
import type {
  StructuredLessonBlueprint,
  TeacherFocusArea,
  TeacherProgressState,
} from '../../services/englishTeacherTypes';

interface EnglishLiveFriendViewProps {
  currentUser: string | null;
  role?: UserRole | null;
  staffId?: string | null;
  firebaseConfig?: any;
  canAccessLiveAi?: boolean;
  onAwardXp?: (amount: number, reason: string) => void;
  onIncrementSpeakingMinutes?: (minutes: number) => void;
}

const TOPIC_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  'Daily Life': Coffee,
  'Business & Office': Briefcase,
  'Travel & Airports': Plane,
  'Work & Meetings': MessageSquareText,
  'General Knowledge': Globe,
};

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTimeLabel(isoOrMs: number): string {
  try {
    return new Date(isoOrMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function createTurnId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const WAVE_BAR_FACTORS = [0.35, 0.6, 0.85, 1.0, 0.78, 0.92, 0.65, 0.48, 0.72, 0.4];

export const EnglishLiveFriendView: React.FC<EnglishLiveFriendViewProps> = ({
  currentUser,
  role = null,
  staffId,
  firebaseConfig,
  canAccessLiveAi,
  onAwardXp,
  onIncrementSpeakingMinutes,
}) => {
  // User Identity Isolation
  const [resolvedIdentity, setResolvedIdentity] = useState<{
    userId: string;
    idToken?: string;
  }>({
    userId: staffId ? `staff_${staffId.toLowerCase()}` : `user_${(currentUser || 'learner').toLowerCase()}`,
  });

  // Conversation Configuration
  const [mode, setMode] = useState<EnglishLiveConversationMode>('free');
  const [practiceTopic, setPracticeTopic] = useState<EnglishLivePracticeTopic | string>('Daily Life');
  const [voiceName, setVoiceName] = useState<EnglishLiveVoiceId>('Zephyr');
  const [teacherProgress, setTeacherProgress] = useState<TeacherProgressState | null>(null);
  const [activeTeacherLesson, setActiveTeacherLesson] = useState<StructuredLessonBlueprint>(
    STRUCTURED_ENGLISH_CURRICULUM[0],
  );
  const [teacherFocusArea, setTeacherFocusArea] = useState<TeacherFocusArea>('auto');
  const [showLiveTranscript, setShowLiveTranscript] = useState(true);
  const [showEnglishCorrections, setShowEnglishCorrections] = useState(true);
  const [showBengaliTranslation, setShowBengaliTranslation] = useState(false);
  const [saveTranscriptEnabled, setSaveTranscriptEnabled] = useState(true);

  // Live Call Runtime State
  const [connectionState, setConnectionState] = useState<LiveConnectionState>('IDLE');
  const [statusDetail, setStatusDetail] = useState<string>('Ready for a live English voice call');
  const [isMuted, setIsMuted] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [userLevel, setUserLevel] = useState(0);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [aiLevel, setAiLevel] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [errorBanner, setErrorBanner] = useState<{ code: string; message: string } | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [avatarLoadError, setAvatarLoadError] = useState(false);

  // Transcript & History State
  const [turns, setTurns] = useState<EnglishLiveTranscriptTurn[]>([]);
  const [sessions, setSessions] = useState<EnglishLiveSessionRecord[]>([]);
  const [rightPanelTab, setRightPanelTab] = useState<'transcript' | 'history'>('transcript');
  const [inspectedSession, setInspectedSession] = useState<EnglishLiveSessionRecord | null>(null);
  const [resumeTarget, setResumeTarget] = useState<EnglishLiveSessionRecord | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [translationStates, setTranslationStates] = useState<Record<string, TurnTranslationState>>({});
  const [translationQuotaExhausted, setTranslationQuotaExhausted] = useState(false);

  const isCallActiveForPolling =
    connectionState === 'CONNECTING' ||
    connectionState === 'CONNECTED' ||
    connectionState === 'RECONNECTING';

  const liveAiAccess = useLiveAiAccessState({
    currentUser,
    role,
    staffId,
    pollIntervalMs: isCallActiveForPolling ? 4000 : 12000,
  });

  // Refs for stable callbacks & teardown
  const clientRef = useRef<EnglishLiveSessionClient | null>(null);
  const sessionStartedAtRef = useRef<string | null>(null);
  const durationSecondsRef = useRef<number>(0);
  const turnsRef = useRef<EnglishLiveTranscriptTurn[]>([]);
  const saveTranscriptRef = useRef<boolean>(saveTranscriptEnabled);
  const showCorrectionsRef = useRef<boolean>(showEnglishCorrections);
  const showBengaliTranslationRef = useRef<boolean>(showBengaliTranslation);
  const aiSpeakingRef = useRef<boolean>(aiSpeaking);
  const activeModeRef = useRef<EnglishLiveConversationMode>(mode);
  const activeTopicRef = useRef<string>(practiceTopic);
  const activeVoiceRef = useRef<EnglishLiveVoiceId>(voiceName);
  const teacherProgressRef = useRef<TeacherProgressState | null>(teacherProgress);
  const activeTeacherLessonRef = useRef<StructuredLessonBlueprint>(activeTeacherLesson);
  const teacherFocusAreaRef = useRef<TeacherFocusArea>(teacherFocusArea);
  const resolvedIdentityRef = useRef(resolvedIdentity);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const correctionTrackerRef = useRef<SessionCorrectionTracker>(new SessionCorrectionTracker());
  const correctionAbortRef = useRef<AbortController | null>(null);
  const translationTrackerRef = useRef<SessionTranslationTracker>(new SessionTranslationTracker());
  const translationAbortRef = useRef<AbortController | null>(null);
  const translationDebounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const activeTurnIndexRef = useRef<{ user: number | null; ai: number | null }>({
    user: null,
    ai: null,
  });

  useEffect(() => {
    teacherProgressRef.current = teacherProgress;
  }, [teacherProgress]);

  useEffect(() => {
    activeTeacherLessonRef.current = activeTeacherLesson;
  }, [activeTeacherLesson]);

  useEffect(() => {
    teacherFocusAreaRef.current = teacherFocusArea;
  }, [teacherFocusArea]);

  useEffect(() => {
    saveTranscriptRef.current = saveTranscriptEnabled;
  }, [saveTranscriptEnabled]);

  useEffect(() => {
    showCorrectionsRef.current = showEnglishCorrections;
  }, [showEnglishCorrections]);

  useEffect(() => {
    showBengaliTranslationRef.current = showBengaliTranslation;
  }, [showBengaliTranslation]);

  useEffect(() => {
    aiSpeakingRef.current = aiSpeaking;
  }, [aiSpeaking]);

  useEffect(() => {
    activeModeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    activeTopicRef.current = practiceTopic;
  }, [practiceTopic]);

  useEffect(() => {
    activeVoiceRef.current = voiceName;
  }, [voiceName]);

  useEffect(() => {
    resolvedIdentityRef.current = resolvedIdentity;
  }, [resolvedIdentity]);

  useEffect(() => {
    turnsRef.current = turns;
    if (showLiveTranscript && rightPanelTab === 'transcript') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [turns, showLiveTranscript, rightPanelTab]);

  // Resolve isolated per-user identity & load history + preferences
  useEffect(() => {
    let active = true;
    (async () => {
      const idInfo = await resolveEnglishLiveUserId({
        currentUser,
        staffId,
      });
      if (!active) return;
      setResolvedIdentity({ userId: idInfo.userId, idToken: idInfo.idToken });
      const [loadedSessions, loadedPrefs, loadedTeacher] = await Promise.all([
        loadEnglishLiveSessions(idInfo.userId, firebaseConfig?.databaseURL),
        loadEnglishLivePreferences(idInfo.userId, firebaseConfig?.databaseURL),
        loadTeacherProgressState(idInfo.userId, firebaseConfig?.databaseURL),
      ]);
      if (active) {
        setSessions(loadedSessions);
        const prefVal = Boolean(loadedPrefs?.showBengaliTranslation);
        showBengaliTranslationRef.current = prefVal;
        setShowBengaliTranslation(prefVal);
        setTeacherProgress(loadedTeacher);
        teacherProgressRef.current = loadedTeacher;
        const lesson = getLessonById(loadedTeacher.currentLessonId);
        setActiveTeacherLesson(lesson);
        activeTeacherLessonRef.current = lesson;
      }
    })();
    return () => {
      active = false;
    };
  }, [currentUser, staffId, firebaseConfig?.databaseURL]);

  // Keep verified Bearer session token synchronized with memory auth client
  useEffect(() => {
    let active = true;
    const syncToken = async () => {
      const token = await resolveActiveBearerToken();
      if (!active || !token) return;
      setResolvedIdentity((prev) => {
        if (prev.idToken === token) return prev;
        const next = { ...prev, idToken: token };
        resolvedIdentityRef.current = next;
        return next;
      });
    };
    void syncToken();
    const unsub = subscribeLiveAiAuthChanges(() => {
      void syncToken();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [currentUser, staffId]);

  // Online / Offline listeners
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      setIsOnline(false);
      setErrorBanner({
        code: 'OFFLINE',
        message: 'Internet connection is offline. Reconnect to continue live voice conversation.',
      });
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Live Call Duration Counter
  useEffect(() => {
    if (connectionState !== 'CONNECTED') return;
    const timer = setInterval(() => {
      setDurationSeconds((prev) => {
        const next = prev + 1;
        durationSecondsRef.current = next;
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [connectionState]);

  const clearAllTranslationTimers = useCallback(() => {
    for (const timer of translationDebounceTimersRef.current.values()) {
      clearTimeout(timer);
    }
    translationDebounceTimersRef.current.clear();
  }, []);

  // Clean disconnect when leaving tab/component
  useEffect(() => {
    return () => {
      clearAllTranslationTimers();
      correctionAbortRef.current?.abort();
      correctionAbortRef.current = null;
      translationAbortRef.current?.abort();
      translationAbortRef.current = null;
      if (clientRef.current) {
        clientRef.current.disconnect().catch(() => {});
        clientRef.current = null;
      }
    };
  }, [clearAllTranslationTimers]);

  // Pipeline B: Independent asynchronous correction trigger (never writes to Pipeline A)
  const triggerIndependentCorrection = useCallback((turnId: string, fullText: string) => {
    if (!showCorrectionsRef.current) return;
    const clean = String(fullText || '').trim();
    if (!clean) return;

    const signal = correctionAbortRef.current?.signal;
    const prevAiTurn = [...turnsRef.current]
      .reverse()
      .find((t) => t.speaker === 'ai');

    if (activeModeRef.current === 'teacher' && teacherProgressRef.current) {
      const currProgress = teacherProgressRef.current;
      const currLesson = activeTeacherLessonRef.current;
      const historySnippet = turnsRef.current.slice(-6).map((t) => ({
        role: (t.speaker === 'user' ? 'student' : 'teacher') as 'student' | 'teacher',
        textEn: t.text,
      }));
      requestTeacherStep(
        {
          action: 'submit_answer',
          userId: resolvedIdentityRef.current.userId,
          userName: currentUser || undefined,
          focusArea: teacherFocusAreaRef.current,
          studentAnswer: clean,
          progressState: currProgress,
          currentLesson: currLesson,
          conversationHistory: historySnippet,
        },
        { idToken: resolvedIdentityRef.current.idToken, signal },
      )
        .then((res) => {
          if (!res.ok) return;
          if (res.mistakeCorrection) {
            setTurns((curr) =>
              curr.map((turn) =>
                turn.id === turnId
                  ? { ...turn, teacherCorrection: res.mistakeCorrection }
                  : turn,
              ),
            );
          }
          let nextProg: TeacherProgressState = {
            ...currProgress,
            evaluatedLevel: res.evaluatedLevel,
            levelScore: res.levelScore,
            levelEvaluated: res.levelEvaluated,
            currentLessonId: res.activeLesson.id,
            currentStepIndex: res.activeLesson.stepNumber,
            weakAreas: res.updatedWeakAreas,
            masteredTopics: res.updatedMasteredTopics,
            recentMistakes: res.mistakeCorrection?.hasMistake
              ? [
                  `${res.mistakeCorrection.ruleName}: ${res.mistakeCorrection.correctedSentence}`,
                  ...currProgress.recentMistakes,
                ].slice(0, 6)
              : currProgress.recentMistakes,
            memorySummary: res.updatedMemorySummary,
            totalSpokenAnswers: currProgress.totalSpokenAnswers + 1,
            correctAnswersCount:
              currProgress.correctAnswersCount + (res.isAnswerCorrect ? 1 : 0),
            updatedAt: new Date().toISOString(),
          };
          if (res.lessonCompleted) {
            nextProg = appendSessionSummaryToState(
              nextProg,
              {
                id: `sum_${res.activeLesson.id}_${Date.now()}`,
                lessonId: res.activeLesson.id,
                lessonTitle: res.activeLesson.title,
                level: res.evaluatedLevel,
                category: res.activeLesson.category,
                scorePct: res.levelScore,
                turnsCount: turnsRef.current.length,
                mistakesFixedCount: turnsRef.current.filter((t) => t.teacherCorrection?.hasMistake)
                  .length,
                summaryNote: res.updatedMemorySummary,
                completedAt: new Date().toISOString(),
              },
              [],
            );
          }
          teacherProgressRef.current = nextProg;
          setTeacherProgress(nextProg);
          void saveTeacherProgressState(
            resolvedIdentityRef.current.userId,
            nextProg,
            firebaseConfig?.databaseURL,
          );
        })
        .catch(() => {});
      return;
    }

    correctionTrackerRef.current
      .analyzeTurnSentences(turnId, clean, {
        userId: resolvedIdentityRef.current.userId,
        idToken: resolvedIdentityRef.current.idToken,
        context: prevAiTurn?.text,
        signal,
        onSentenceAnalyzed: (correction: EnglishSentenceCorrection) => {
          if (!correction.hasMistake && !correction.isLowConfidenceAsr) return;
          setTurns((curr) =>
            curr.map((turn) => {
              if (turn.id !== turnId) return turn;
              const existing = turn.corrections || [];
              if (existing.some((c) => c.sentenceId === correction.sentenceId)) {
                return turn;
              }
              return {
                ...turn,
                corrections: [...existing, correction],
              };
            }),
          );
        },
      })
      .catch(() => {});
  }, [currentUser, firebaseConfig?.databaseURL]);

  // Pipeline C: Independent asynchronous Bengali translation for AI English replies only
  const applyTranslationToState = useCallback(
    (turnId: string, bengaliTranslation: string, target: 'live' | 'history') => {
      if (target === 'live') {
        turnsRef.current = turnsRef.current.map((t) =>
          t.id === turnId ? { ...t, bengaliTranslation } : t,
        );
        setTurns((curr) =>
          curr.map((t) => (t.id === turnId ? { ...t, bengaliTranslation } : t)),
        );
      } else {
        setInspectedSession((curr) =>
          curr
            ? {
                ...curr,
                turns: curr.turns.map((t) =>
                  t.id === turnId ? { ...t, bengaliTranslation } : t,
                ),
              }
            : curr,
        );
        setSessions((curr) =>
          curr.map((s) =>
            s.turns.some((t) => t.id === turnId)
              ? {
                  ...s,
                  turns: s.turns.map((t) =>
                    t.id === turnId ? { ...t, bengaliTranslation } : t,
                  ),
                }
              : s,
          ),
        );
      }
    },
    [],
  );

  const enqueueTranslationForTurn = useCallback(
    (
      turnId: string,
      fullText: string,
      target: 'live' | 'history' = 'live',
      isManualRetry: boolean = false,
    ) => {
      if (!showBengaliTranslationRef.current) return;
      const clean = String(fullText || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;

      if (!translationAbortRef.current || translationAbortRef.current.signal.aborted) {
        translationAbortRef.current = new AbortController();
      }
      const signal = translationAbortRef.current.signal;

      translationTrackerRef.current
        .enqueueTranslation({
          turnId,
          text: clean,
          userId: resolvedIdentityRef.current.userId,
          idToken: resolvedIdentityRef.current.idToken,
          signal,
          isManualRetry,
          onStatusChange: (id, statusState) => {
            setTranslationStates((prev) => ({
              ...prev,
              [id]: statusState,
            }));
            if (statusState.status === 'quota_exhausted') {
              setTranslationQuotaExhausted(true);
            } else if (statusState.status === 'available') {
              setTranslationQuotaExhausted(translationTrackerRef.current.isQuotaExhausted());
            }
          },
        })
        .then((res) => {
          if (res.ok) {
            applyTranslationToState(turnId, res.bengaliTranslation, target);
          }
        })
        .catch(() => {});
    },
    [applyTranslationToState],
  );

  // Wait until AI completes speaking & debounce rapid transcript chunks so we translate once per complete reply
  const scheduleAiTurnTranslation = useCallback(
    (turnId: string, target: 'live' | 'history' = 'live', delayMs: number = 900) => {
      if (!showBengaliTranslationRef.current) return;

      const existingTimer = translationDebounceTimersRef.current.get(turnId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        translationDebounceTimersRef.current.delete(turnId);
      }

      const dispatchLatest = () => {
        translationDebounceTimersRef.current.delete(turnId);
        if (!showBengaliTranslationRef.current) return;

        // Wait gently if the same turn is still actively streaming chunks (unless explicit flush with delayMs=0)
        if (delayMs > 0 && activeTurnIndexRef.current.ai !== null) {
          const activeAi = turnsRef.current[activeTurnIndexRef.current.ai];
          if (activeAi?.id === turnId) {
            return;
          }
        }

        const latestTurn =
          target === 'live'
            ? turnsRef.current.find((t) => t.id === turnId)
            : inspectedSession?.turns.find((t) => t.id === turnId);
        if (!latestTurn || latestTurn.speaker !== 'ai' || latestTurn.bengaliTranslation) return;

        enqueueTranslationForTurn(turnId, latestTurn.text, target, false);
      };

      if (delayMs <= 0) {
        dispatchLatest();
        return;
      }

      const timer = setTimeout(dispatchLatest, delayMs);
      translationDebounceTimersRef.current.set(turnId, timer);
    },
    [enqueueTranslationForTurn, inspectedSession],
  );

  const handleToggleBengaliTranslation = useCallback(
    (nextEnabled: boolean) => {
      showBengaliTranslationRef.current = nextEnabled;
      setShowBengaliTranslation(nextEnabled);

      saveEnglishLivePreferences(
        resolvedIdentityRef.current.userId,
        { showBengaliTranslation: nextEnabled },
        firebaseConfig?.databaseURL,
      ).catch(() => {});

      if (!nextEnabled) {
        clearAllTranslationTimers();
        return;
      }

      turnsRef.current.forEach((turn, idx) => {
        if (
          turn.speaker === 'ai' &&
          !turn.bengaliTranslation &&
          activeTurnIndexRef.current.ai !== idx
        ) {
          enqueueTranslationForTurn(turn.id, turn.text, 'live', false);
        }
      });
      if (inspectedSession) {
        inspectedSession.turns.forEach((turn) => {
          if (turn.speaker === 'ai' && !turn.bengaliTranslation) {
            enqueueTranslationForTurn(turn.id, turn.text, 'history', false);
          }
        });
      }
    },
    [clearAllTranslationTimers, enqueueTranslationForTurn, firebaseConfig?.databaseURL, inspectedSession],
  );

  const handleRetryTranslation = useCallback(
    (turn: EnglishLiveTranscriptTurn, target: 'live' | 'history' = 'live') => {
      setTranslationQuotaExhausted(false);
      enqueueTranslationForTurn(turn.id, turn.text, target, true);
    },
    [enqueueTranslationForTurn],
  );

  const handleRetryAllPendingTranslations = useCallback(() => {
    setTranslationQuotaExhausted(false);
    if (!translationAbortRef.current || translationAbortRef.current.signal.aborted) {
      translationAbortRef.current = new AbortController();
    }
    const signal = translationAbortRef.current.signal;

    const targetTurns =
      rightPanelTab === 'history' && inspectedSession ? inspectedSession.turns : turnsRef.current;
    const targetMode: 'live' | 'history' =
      rightPanelTab === 'history' && inspectedSession ? 'history' : 'live';

    translationTrackerRef.current.clearQuotaLock();
    targetTurns.forEach((turn, idx) => {
      if (
        turn.speaker === 'ai' &&
        !turn.bengaliTranslation &&
        (targetMode === 'history' || activeTurnIndexRef.current.ai !== idx)
      ) {
        enqueueTranslationForTurn(turn.id, turn.text, targetMode, true);
      }
    });
    void signal;
  }, [enqueueTranslationForTurn, inspectedSession, rightPanelTab]);

  const upsertStreamingTurn = useCallback(
    (speaker: 'user' | 'ai', incomingText: string, finished: boolean) => {
      const clean = incomingText.replace(/\s+/g, ' ');
      if (!clean.trim()) return;

      const next = [...turnsRef.current];
      const otherSpeaker = speaker === 'user' ? 'ai' : 'user';
      let finalizedUserTurn: { id: string; text: string } | null = null;
      let finalizedAiTurnId: string | null = null;

      const closingOtherIdx = activeTurnIndexRef.current[otherSpeaker];
      if (otherSpeaker === 'user' && closingOtherIdx !== null && next[closingOtherIdx]) {
        finalizedUserTurn = {
          id: next[closingOtherIdx].id,
          text: next[closingOtherIdx].text,
        };
      } else if (otherSpeaker === 'ai' && closingOtherIdx !== null && next[closingOtherIdx]) {
        finalizedAiTurnId = next[closingOtherIdx].id;
      }
      activeTurnIndexRef.current[otherSpeaker] = null;

      const existingIdx = activeTurnIndexRef.current[speaker];
      const nowMs = Date.now();

      // Also combine short consecutive AI fragments if they belong to the same continuous reply (< 3.5s)
      const prevTurn = next.length > 0 ? next[next.length - 1] : null;
      const canCoalesceConsecutiveAi =
        speaker === 'ai' &&
        existingIdx === null &&
        prevTurn !== null &&
        prevTurn.speaker === 'ai' &&
        !prevTurn.bengaliTranslation &&
        nowMs - prevTurn.createdAtMs < 3500;

      const targetIdx =
        existingIdx !== null && next[existingIdx]?.speaker === speaker
          ? existingIdx
          : canCoalesceConsecutiveAi
            ? next.length - 1
            : null;

      if (targetIdx !== null && next[targetIdx]) {
        // Cancel any pending debounce translation while AI keeps speaking this turn
        if (speaker === 'ai') {
          const pendingTimer = translationDebounceTimersRef.current.get(next[targetIdx].id);
          if (pendingTimer) {
            clearTimeout(pendingTimer);
            translationDebounceTimersRef.current.delete(next[targetIdx].id);
          }
        }

        const prevText = next[targetIdx].text;
        const needsSpace =
          prevText.length > 0 &&
          !/\s$/.test(prevText) &&
          !/^[.,!?;:'")\s]/.test(clean);
        const mergedText = `${prevText}${needsSpace ? ' ' : ''}${clean}`.trim();
        next[targetIdx] = {
          ...next[targetIdx],
          text: mergedText,
        };
        if (finished) {
          if (speaker === 'user') {
            finalizedUserTurn = {
              id: next[targetIdx].id,
              text: mergedText,
            };
          } else {
            finalizedAiTurnId = next[targetIdx].id;
          }
          activeTurnIndexRef.current[speaker] = null;
        } else {
          activeTurnIndexRef.current[speaker] = targetIdx;
        }
      } else {
        const created: EnglishLiveTranscriptTurn = {
          id: createTurnId(speaker),
          speaker,
          text: clean.trim(),
          timestamp: formatTimeLabel(nowMs),
          createdAtMs: nowMs,
        };
        next.push(created);
        if (finished) {
          if (speaker === 'user') {
            finalizedUserTurn = {
              id: created.id,
              text: created.text,
            };
          } else {
            finalizedAiTurnId = created.id;
          }
          activeTurnIndexRef.current[speaker] = null;
        } else {
          activeTurnIndexRef.current[speaker] = next.length - 1;
        }
      }

      turnsRef.current = next;
      setTurns(next);

      if (finalizedUserTurn) {
        triggerIndependentCorrection(finalizedUserTurn.id, finalizedUserTurn.text);
      }
      if (finalizedAiTurnId) {
        scheduleAiTurnTranslation(finalizedAiTurnId, 'live', 950);
      }
    },
    [scheduleAiTurnTranslation, triggerIndependentCorrection],
  );

  const finalizeAndPersistCall = useCallback(async () => {
    const elapsed = durationSecondsRef.current;
    const startedAt = sessionStartedAtRef.current;
    sessionStartedAtRef.current = null;

    if (elapsed >= 20) {
      const earnedMins = Math.max(1, Math.round(elapsed / 60));
      onIncrementSpeakingMinutes?.(earnedMins);
      onAwardXp?.(Math.min(40, Math.max(10, earnedMins * 8)), 'English AI Live Friend Call');
    }

    const capturedTurns = turnsRef.current;
    if (saveTranscriptRef.current && startedAt && (capturedTurns.length > 0 || elapsed >= 5)) {
      const firstMeaningful =
        capturedTurns.find((t) => t.speaker === 'user')?.text ||
        capturedTurns[0]?.text ||
        `${
          activeModeRef.current === 'teacher'
            ? `Teacher: ${activeTeacherLessonRef.current.title}`
            : activeModeRef.current === 'practice'
              ? activeTopicRef.current
              : 'Free Conversation'
        } call (${formatDuration(elapsed)})`;

      const record: EnglishLiveSessionRecord = {
        id: `live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: resolvedIdentityRef.current.userId,
        userName: currentUser || undefined,
        language: 'en',
        mode: activeModeRef.current,
        practiceTopic:
          activeModeRef.current === 'teacher'
            ? `Teacher: ${activeTeacherLessonRef.current.title}`
            : activeModeRef.current === 'practice'
              ? activeTopicRef.current
              : 'Free Conversation',
        voiceName: activeVoiceRef.current,
        startedAt,
        endedAt: new Date().toISOString(),
        durationSeconds: elapsed,
        turns: capturedTurns,
        previewText: firstMeaningful.slice(0, 140),
      };

      try {
        const updated = await saveEnglishLiveSession(
          resolvedIdentityRef.current.userId,
          record,
          firebaseConfig?.databaseURL,
        );
        setSessions(updated);
      } catch {
        // Non-blocking storage fallback
      }
    }
  }, [currentUser, firebaseConfig?.databaseURL, onAwardXp, onIncrementSpeakingMinutes]);

  const isCallActive =
    connectionState === 'CONNECTING' ||
    connectionState === 'CONNECTED' ||
    connectionState === 'RECONNECTING';

  const handleStartCall = async () => {
    if (isCallActive) return;

    const latestPerm = await liveAiAccess.refreshNow();
    const latestToken = await resolveActiveBearerToken();
    if (latestToken) {
      setResolvedIdentity((prev) => {
        const next = { ...prev, idToken: latestToken };
        resolvedIdentityRef.current = next;
        return next;
      });
    }

    if (!latestPerm.ok && (latestPerm.errorCode === 'NO_AUTH_TOKEN' || latestPerm.errorCode === 'AUTH_ERROR')) {
      setErrorBanner({
        code: 'AUTH_ERROR',
        message: 'Your session needs to be refreshed. Please sign out and log back in to start a Live AI call.',
      });
      return;
    }

    if (role !== UserRole.ADMIN && (!latestPerm.ok || !latestPerm.allowed)) {
      setErrorBanner({
        code: 'PERMISSION_DENIED',
        message: latestPerm.error || 'Live AI Chat access is disabled for your account. Please ask an Admin to enable it in Access Control.',
      });
      return;
    }

    if (!isOnline) {
      setErrorBanner({
        code: 'OFFLINE',
        message: 'You appear to be offline. Connect to the internet to start a live English call.',
      });
      return;
    }

    setErrorBanner(null);
    setNoticeBanner(null);
    setTurns([]);
    turnsRef.current = [];
    clearAllTranslationTimers();
    correctionAbortRef.current?.abort();
    correctionAbortRef.current = new AbortController();
    correctionTrackerRef.current.reset();
    translationAbortRef.current?.abort();
    translationAbortRef.current = new AbortController();
    translationTrackerRef.current.reset();
    setTranslationStates({});
    setTranslationQuotaExhausted(false);
    activeTurnIndexRef.current = { user: null, ai: null };
    setDurationSeconds(0);
    durationSecondsRef.current = 0;
    setIsMuted(false);
    setInspectedSession(null);
    sessionStartedAtRef.current = new Date().toISOString();

    const client = new EnglishLiveSessionClient({
      onStateChange: (nextState, detail) => {
        setConnectionState(nextState);
        if (detail) setStatusDetail(detail);
      },
      onUserSpeakingChange: (speaking, level) => {
        setUserSpeaking(speaking);
        setUserLevel(level);
      },
      onAiSpeakingChange: (speaking, level) => {
        setAiSpeaking(speaking);
        setAiLevel(level);
      },
      onInputTranscript: (text, finished) => {
        upsertStreamingTurn('user', text, finished);
      },
      onOutputTranscript: (text, finished) => {
        upsertStreamingTurn('ai', text, finished);
      },
      onTurnComplete: () => {
        const openAiIdx = activeTurnIndexRef.current.ai;
        if (openAiIdx !== null && turnsRef.current[openAiIdx]) {
          const aiTurn = turnsRef.current[openAiIdx];
          activeTurnIndexRef.current.ai = null;
          scheduleAiTurnTranslation(aiTurn.id, 'live', 650);
        }
      },
      onInterrupted: () => {
        const openAiIdx = activeTurnIndexRef.current.ai;
        if (openAiIdx !== null && turnsRef.current[openAiIdx]) {
          const aiTurn = turnsRef.current[openAiIdx];
          activeTurnIndexRef.current.ai = null;
          scheduleAiTurnTranslation(aiTurn.id, 'live', 650);
        } else {
          activeTurnIndexRef.current.ai = null;
        }
      },
      onError: (code, message) => {
        setErrorBanner({ code, message });
      },
    });

    clientRef.current = client;

    try {
      await client.connect({
        userId: resolvedIdentity.userId,
        userName: currentUser || undefined,
        idToken: resolvedIdentity.idToken,
        mode,
        practiceTopic:
          mode === 'teacher'
            ? activeTeacherLesson.title
            : mode === 'practice'
              ? practiceTopic
              : 'Free Conversation',
        voiceName,
        resumeSummary: resumeTarget ? buildResumeSummary(resumeTarget) : undefined,
        teacherContext:
          mode === 'teacher'
            ? buildTeacherLiveContextSummary(teacherProgress, activeTeacherLesson)
            : undefined,
        initialGreetingPrompt:
          mode === 'teacher'
            ? buildTeacherInitialGreetingPrompt(teacherProgress, activeTeacherLesson)
            : undefined,
      });
    } catch (err: any) {
      sessionStartedAtRef.current = null;
      await client.disconnect().catch(() => {});
      clientRef.current = null;
      setConnectionState('ERROR');
      setStatusDetail(err?.message || 'Unable to start live voice conversation.');
    }
  };

  const handleEndCall = async () => {
    const trailingUserIdx = activeTurnIndexRef.current.user;
    if (trailingUserIdx !== null && turnsRef.current[trailingUserIdx]) {
      const trailingTurn = turnsRef.current[trailingUserIdx];
      triggerIndependentCorrection(trailingTurn.id, trailingTurn.text);
      activeTurnIndexRef.current.user = null;
    }

    const trailingAiIdx = activeTurnIndexRef.current.ai;
    if (trailingAiIdx !== null && turnsRef.current[trailingAiIdx]) {
      const trailingAiTurn = turnsRef.current[trailingAiIdx];
      activeTurnIndexRef.current.ai = null;
      scheduleAiTurnTranslation(trailingAiTurn.id, 'live', 0);
    }

    const activeClient = clientRef.current;
    clientRef.current = null;
    setUserSpeaking(false);
    setUserLevel(0);
    setAiSpeaking(false);
    setAiLevel(0);

    if (activeClient) {
      await activeClient.disconnect().catch(() => {});
    } else {
      setConnectionState('ENDED');
      setStatusDetail('Conversation ended');
    }

    await finalizeAndPersistCall();
  };

  // Immediate mid-session revocation enforcement
  const effectiveAllowed =
    role === UserRole.ADMIN
      ? true
      : typeof canAccessLiveAi === 'boolean'
        ? canAccessLiveAi && (!liveAiAccess.verified || liveAiAccess.allowed)
        : liveAiAccess.allowed;

  useEffect(() => {
    if (!effectiveAllowed && (liveAiAccess.verified || (role !== null && role !== UserRole.ADMIN))) {
      if (clientRef.current || isCallActive) {
        void handleEndCall();
        setErrorBanner({
          code: 'PERMISSION_REVOKED',
          message: 'Your Live AI Chat access has been disabled or revoked by Admin.',
        });
      }
    }
  }, [effectiveAllowed, liveAiAccess.verified, role, isCallActive]);

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    clientRef.current?.setMuted(nextMuted);
  };

  const handleDeleteSession = async (sessionId: string) => {
    const updated = await deleteEnglishLiveSession(
      resolvedIdentity.userId,
      sessionId,
      firebaseConfig?.databaseURL,
    );
    setSessions(updated);
    if (inspectedSession?.id === sessionId) {
      setInspectedSession(null);
    }
    if (resumeTarget?.id === sessionId) {
      setResumeTarget(null);
    }
  };

  const handleClearAllHistory = async () => {
    await clearEnglishLiveHistory(resolvedIdentity.userId, firebaseConfig?.databaseURL);
    setSessions([]);
    setInspectedSession(null);
    setResumeTarget(null);
    setConfirmClearAll(false);
    setNoticeBanner('All saved English Live conversation transcripts were cleared for your profile.');
  };

  const selectedVoiceMeta = useMemo(
    () => ENGLISH_LIVE_VOICES.find((v) => v.id === voiceName) || ENGLISH_LIVE_VOICES[0],
    [voiceName],
  );

  const statusMeta = useMemo(() => {
    switch (connectionState) {
      case 'CONNECTED':
        return {
          label: 'Live Connected',
          tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70',
        };
      case 'CONNECTING':
        return {
          label: 'Connecting...',
          tone: 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800/70',
        };
      case 'RECONNECTING':
        return {
          label: 'Reconnecting...',
          tone: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70',
        };
      case 'ERROR':
        return {
          label: 'Connection Error',
          tone: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70',
        };
      case 'ENDED':
        return {
          label: 'Call Ended',
          tone: 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
        };
      default:
        return {
          label: 'Ready to Call',
          tone: 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
        };
    }
  }, [connectionState]);

  const micStatusLabel = useMemo(() => {
    if (errorBanner?.code === 'MIC_PERMISSION_ERROR' || errorBanner?.code === 'MIC_UNSUPPORTED') {
      return 'Permission Needed';
    }
    if (!isCallActive) return 'Mic Ready';
    if (isMuted) return 'Mic Muted';
    return userSpeaking ? 'You are speaking' : 'Mic Live';
  }, [errorBanner?.code, isCallActive, isMuted, userSpeaking]);

  const isAccessDenied =
    role !== UserRole.ADMIN &&
    !effectiveAllowed &&
    (liveAiAccess.verified || role !== null);

  if (isAccessDenied) {
    return (
      <div className="max-w-3xl mx-auto">
        <div
          data-testid="live-ai-access-restricted"
          className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-sm"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <Lock className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-black text-slate-900 dark:text-white">
              Live AI Chat Access Restricted
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              Live AI Chat is disabled by default and requires explicit authorization from Admin in Learning Access Control.
            </p>
          </div>
          {errorBanner && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 max-w-md mx-auto">
              {errorBanner.message}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              English AI Live Friend
            </h2>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              English Only · Real-Time Voice Call · Partner: Alex
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Speak naturally like a live phone call—interrupt anytime, practice fluency, and get gentle English tips without slowing down.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap ${statusMeta.tone}`}
          >
            <Radio className={`w-3.5 h-3.5 ${connectionState === 'CONNECTED' ? 'animate-pulse' : ''}`} />
            <span>{statusMeta.label}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-black text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
            {formatDuration(durationSeconds)}
          </div>
        </div>
      </div>

      {/* Resumed Context Banner */}
      {resumeTarget && (
        <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-indigo-900 dark:text-indigo-200">
            <RotateCcw className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>
              <strong>Resuming Context:</strong> Continuing from your {resumeTarget.practiceTopic} conversation ({formatDuration(resumeTarget.durationSeconds)}). Press <strong>Start Conversation</strong> to continue with Alex.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setResumeTarget(null)}
            className="text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:underline whitespace-nowrap shrink-0"
          >
            Clear
          </button>
        </div>
      )}

      {/* Actionable Error / Offline Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200">
            {errorBanner.code === 'OFFLINE' ? (
              <WifiOff className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <p className="font-bold">Voice Connection Notice ({errorBanner.code})</p>
              <p className="text-rose-800 dark:text-rose-300">{errorBanner.message}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isCallActive && (
              <button
                type="button"
                onClick={handleStartCall}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold whitespace-nowrap"
              >
                Retry Call
              </button>
            )}
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="p-2 rounded-xl text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {noticeBanner && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{noticeBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeBanner(null)}
            className="font-bold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 2-Zone Responsive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7 cols): Live Voice Stage + Call Controls + Mode & Voice Setup */}
        <div className="lg:col-span-7 space-y-5">
          {/* Active Call Stage Card */}
          <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl border border-slate-800 p-5 sm:p-7 shadow-xl">
            <div className="flex flex-col items-center text-center space-y-5">
              {/* AI Friend Portrait with Live Speaking Halo */}
              <div className="relative">
                <div
                  className="absolute -inset-2.5 rounded-full transition-all duration-150 motion-reduce:transition-none pointer-events-none"
                  style={{
                    background: aiSpeaking
                      ? 'radial-gradient(circle, rgba(52,211,153,0.45) 0%, rgba(16,185,129,0) 70%)'
                      : userSpeaking && isCallActive
                        ? 'radial-gradient(circle, rgba(99,102,241,0.4) 0%, rgba(99,102,241,0) 70%)'
                        : 'transparent',
                    transform: aiSpeaking
                      ? `scale(${1 + aiLevel * 0.18})`
                      : userSpeaking && isCallActive
                        ? `scale(${1 + userLevel * 0.14})`
                        : 'scale(1)',
                  }}
                />
                <div
                  className={`relative w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 shadow-2xl transition-colors ${
                    aiSpeaking
                      ? 'border-emerald-400'
                      : isCallActive
                        ? 'border-indigo-400'
                        : 'border-slate-700'
                  }`}
                >
                  {!avatarLoadError ? (
                    <img
                      src={friendAvatarUrl}
                      alt="Alex — AI English Conversation Friend"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarLoadError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-indigo-600 to-emerald-600 flex items-center justify-center">
                      <span className="text-3xl font-black text-white">A</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Partner Info & Turn Indicators */}
              <div className="space-y-1">
                <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                  {mode === 'teacher' ? 'Alex · AI English Teacher' : 'Alex · English Friend'}
                </h3>
                <p className="text-xs text-slate-300 font-medium">
                  {selectedVoiceMeta.name} ({selectedVoiceMeta.tone}) ·{' '}
                  {mode === 'teacher'
                    ? `AI English Teacher · ${teacherProgress?.evaluatedLevel || 'A1'}`
                    : mode === 'practice'
                      ? `Practice: ${practiceTopic}`
                      : 'Free Conversation'}
                </p>
                <p className="text-xs text-indigo-200 font-semibold pt-1">
                  {aiSpeaking
                    ? 'Alex is speaking — speak anytime to interrupt'
                    : isCallActive
                      ? isMuted
                        ? 'Microphone is muted — unmute to continue talking'
                        : userSpeaking
                          ? 'Hearing you clearly...'
                          : 'Listening for your voice...'
                      : statusDetail}
                </p>
              </div>

              {/* Dual Reactive Waveforms (AI & Microphone) */}
              <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* AI Waveform */}
                <div className="bg-white/5 border border-white/10 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-left">
                    <Volume2
                      className={`w-4 h-4 shrink-0 ${
                        aiSpeaking ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    />
                    <div>
                      <p className="text-[11px] font-bold text-slate-300">AI Voice</p>
                      <p className="text-xs font-bold text-white">
                        {aiSpeaking ? 'Speaking' : isCallActive ? 'Ready' : 'Standby'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 h-8" aria-hidden="true">
                    {WAVE_BAR_FACTORS.map((factor, idx) => {
                      const barPct = aiSpeaking
                        ? Math.max(18, Math.min(100, Math.round((0.25 + aiLevel * 0.95) * factor * 100)))
                        : isCallActive
                          ? 18
                          : 12;
                      return (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all duration-75 motion-reduce:transition-none ${
                            aiSpeaking ? 'bg-emerald-400' : 'bg-slate-600'
                          }`}
                          style={{ height: `${barPct}%` }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* User Microphone Waveform */}
                <div className="bg-white/5 border border-white/10 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-left">
                    {isMuted ? (
                      <MicOff className="w-4 h-4 shrink-0 text-amber-400" />
                    ) : (
                      <Mic
                        className={`w-4 h-4 shrink-0 ${
                          userSpeaking && isCallActive ? 'text-indigo-400' : 'text-slate-400'
                        }`}
                      />
                    )}
                    <div>
                      <p className="text-[11px] font-bold text-slate-300">Microphone</p>
                      <p className="text-xs font-bold text-white">{micStatusLabel}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 h-8" aria-hidden="true">
                    {WAVE_BAR_FACTORS.map((factor, idx) => {
                      const barPct =
                        isCallActive && !isMuted
                          ? userSpeaking
                            ? Math.max(
                                20,
                                Math.min(100, Math.round((0.25 + userLevel * 1.1) * factor * 100)),
                              )
                            : 18
                          : 12;
                      return (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all duration-75 motion-reduce:transition-none ${
                            isMuted
                              ? 'bg-amber-500/50'
                              : userSpeaking && isCallActive
                                ? 'bg-indigo-400'
                                : 'bg-slate-600'
                          }`}
                          style={{ height: `${barPct}%` }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Primary Phone Call Controls (Thumb-Zone Friendly >=48px) */}
              <div className="w-full flex flex-wrap items-center justify-center gap-3 pt-2">
                {!isCallActive ? (
                  <button
                    type="button"
                    onClick={handleStartCall}
                    disabled={!isOnline}
                    className="min-h-[48px] px-7 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-emerald-500/25 transition-all active:scale-[0.98] whitespace-nowrap shrink-0"
                  >
                    <PhoneCall className="w-4 h-4 shrink-0" />
                    <span>Start Conversation</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className={`min-h-[48px] px-5 py-3 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 border transition-all active:scale-[0.98] whitespace-nowrap shrink-0 ${
                        isMuted
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                          : 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                      }`}
                    >
                      {isMuted ? (
                        <>
                          <MicOff className="w-4 h-4 shrink-0" />
                          <span>Unmute Mic</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-4 h-4 shrink-0" />
                          <span>Mute Mic</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleEndCall}
                      className="min-h-[48px] px-6 py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-rose-600/30 transition-all active:scale-[0.98] whitespace-nowrap shrink-0"
                    >
                      <PhoneOff className="w-4 h-4 shrink-0" />
                      <span>End Conversation</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Mode & Voice Configuration Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Conversation Setup
              </h3>
              {isCallActive && (
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  End current call to change mode or voice
                </span>
              )}
            </div>

            {/* Mode Selector */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block">
                Conversation Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={isCallActive}
                  onClick={() => setMode('free')}
                  className={`p-3.5 rounded-2xl border text-left transition-all disabled:opacity-60 ${
                    mode === 'free'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-500'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-black text-slate-900 dark:text-white">
                      Free Conversation
                    </span>
                    <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Talk naturally about anything—everyday life, hobbies, movies, work, or ideas.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isCallActive}
                  onClick={() => setMode('practice')}
                  className={`p-3.5 rounded-2xl border text-left transition-all disabled:opacity-60 ${
                    mode === 'practice'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-500'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-black text-slate-900 dark:text-white">
                      English Practice
                    </span>
                    <Briefcase className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Build fluency & useful vocabulary across daily life, office, and travel topics.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isCallActive}
                  onClick={() => setMode('teacher')}
                  className={`p-3.5 rounded-2xl border text-left transition-all disabled:opacity-60 ${
                    mode === 'teacher'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-500'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-black text-slate-900 dark:text-white">
                      AI English Teacher
                    </span>
                    <GraduationCap className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Your personal AI teacher. Learn English step by step with interactive lessons, speaking practice, and real-time corrections.
                  </p>
                </button>
              </div>
            </div>

            {/* Practice Topic Selector (when English Practice is selected) */}
            {mode === 'practice' && (
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block">
                  Practice Topic
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ENGLISH_LIVE_PRACTICE_TOPICS.map((topic) => {
                    const Icon = TOPIC_ICONS[topic] || Globe;
                    const selected = practiceTopic === topic;
                    return (
                      <button
                        key={topic}
                        type="button"
                        disabled={isCallActive}
                        onClick={() => setPracticeTopic(topic)}
                        className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all disabled:opacity-60 ${
                          selected
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{topic}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Structured Lesson & Progress Companion (when AI English Teacher is selected) */}
            {mode === 'teacher' && (
              <AiEnglishTeacherPanel
                progress={teacherProgress}
                activeLesson={activeTeacherLesson}
                focusArea={teacherFocusArea}
                isCallActive={isCallActive}
                onSelectFocusArea={(area) => {
                  setTeacherFocusArea(area);
                  const chosen = selectNextCurriculumLesson({
                    evaluatedLevel: teacherProgress?.evaluatedLevel || 'A1',
                    completedLessonIds: teacherProgress?.completedLessonIds || [],
                    focusArea: area,
                  });
                  setActiveTeacherLesson(chosen);
                  if (isCallActive) {
                    clientRef.current?.sendTextTurn(
                      `Let's switch to the ${area.replace('_', ' ')} lesson: "${chosen.title}". Please teach the rule "${chosen.formulaOrRule}" briefly and ask me "${chosen.promptQuestionEn}"`,
                    );
                  }
                }}
                onSelectLesson={(lesson) => {
                  setActiveTeacherLesson(lesson);
                  if (teacherProgress) {
                    const updated = {
                      ...teacherProgress,
                      currentLessonId: lesson.id,
                      currentStepIndex: lesson.stepNumber,
                    };
                    setTeacherProgress(updated);
                    void saveTeacherProgressState(
                      resolvedIdentity.userId,
                      updated,
                      firebaseConfig?.databaseURL,
                    );
                  }
                  if (isCallActive) {
                    clientRef.current?.sendTextTurn(
                      `Please teach me the structured lesson "${lesson.title}" now. Explain "${lesson.formulaOrRule}" clearly and ask me: "${lesson.promptQuestionEn}"`,
                    );
                  }
                }}
                onNextLesson={() => {
                  const completedWithCurrent = Array.from(
                    new Set([
                      ...(teacherProgress?.completedLessonIds || []),
                      activeTeacherLesson.id,
                    ]),
                  );
                  const nextLesson = selectNextCurriculumLesson({
                    evaluatedLevel: teacherProgress?.evaluatedLevel || 'A1',
                    completedLessonIds: completedWithCurrent,
                    focusArea: teacherFocusArea,
                  });
                  setActiveTeacherLesson(nextLesson);
                  if (teacherProgress) {
                    const nextProg = appendSessionSummaryToState(
                      {
                        ...teacherProgress,
                        currentLessonId: nextLesson.id,
                        currentStepIndex: nextLesson.stepNumber,
                      },
                      {
                        id: `sum_${activeTeacherLesson.id}_${Date.now()}`,
                        lessonId: activeTeacherLesson.id,
                        lessonTitle: activeTeacherLesson.title,
                        level: teacherProgress.evaluatedLevel,
                        category: activeTeacherLesson.category,
                        scorePct: teacherProgress.levelScore,
                        turnsCount: turnsRef.current.length,
                        mistakesFixedCount: turnsRef.current.filter(
                          (t) => t.teacherCorrection?.hasMistake,
                        ).length,
                        summaryNote: teacherProgress.memorySummary,
                        completedAt: new Date().toISOString(),
                      },
                      [],
                    );
                    setTeacherProgress(nextProg);
                    void saveTeacherProgressState(
                      resolvedIdentity.userId,
                      nextProg,
                      firebaseConfig?.databaseURL,
                    );
                  }
                  if (isCallActive) {
                    clientRef.current?.sendTextTurn(
                      `I am ready for the next lesson: "${nextLesson.title}". Please briefly congratulate me on completing "${activeTeacherLesson.title}", teach "${nextLesson.formulaOrRule}" clearly, and ask me: "${nextLesson.promptQuestionEn}"`,
                    );
                  }
                }}
                onResetProgress={() => {
                  void resetTeacherProgressState(
                    resolvedIdentity.userId,
                    firebaseConfig?.databaseURL,
                  ).then((fresh) => {
                    setTeacherProgress(fresh);
                    setActiveTeacherLesson(getLessonById(fresh.currentLessonId));
                    setNoticeBanner(
                      'AI English Teacher learning progress was reset to Step 1.',
                    );
                  });
                }}
              />
            )}

            {/* Voice Selection */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block">
                Friend Voice (Gemini Live Natural Voices)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {ENGLISH_LIVE_VOICES.map((voice) => {
                  const selected = voiceName === voice.id;
                  return (
                    <button
                      key={voice.id}
                      type="button"
                      disabled={isCallActive}
                      onClick={() => setVoiceName(voice.id)}
                      title={voice.description}
                      className={`p-2.5 rounded-xl border text-left transition-all disabled:opacity-60 ${
                        selected
                          ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/50 dark:border-indigo-500'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {voice.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {voice.tone}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Privacy & Transcript Toggles */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showLiveTranscript}
                  onChange={(e) => setShowLiveTranscript(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Show Live Transcript</span>
              </label>

              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showEnglishCorrections}
                  onChange={(e) => setShowEnglishCorrections(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Real-Time English Corrections</span>
              </label>

              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showBengaliTranslation}
                  onChange={(e) => handleToggleBengaliTranslation(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Show Bengali Translation</span>
              </label>

              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveTranscriptEnabled}
                  onChange={(e) => setSaveTranscriptEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Save Transcript to My History (No Audio Saved)</span>
              </label>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (5 cols): Live Transcript + Isolated User History */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
          {/* Panel Switcher */}
          <div className="flex items-center border-b border-slate-200 dark:border-slate-800 p-2 gap-1.5 bg-slate-50 dark:bg-slate-950/50">
            <button
              type="button"
              onClick={() => {
                setRightPanelTab('transcript');
                setInspectedSession(null);
              }}
              className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all whitespace-nowrap ${
                rightPanelTab === 'transcript'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm border border-slate-200/80 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MessageSquareText className="w-4 h-4 shrink-0" />
              <span>Live Transcript</span>
            </button>

            <button
              type="button"
              onClick={() => setRightPanelTab('history')}
              className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all whitespace-nowrap ${
                rightPanelTab === 'history'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm border border-slate-200/80 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="w-4 h-4 shrink-0" />
              <span>Saved History ({sessions.length})</span>
            </button>
          </div>

          {/* LIVE TRANSCRIPT TAB */}
          {rightPanelTab === 'transcript' && (
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {showLiveTranscript
                    ? 'Non-blocking real-time subtitles'
                    : 'Transcript display is paused'}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-pressed={showBengaliTranslation}
                    onClick={() => handleToggleBengaliTranslation(!showBengaliTranslation)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors whitespace-nowrap ${
                      showBengaliTranslation
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Show Bengali Translation for AI responses"
                  >
                    <Languages className="w-3.5 h-3.5 shrink-0" />
                    <span>বাংলা অর্থ: {showBengaliTranslation ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowLiveTranscript((prev) => !prev)}
                    className="inline-flex items-center gap-1 font-bold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                  >
                    {showLiveTranscript ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Hide</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" />
                        <span>Show</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showBengaliTranslation && translationQuotaExhausted && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <span>Translation quota exhausted · English conversation continues normally.</span>
                  <button
                    type="button"
                    onClick={handleRetryAllPendingTranslations}
                    className="font-bold underline shrink-0 hover:text-amber-700 dark:hover:text-amber-100"
                  >
                    Retry translation
                  </button>
                </div>
              )}

              {!showLiveTranscript ? (
                <div className="py-16 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <EyeOff className="w-7 h-7 mx-auto text-slate-400" />
                  <p className="font-semibold">Live transcript is hidden during your call.</p>
                  <p>Focus purely on listening and speaking, or toggle Show anytime.</p>
                </div>
              ) : turns.length === 0 ? (
                <div className="py-14 text-center space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
                  <PhoneCall className="w-7 h-7 mx-auto text-indigo-500/80" />
                  <p className="font-bold text-slate-700 dark:text-slate-300">
                    {isCallActive ? 'Conversation started...' : 'No active transcript yet'}
                  </p>
                  <p className="max-w-xs mx-auto leading-relaxed">
                    Tap <strong>Start Conversation</strong> and speak naturally in English. Your words and Alex&apos;s replies appear here live.
                  </p>
                </div>
              ) : (
                <div className="max-h-[420px] overflow-y-auto space-y-3 pr-1">
                  {turns.map((turn, turnIdx) => {
                    const isUser = turn.speaker === 'user';
                    const trState = translationStates[turn.id];
                    const isStillStreamingAi = !isUser && activeTurnIndexRef.current.ai === turnIdx;
                    return (
                      <div
                        key={turn.id}
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                            isUser
                              ? 'bg-indigo-600 text-white rounded-br-md'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-bl-md'
                          }`}
                        >
                          <p>{turn.text}</p>

                          {!isUser && showBengaliTranslation && (
                            <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                              <span className="block text-[10px] font-bold tracking-wide text-indigo-600 dark:text-indigo-400 mb-0.5">
                                বাংলা অর্থ
                              </span>
                              {turn.bengaliTranslation ? (
                                <p
                                  aria-label="Translation available"
                                  className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
                                >
                                  {turn.bengaliTranslation}
                                </p>
                              ) : isStillStreamingAi ||
                                trState?.status === 'translating' ||
                                trState?.status === 'queued' ? (
                                <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">
                                  Translating...
                                </p>
                              ) : trState?.status === 'quota_exhausted' ? (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300">
                                  <span>Translation quota exhausted</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRetryTranslation(turn, 'live')}
                                    className="font-bold underline shrink-0"
                                  >
                                    Retry translation
                                  </button>
                                </div>
                              ) : trState?.status === 'delayed' ? (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span>
                                    Translation temporarily delayed
                                    {trState.retryInSeconds ? ` (${trState.retryInSeconds}s)` : ''}
                                  </span>
                                  {!trState.retryInSeconds && (
                                    <button
                                      type="button"
                                      onClick={() => handleRetryTranslation(turn, 'live')}
                                      className="font-bold text-indigo-600 dark:text-indigo-400 underline shrink-0"
                                    >
                                      Retry translation
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleRetryTranslation(turn, 'live')}
                                  className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                                >
                                  Retry translation
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 mt-1 px-1 tabular-nums">
                          {isUser ? 'You' : 'Alex'} · {turn.timestamp}
                        </span>

                        {isUser &&
                          showEnglishCorrections &&
                          Array.isArray(turn.corrections) &&
                          turn.corrections.map((correction) => (
                            <EnglishCorrectionCard
                              key={correction.sentenceId}
                              correction={correction}
                            />
                          ))}

                        {isUser && turn.teacherCorrection && (
                          <TeacherBanglaCorrectionCard correction={turn.teacherCorrection} />
                        )}
                      </div>
                    );
                  })}
                  <div ref={transcriptEndRef} />
                </div>
              )}
            </div>
          )}

          {/* HISTORY TAB */}
          {rightPanelTab === 'history' && (
            <div className="p-4 space-y-3">
              {inspectedSession ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setInspectedSession(null)}
                      className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      ← Back to History
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResumeTarget(inspectedSession);
                        setMode(inspectedSession.mode);
                        if (inspectedSession.mode === 'practice') {
                          setPracticeTopic(inspectedSession.practiceTopic);
                        }
                        setVoiceName(inspectedSession.voiceName);
                        setRightPanelTab('transcript');
                        setInspectedSession(null);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Resume This Chat</span>
                    </button>
                  </div>

                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {inspectedSession.practiceTopic} · {inspectedSession.voiceName}
                    </span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        aria-pressed={showBengaliTranslation}
                        onClick={() => handleToggleBengaliTranslation(!showBengaliTranslation)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors whitespace-nowrap ${
                          showBengaliTranslation
                            ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'
                            : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Languages className="w-3.5 h-3.5 shrink-0" />
                        <span>বাংলা অর্থ: {showBengaliTranslation ? 'ON' : 'OFF'}</span>
                      </button>
                      <span className="tabular-nums">
                        {formatDuration(inspectedSession.durationSeconds)}
                      </span>
                    </div>
                  </div>

                  <div className="max-h-[340px] overflow-y-auto space-y-2 pr-1">
                    {inspectedSession.turns.length === 0 ? (
                      <p className="text-xs text-slate-500 py-8 text-center">
                        No transcript turns recorded for this call.
                      </p>
                    ) : (
                      inspectedSession.turns.map((turn) => {
                        const trState = translationStates[turn.id];
                        return (
                          <div
                            key={turn.id}
                            className={`flex flex-col ${
                              turn.speaker === 'user' ? 'items-end' : 'items-start'
                            }`}
                          >
                            <div
                              className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                                turn.speaker === 'user'
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              <p>{turn.text}</p>
                              {turn.speaker === 'ai' && showBengaliTranslation && (
                                <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                                  <span className="block text-[10px] font-bold tracking-wide text-indigo-600 dark:text-indigo-400 mb-0.5">
                                    বাংলা অর্থ
                                  </span>
                                  {turn.bengaliTranslation ? (
                                    <p
                                      aria-label="Translation available"
                                      className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed"
                                    >
                                      {turn.bengaliTranslation}
                                    </p>
                                  ) : trState?.status === 'translating' ||
                                    trState?.status === 'queued' ? (
                                    <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">
                                      Translating...
                                    </p>
                                  ) : trState?.status === 'quota_exhausted' ? (
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300">
                                      <span>Translation quota exhausted</span>
                                      <button
                                        type="button"
                                        onClick={() => handleRetryTranslation(turn, 'history')}
                                        className="font-bold underline shrink-0"
                                      >
                                        Retry translation
                                      </button>
                                    </div>
                                  ) : trState?.status === 'delayed' ? (
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                      <span>
                                        Translation temporarily delayed
                                        {trState.retryInSeconds ? ` (${trState.retryInSeconds}s)` : ''}
                                      </span>
                                      {!trState.retryInSeconds && (
                                        <button
                                          type="button"
                                          onClick={() => handleRetryTranslation(turn, 'history')}
                                          className="font-bold text-indigo-600 dark:text-indigo-400 underline shrink-0"
                                        >
                                          Retry translation
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleRetryTranslation(turn, 'history')}
                                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                                    >
                                      Retry translation
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-400 mt-0.5 px-1">
                              {turn.speaker === 'user' ? 'You' : 'Alex'} · {turn.timestamp}
                            </span>
                            {turn.speaker === 'user' &&
                              Array.isArray(turn.corrections) &&
                              turn.corrections.map((correction) => (
                                <EnglishCorrectionCard
                                  key={correction.sentenceId}
                                  correction={correction}
                                />
                              ))}

                            {turn.speaker === 'user' && turn.teacherCorrection && (
                              <TeacherBanglaCorrectionCard correction={turn.teacherCorrection} />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Private to your account · Text transcripts only</span>
                    </div>

                    {sessions.length > 0 && !confirmClearAll && (
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(true)}
                        className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  {confirmClearAll && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-rose-900 dark:text-rose-200">
                        Delete all {sessions.length} saved transcripts?
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleClearAllHistory}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearAll(false)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border border-slate-200 dark:border-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {sessions.length === 0 ? (
                    <div className="py-12 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                      <History className="w-7 h-7 mx-auto text-slate-400" />
                      <p className="font-semibold">No saved conversations yet</p>
                      <p className="max-w-xs mx-auto">
                        Finished conversations with Save Transcript enabled appear here so you can review or resume them anytime.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-[360px] overflow-y-auto space-y-2.5 pr-1">
                      {sessions.map((session) => (
                        <div
                          key={session.id}
                          className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                                {session.practiceTopic} · {session.voiceName}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 tabular-nums">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>{formatDuration(session.durationSeconds)}</span>
                                <span>·</span>
                                <span>{session.turns.length} turns</span>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteSession(session.id)}
                              aria-label={`Delete conversation ${session.practiceTopic}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                            {session.previewText}
                          </p>

                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedSession(session);
                                if (showBengaliTranslationRef.current) {
                                  session.turns.forEach((t) => {
                                    if (t.speaker === 'ai' && !t.bengaliTranslation) {
                                      enqueueTranslationForTurn(t.id, t.text, 'history', false);
                                    }
                                  });
                                }
                              }}
                              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 hover:underline"
                            >
                              <span>View Transcript</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              disabled={isCallActive}
                              onClick={() => {
                                setResumeTarget(session);
                                setMode(session.mode);
                                if (session.mode === 'practice') {
                                  setPracticeTopic(session.practiceTopic);
                                }
                                setVoiceName(session.voiceName);
                                setRightPanelTab('transcript');
                              }}
                              className="text-xs font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 hover:underline disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Resume</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default EnglishLiveFriendView;
