import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Wrench, Plus, AlertCircle, MessageSquare } from 'lucide-react';
import { PartLookup } from './PartLookup';
import { BOMUpload } from './BOMUpload';
import { LogicConverterComingSoon } from './LogicConverterComingSoon';
import { RetrofitChatBubble } from './RetrofitChatBubble';
import { RetrofitAnalysis } from './RetrofitAnalysis';
import { RetrofitProgress } from './RetrofitProgress';
import {
  useRetrofitSend,
  useRetrofitSessions,
  useRetrofitTurns,
  type RetrofitSessionSummary,
} from '../../hooks/use-retrofit';
import { InlineSpinner } from '../ui/QueryStates';

export function RetrofitStudio() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const sessionsQuery = useRetrofitSessions();
  const turnsQuery = useRetrofitTurns(sessionId ?? null);
  const { send, isSending, error, turns, liveTitle, reset } = useRetrofitSend({
    sessionId: sessionId ?? null,
  });

  const sessions = sessionsQuery.data ?? [];
  const persistedTurns = turnsQuery.turns;
  const currentSession = sessions.find((s) => s.session_id === sessionId);
  const headerTitle = currentSession?.title ?? liveTitle ?? null;

  // Dedupe persisted turns whose query AND answer match a live turn — the
  // first /retrofit fetch on a brand-new session captures the just-sent row.
  const visiblePersisted = useMemo(() => {
    if (turns.length === 0) return persistedTurns;
    const liveSet = new Set(turns.map((t) => `${t.query}|${t.answer}`));
    return persistedTurns.filter((p) => !liveSet.has(`${p.query}|${p.answer}`));
  }, [persistedTurns, turns]);

  const hasActiveSession =
    Boolean(sessionId) || turns.length > 0 || visiblePersisted.length > 0;

  const handleSubmit = async (text: string) => {
    const result = await send(text);
    if (result && !sessionId) {
      navigate(`/retrofit/${result.session_id}`, { replace: true });
    }
  };

  const handleNewAnalysis = () => {
    reset();
    navigate('/retrofit');
  };

  return (
    <div className="px-6 py-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-rover-accent/10 flex items-center justify-center shrink-0">
            <Wrench size={17} className="text-rover-accent" />
          </div>
          <div className="min-w-0">
            <h1
              className="text-[18px] font-semibold tracking-tight truncate"
              style={{ color: 'var(--rover-text)' }}
            >
              Retrofit Studio
              {headerTitle && (
                <span style={{ color: 'var(--rover-text-tertiary)' }}> · {headerTitle}</span>
              )}
            </h1>
            <p className="text-[12px]" style={{ color: 'var(--rover-text-tertiary)' }}>
              Pick a part — Rover compares it against the closest replacement and
              flags every spec delta.
            </p>
          </div>
        </div>
        {hasActiveSession && (
          <button
            onClick={handleNewAnalysis}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rover-accent hover:bg-rover-accent-hover text-white text-[12px] font-medium transition-colors shrink-0"
          >
            <Plus size={12} />
            New analysis
          </button>
        )}
      </div>

      {/* Layout: left content + right chat bubble */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          {sessionsQuery.isLoading && (
            <div className="flex items-center gap-2">
              <InlineSpinner size={12} />
              <span className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
                Loading recent sessions…
              </span>
            </div>
          )}
          {!sessionsQuery.isLoading && sessions.length > 0 && (
            <SessionChips
              sessions={sessions}
              activeId={sessionId ?? null}
              onSelect={(id) => navigate(`/retrofit/${id}`)}
            />
          )}

          <PartLookup onSubmit={handleSubmit} isAnalyzing={isSending} />

          <RetrofitProgress active={isSending} />

          {error && (
            <div className="flex items-start gap-2 px-4 py-3 rounded-xl bg-red-400/10 text-red-400 text-[12px]">
              <AlertCircle size={13} className="shrink-0 mt-0.5" />
              <span>{error.message}</span>
            </div>
          )}

          {hasActiveSession ? (
            <div className="space-y-4">
              {turnsQuery.isLoading && (
                <p
                  className="text-[12px] text-center py-4"
                  style={{ color: 'var(--rover-text-tertiary)' }}
                >
                  Loading history…
                </p>
              )}

              {visiblePersisted.map((t) => (
                <RetrofitAnalysis key={t.key} turn={t} />
              ))}
              {turns.map((t) => (
                <RetrofitAnalysis key={t.key} turn={t} />
              ))}

              {!turnsQuery.isLoading &&
                visiblePersisted.length === 0 &&
                turns.length === 0 &&
                !isSending && (
                  <p
                    className="text-[12px] text-center py-8"
                    style={{ color: 'var(--rover-text-tertiary)' }}
                  >
                    Submit a part above to start the analysis.
                  </p>
                )}
            </div>
          ) : (
            <>
              <Divider label="or upload a full BOM" />
              <BOMUpload onUploadComplete={() => {}} uploadedFileName={null} />
              <LogicConverterComingSoon />
            </>
          )}
        </div>

        <div className="lg:sticky lg:top-[80px]" style={{ height: 'calc(100vh - 100px)' }}>
          <RetrofitChatBubble sessionId={sessionId ?? null} />
        </div>
      </div>
    </div>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-px" style={{ background: 'var(--rover-glass-border)' }} />
      <span
        className="text-[10px] font-semibold uppercase tracking-widest"
        style={{ color: 'var(--rover-text-tertiary)' }}
      >
        {label}
      </span>
      <div className="flex-1 h-px" style={{ background: 'var(--rover-glass-border)' }} />
    </div>
  );
}

interface SessionChipsProps {
  sessions: RetrofitSessionSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
}

function SessionChips({ sessions, activeId, onSelect }: SessionChipsProps) {
  const recent = sessions.slice(0, 8);
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span
        className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-widest"
        style={{ color: 'var(--rover-text-tertiary)' }}
      >
        <MessageSquare size={10} />
        Recent
      </span>
      {recent.map((s) => {
        const active = s.session_id === activeId;
        return (
          <button
            key={s.session_id}
            onClick={() => onSelect(s.session_id)}
            className="px-3 py-1.5 rounded-full text-[11px] font-medium transition-colors max-w-[220px] truncate"
            style={{
              background: active ? 'rgba(255, 107, 53, 0.16)' : 'var(--rover-surface)',
              color: active ? 'var(--rover-accent)' : 'var(--rover-text-secondary)',
              border: `1px solid ${active ? 'rgba(255, 107, 53, 0.4)' : 'var(--rover-glass-border)'}`,
            }}
            title={s.title ?? s.session_id}
          >
            {s.title ?? `Session ${s.session_id.slice(0, 6)}`}
          </button>
        );
      })}
    </div>
  );
}
