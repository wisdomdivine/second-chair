import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AnswerCard,
  Commitment,
  FinalizeResult,
  GlassesScreen,
  IntegrationStatus,
  MeetingSession,
  PairStartResponse,
  TranscriptChunk,
} from '@second-chair/contracts';
import { startBrowserMic, type BrowserMicHandle } from '../glasses/browserMic';
import {
  connectEvenGlasses,
  type EvenGlassesConnection,
  type GlassesInputAction,
} from '../glasses/evenBridge';
import {
  formatElapsedClock,
  formatScreenForG2,
  type FormattedLensScreen,
} from '../glasses/formatter';
import {
  askNotes,
  createSession,
  decideCommitment,
  endSession,
  fetchIntegrationStatus,
  fetchPairingStatus,
  fetchRecentSessions,
  fetchSession,
  finalizeMeeting,
  refreshNotes,
  sendTranscriptText,
  startPairing,
  startSession,
  subscribeSessionEvents,
  uploadAudioChunk,
} from '../lib/api';

export interface MeetingNotice {
  text: string;
  tone: 'neutral' | 'error';
}

export interface MeetingContextValue {
  status: IntegrationStatus | null;
  session: MeetingSession | null;
  recentSessions: MeetingSession[];
  screen: GlassesScreen;
  glassesConnected: boolean;
  viewMode: '3d' | 'lens';
  setViewMode: (mode: '3d' | 'lens') => void;
  elapsedSec: number;
  elapsedLabel: string;
  transcript: TranscriptChunk[];
  commitments: Commitment[];
  reviewIndex: number;
  answer: AnswerCard | null;
  asking: boolean;
  finalizing: boolean;
  finalizeResult: FinalizeResult | null;
  micActive: boolean;
  audioLevel: number;
  reloadingNotes: boolean;
  notice: MeetingNotice | null;
  clearNotice: () => void;
  pairingOpen: boolean;
  setPairingOpen: (open: boolean) => void;
  pairingData: PairStartResponse | null;
  formattedLens: FormattedLensScreen;
  initFreshSession: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  handleStartMeeting: () => Promise<void>;
  handleEndMeeting: () => Promise<void>;
  handleAskNotes: (explicitQuery?: string) => Promise<void>;
  handleClearAnswer: () => void;
  handleDecide: (commitmentId: string, decision: 'approve' | 'skip') => Promise<void>;
  handleFinalize: () => Promise<void>;
  handleToggleBrowserMic: () => Promise<void>;
  handleReloadNotes: () => Promise<void>;
  handleStartPairing: () => Promise<void>;
  handleSubmitSpokenText: (text: string) => Promise<void>;
  handleGlassesAction: (action: GlassesInputAction) => void;
}

const MeetingContext = createContext<MeetingContextValue | null>(null);

export function MeetingProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [session, setSession] = useState<MeetingSession | null>(null);
  const [recentSessions, setRecentSessions] = useState<MeetingSession[]>([]);
  const [screen, setScreen] = useState<GlassesScreen>('IDLE');
  const [glassesConnected, setGlassesConnected] = useState(false);
  const [viewMode, setViewMode] = useState<'3d' | 'lens'>('3d');

  const [elapsedSec, setElapsedSec] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptChunk[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [answer, setAnswer] = useState<AnswerCard | null>(null);
  const [asking, setAsking] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeResult, setFinalizeResult] = useState<FinalizeResult | null>(null);

  const [micActive, setMicActive] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [reloadingNotes, setReloadingNotes] = useState(false);
  const [notice, setNotice] = useState<MeetingNotice | null>(null);

  const [pairingOpen, setPairingOpen] = useState(false);
  const [pairingData, setPairingData] = useState<PairStartResponse | null>(null);

  const bridgeRef = useRef<EvenGlassesConnection | null>(null);
  const browserMicRef = useRef<BrowserMicHandle | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const screenRef = useRef<GlassesScreen>('IDLE');
  const commitmentsRef = useRef<Commitment[]>([]);
  const audioSeqRef = useRef(0);
  const actionHandlerRef = useRef<(action: GlassesInputAction) => void>(() => undefined);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    commitmentsRef.current = commitments;
  }, [commitments]);

  const clearNotice = useCallback(() => setNotice(null), []);

  const stopAllMicCapture = useCallback(() => {
    if (browserMicRef.current) {
      browserMicRef.current.stop();
      browserMicRef.current = null;
    }
    setMicActive(false);
    setAudioLevel(0);
    if (bridgeRef.current?.connected) {
      void bridgeRef.current.setMicrophone(false);
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const list = await fetchRecentSessions();
      setRecentSessions(list);
    } catch {
      // Non fatal when server is restarting
    }
  }, []);

  const SESSION_STORAGE_KEY = 'second_chair_session_id';

  const initFreshSession = useCallback(async () => {
    try {
      const [integrationState, created, history] = await Promise.all([
        fetchIntegrationStatus(),
        createSession(),
        fetchRecentSessions().catch(() => [] as MeetingSession[]),
      ]);
      try {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, created.sessionId);
      } catch {
        // Ignore storage restrictions
      }
      setStatus(integrationState);
      setSession(created.session);
      setRecentSessions(history);
      sessionIdRef.current = created.sessionId;
      setScreen('IDLE');
      setElapsedSec(0);
      setTranscript([]);
      setCommitments([]);
      setAnswer(null);
      setFinalizeResult(null);
      setNotice(null);
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to reach the Second Chair server.',
        tone: 'error',
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let savedId: string | null = null;
      try {
        savedId = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      } catch {
        savedId = null;
      }

      if (savedId) {
        try {
          const [integrationState, resumed, history] = await Promise.all([
            fetchIntegrationStatus(),
            fetchSession(savedId),
            fetchRecentSessions().catch(() => [] as MeetingSession[]),
          ]);
          if (cancelled) return;
          if (resumed.session.status !== 'finalized') {
            setStatus(integrationState);
            setSession(resumed.session);
            setRecentSessions(history);
            sessionIdRef.current = resumed.session.id;
            setCommitments(resumed.commitments);
            setScreen(
              resumed.session.status === 'listening'
                ? 'LISTENING'
                : resumed.session.status === 'reviewing'
                  ? 'REVIEW'
                  : 'IDLE',
            );
            if (resumed.session.notesIndexedCount === 0 && integrationState.notion) {
              void refreshNotes(resumed.session.id)
                .then((notes) => {
                  if (!cancelled) {
                    setSession((prev) =>
                      prev ? { ...prev, notesIndexedCount: notes.pageCount } : prev,
                    );
                  }
                })
                .catch(() => undefined);
            }
            return;
          }
        } catch {
          // Saved session unavailable; create a fresh one below
        }
      }

      if (!cancelled) {
        await initFreshSession();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initFreshSession]);

  useEffect(() => {
    const id = session?.id;
    if (!id) return;

    return subscribeSessionEvents(id, (event) => {
      if (event.type === 'transcript') {
        setTranscript((prev) => {
          if (prev.some((item) => item.id === event.chunk.id)) return prev;
          return [...prev, event.chunk];
        });
      } else if (event.type === 'commitment') {
        setCommitments((prev) => {
          if (prev.some((item) => item.id === event.commitment.id)) return prev;
          return [...prev, event.commitment];
        });
      } else if (event.type === 'answer') {
        setAnswer(event.answer);
        setAsking(false);
        setScreen('ANSWER');
      } else if (event.type === 'status') {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                status: event.status,
                capturedCount: event.captured,
                notesIndexedCount: event.notesCount,
              }
            : prev,
        );
      } else if (event.type === 'paired') {
        setSession((prev) =>
          prev ? { ...prev, gmailConnected: true, gmailEmail: event.email } : prev,
        );
        if (screenRef.current === 'PAIR') {
          setScreen('IDLE');
        }
        setNotice({
          text: event.email
            ? `Gmail connected to ${event.email}.`
            : 'Gmail connected for draft creation.',
          tone: 'neutral',
        });
      } else if (event.type === 'error') {
        setNotice({ text: event.message, tone: 'error' });
      }
    });
  }, [session?.id]);

  useEffect(() => {
    if (screen !== 'LISTENING' && screen !== 'ANSWER') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  useEffect(() => {
    if (!pairingData?.code || session?.gmailConnected) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetchPairingStatus(pairingData.code);
        if (res.linked) {
          setSession((prev) =>
            prev ? { ...prev, gmailConnected: true, gmailEmail: res.email } : prev,
          );
          if (screenRef.current === 'PAIR') {
            setScreen('IDLE');
          }
          window.clearInterval(timer);
        }
      } catch {
        // Retry on next interval
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pairingData?.code, session?.gmailConnected]);

  const handlePcmChunk = useCallback((pcm: Uint8Array) => {
    const id = sessionIdRef.current;
    if (!id) return;
    audioSeqRef.current += 1;
    void uploadAudioChunk(id, pcm, audioSeqRef.current).catch(() => undefined);
  }, []);

  const handleStartMeeting = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    setNotice(null);
    try {
      const updated = await startSession(id);
      setSession(updated);
      setElapsedSec(0);
      setAnswer(null);
      setScreen('LISTENING');

      if (bridgeRef.current?.connected) {
        const ok = await bridgeRef.current.setMicrophone(true);
        if (ok) setMicActive(true);
      }
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to start meeting.',
        tone: 'error',
      });
    }
  }, []);

  const handleAskNotes = useCallback(async (explicitQuery?: string) => {
    const id = sessionIdRef.current;
    if (!id) return;
    setAsking(true);
    setNotice(null);
    try {
      const card = await askNotes(id, explicitQuery);
      setAnswer(card);
      setScreen('ANSWER');
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to search notes.',
        tone: 'error',
      });
    } finally {
      setAsking(false);
    }
  }, []);

  const handleClearAnswer = useCallback(() => {
    setAnswer(null);
    if (screenRef.current === 'ANSWER') {
      setScreen('LISTENING');
    }
  }, []);

  const handleEndMeeting = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    stopAllMicCapture();
    try {
      const res = await endSession(id);
      setSession(res.session);
      setCommitments(res.commitments);
      setScreen('REVIEW');
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to end meeting.',
        tone: 'error',
      });
    }
  }, [stopAllMicCapture]);

  const handleFinalize = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id || finalizing) return;
    setFinalizing(true);
    setNotice(null);
    try {
      const res = await finalizeMeeting(id);
      setFinalizeResult(res);
      setTranscript([]);
      setScreen('DONE');
      void refreshHistory();
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to finish meeting.',
        tone: 'error',
      });
    } finally {
      setFinalizing(false);
    }
  }, [finalizing, refreshHistory]);

  const handleDecide = useCallback(
    async (commitmentId: string, decision: 'approve' | 'skip') => {
      const id = sessionIdRef.current;
      if (!id) return;
      try {
        const updated = await decideCommitment(id, commitmentId, decision);
        const nextList = commitmentsRef.current.map((item) =>
          item.id === commitmentId ? updated : item,
        );
        setCommitments(nextList);

        const remainingPending = nextList.filter((item) => item.status === 'pending');
        if (screenRef.current === 'REVIEW' && remainingPending.length === 0) {
          await handleFinalize();
        }
      } catch (err) {
        setNotice({
          text: err instanceof Error ? err.message : 'Unable to save decision.',
          tone: 'error',
        });
      }
    },
    [handleFinalize],
  );

  const handleToggleBrowserMic = useCallback(async () => {
    if (browserMicRef.current) {
      browserMicRef.current.stop();
      browserMicRef.current = null;
      setMicActive(false);
      return;
    }

    try {
      const handle = await startBrowserMic({
        onPcmChunk: handlePcmChunk,
        onAudioLevel: setAudioLevel,
      });
      browserMicRef.current = handle;
      setMicActive(true);
      setNotice(null);
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Could not open your microphone.',
        tone: 'error',
      });
    }
  }, [handlePcmChunk]);

  const handleReloadNotes = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    setReloadingNotes(true);
    setNotice(null);
    try {
      const res = await refreshNotes(id);
      setSession((prev) => (prev ? { ...prev, notesIndexedCount: res.pageCount } : prev));
      setNotice({
        text: `Loaded ${res.pageCount} Notion pages for live note search.`,
        tone: 'neutral',
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to load Notion notes.',
        tone: 'error',
      });
    } finally {
      setReloadingNotes(false);
    }
  }, []);

  const handleStartPairing = useCallback(async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    setPairingOpen(true);
    try {
      const res = await startPairing(id);
      setPairingData(res);
      if (screenRef.current === 'IDLE') {
        setScreen('PAIR');
      }
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to create pairing code.',
        tone: 'error',
      });
    }
  }, []);

  const handleSubmitSpokenText = useCallback(async (text: string) => {
    const id = sessionIdRef.current;
    if (!id) return;
    try {
      const chunk = await sendTranscriptText(id, text);
      setTranscript((prev) => {
        if (prev.some((item) => item.id === chunk.id)) return prev;
        return [...prev, chunk];
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Unable to add conversation text.',
        tone: 'error',
      });
    }
  }, []);

  const handleGlassesAction = useCallback(
    (action: GlassesInputAction) => {
      if (action === 'double_tap' || action === 'exit') {
        stopAllMicCapture();
        void bridgeRef.current?.shutdown();
        return;
      }

      const currentScreen = screenRef.current;

      if (currentScreen === 'IDLE') {
        if (action === 'tap') void handleStartMeeting();
        return;
      }

      if (currentScreen === 'PAIR') {
        if (action === 'tap') setScreen('IDLE');
        return;
      }

      if (currentScreen === 'LISTENING') {
        if (action === 'tap') {
          void handleAskNotes();
        } else if (action === 'swipe_down' || action === 'swipe_up') {
          void handleEndMeeting();
        }
        return;
      }

      if (currentScreen === 'ANSWER') {
        if (action === 'tap' || action === 'swipe_up' || action === 'swipe_down') {
          setScreen('LISTENING');
        }
        return;
      }

      if (currentScreen === 'REVIEW') {
        const pending = commitmentsRef.current.filter((item) => item.status === 'pending');
        const activeItem = pending[0];
        if (!activeItem) {
          if (action === 'tap') void handleFinalize();
          return;
        }
        if (action === 'tap') {
          void handleDecide(activeItem.id, 'approve');
        } else if (action === 'swipe_up' || action === 'swipe_down') {
          void handleDecide(activeItem.id, 'skip');
        }
        return;
      }

      if (currentScreen === 'DONE') {
        if (action === 'tap') void initFreshSession();
      }
    },
    [
      stopAllMicCapture,
      handleStartMeeting,
      handleAskNotes,
      handleEndMeeting,
      handleFinalize,
      handleDecide,
      initFreshSession,
    ],
  );

  useEffect(() => {
    actionHandlerRef.current = handleGlassesAction;
  }, [handleGlassesAction]);

  useEffect(() => {
    let active = true;

    connectEvenGlasses({
      onAction: (action) => actionHandlerRef.current(action),
      onAudioPcm: (pcm) => handlePcmChunk(pcm),
    })
      .then((conn) => {
        if (!active) {
          conn.dispose();
          return;
        }
        bridgeRef.current = conn;
        setGlassesConnected(conn.connected);
      })
      .catch(() => undefined);

    return () => {
      active = false;
      bridgeRef.current?.dispose();
      bridgeRef.current = null;
      stopAllMicCapture();
    };
  }, [handlePcmChunk, stopAllMicCapture]);

  const pendingCommitments = useMemo(
    () => commitments.filter((item) => item.status === 'pending'),
    [commitments],
  );

  const reviewIndex = Math.max(0, commitments.length - pendingCommitments.length);
  const elapsedLabel = formatElapsedClock(elapsedSec);

  const formattedLens = useMemo(
    () =>
      formatScreenForG2({
        screen,
        elapsedSec,
        capturedCount: commitments.length,
        answer,
        asking,
        pairingCode: pairingData?.code ?? null,
        reviewCommitment: pendingCommitments[0] ?? null,
        reviewIndex,
        reviewTotal: commitments.length,
        finalizeResult,
      }),
    [
      screen,
      elapsedSec,
      commitments.length,
      answer,
      asking,
      pairingData?.code,
      pendingCommitments,
      reviewIndex,
      finalizeResult,
    ],
  );

  useEffect(() => {
    if (bridgeRef.current?.connected) {
      void bridgeRef.current.renderText(formattedLens.rawText);
    }
  }, [formattedLens.rawText]);

  const value = useMemo<MeetingContextValue>(
    () => ({
      status,
      session,
      recentSessions,
      screen,
      glassesConnected,
      viewMode,
      setViewMode,
      elapsedSec,
      elapsedLabel,
      transcript,
      commitments,
      reviewIndex,
      answer,
      asking,
      finalizing,
      finalizeResult,
      micActive,
      audioLevel,
      reloadingNotes,
      notice,
      clearNotice,
      pairingOpen,
      setPairingOpen,
      pairingData,
      formattedLens,
      initFreshSession,
      refreshHistory,
      handleStartMeeting,
      handleEndMeeting,
      handleAskNotes,
      handleClearAnswer,
      handleDecide,
      handleFinalize,
      handleToggleBrowserMic,
      handleReloadNotes,
      handleStartPairing,
      handleSubmitSpokenText,
      handleGlassesAction,
    }),
    [
      status,
      session,
      recentSessions,
      screen,
      glassesConnected,
      viewMode,
      elapsedSec,
      elapsedLabel,
      transcript,
      commitments,
      reviewIndex,
      answer,
      asking,
      finalizing,
      finalizeResult,
      micActive,
      audioLevel,
      reloadingNotes,
      notice,
      clearNotice,
      pairingOpen,
      pairingData,
      formattedLens,
      initFreshSession,
      refreshHistory,
      handleStartMeeting,
      handleEndMeeting,
      handleAskNotes,
      handleClearAnswer,
      handleDecide,
      handleFinalize,
      handleToggleBrowserMic,
      handleReloadNotes,
      handleStartPairing,
      handleSubmitSpokenText,
      handleGlassesAction,
    ],
  );

  return <MeetingContext.Provider value={value}>{children}</MeetingContext.Provider>;
}

export function useMeeting(): MeetingContextValue {
  const ctx = useContext(MeetingContext);
  if (!ctx) {
    throw new Error('useMeeting must be used inside MeetingProvider');
  }
  return ctx;
}
