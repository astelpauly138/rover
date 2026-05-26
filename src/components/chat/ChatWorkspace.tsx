import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bot, MessageSquarePlus, MessageSquare } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  useChatMessages,
  useChatSend,
  useChatSessions,
  type ChatMessage,
} from '../../hooks/use-chat';
import { glassCardStyle } from '../../styles/glass';

/**
 * Embedded chat UI for the Home page.
 *
 * Same hooks and streaming behaviour as the standalone ChatPage, but session
 * selection is held in local state instead of the URL so the home dashboard
 * isn't navigated away from when the user switches threads. The first message
 * of a new session causes the backend-assigned session_id to be promoted into
 * local state so subsequent sends share the same conversation.
 */
export function ChatWorkspace() {
  const [sessionId, setSessionId] = useState<string | null>(null);

  const sessionsQuery = useChatSessions();
  const messagesQuery = useChatMessages(sessionId);
  const { send, isSending, error, optimistic, liveTitle } = useChatSend({
    sessionId,
  });

  const [input, setInput] = useState('');
  const threadRef = useRef<HTMLDivElement>(null);

  const persistedMessages = messagesQuery.data ?? [];
  // Merge persisted DB rows with the local optimistic log. The optimistic
  // log holds in-flight messages (user msg shown on send, assistant tokens
  // updated as they stream). After save, persisted catches up.
  //
  // Dedup by content (NOT by length — the old length-based check hid the
  // 2nd user message between sends): find the largest k such that the
  // last k of persisted line up with the first k of optimistic by role +
  // content. Assistant content uses a loose suffix check because the
  // backend strips a "## Reasoning" preamble before persisting.
  const messages = useMemo<ChatMessage[]>(() => {
    if (optimistic.length === 0) return persistedMessages;
    if (persistedMessages.length === 0) return optimistic;

    const matches = (opt: ChatMessage, per: ChatMessage): boolean => {
      if (opt.role !== per.role) return false;
      const o = opt.content.trim();
      const p = per.content.trim();
      if (opt.role === 'user') return o === p;
      return o === p || o.endsWith(p) || p.endsWith(o);
    };

    const maxK = Math.min(persistedMessages.length, optimistic.length);
    let matchK = 0;
    for (let k = maxK; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        const per = persistedMessages[persistedMessages.length - k + i];
        if (!matches(optimistic[i], per)) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matchK = k;
        break;
      }
    }
    return [...persistedMessages, ...optimistic.slice(matchK)];
  }, [persistedMessages, optimistic]);

  const sessions = sessionsQuery.data ?? [];
  const currentSession = sessions.find((s) => s.session_id === sessionId);
  const headerTitle =
    currentSession?.title ?? liveTitle ?? (sessionId ? null : 'New chat');

  // Auto-scroll to latest message / latest streamed token.
  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages.length, isSending, optimistic]);

  // True while we're waiting for the assistant to start streaming this
  // turn. The tail of the thread is a user message until the first token
  // arrives and an assistant bubble gets appended. (We can't just check
  // "any assistant message exists" — that stays true forever after the
  // first response and would suppress the indicator on later turns.)
  const isWaitingForAssistant = useMemo(() => {
    if (!isSending) return false;
    const last = messages[messages.length - 1];
    return !last || last.role !== 'assistant';
  }, [isSending, messages]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isSending) return;
    const text = input;
    setInput('');
    const result = await send(text);
    // First message of a new session — backend assigned a UUID. Promote it
    // into local state so subsequent sends include it.
    if (result && !sessionId) {
      setSessionId(result.session_id);
    }
  };

  const handleNewChat = () => {
    setSessionId(null);
  };

  return (
    <div className="h-full flex gap-2 overflow-hidden">
      {/* Sessions rail (compact, fixed width for the home layout) */}
      <aside
        className="w-[200px] shrink-0 rounded-2xl flex flex-col overflow-hidden"
        style={glassCardStyle}
      >
        <div
          className="px-3 py-3"
          style={{ borderBottom: '1px solid var(--rover-glass-border)' }}
        >
          <button
            onClick={handleNewChat}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-full bg-rover-accent hover:bg-rover-accent-hover text-white text-[12px] font-medium transition-colors"
          >
            <MessageSquarePlus size={14} />
            New chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {sessionsQuery.isLoading && (
            <p
              className="text-[11px] text-center py-4"
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              Loading…
            </p>
          )}
          {!sessionsQuery.isLoading && sessions.length === 0 && (
            <p
              className="text-[11px] text-center py-4"
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              No chats yet. Start a new one.
            </p>
          )}
          {sessions.map((s) => {
            const active = s.session_id === sessionId;
            return (
              <button
                key={s.session_id}
                onClick={() => setSessionId(s.session_id)}
                className="w-full text-left px-3 py-2 rounded-lg flex items-start gap-2 transition-colors mb-1"
                style={{
                  background: active ? 'var(--rover-surface)' : 'transparent',
                  color: 'var(--rover-text)',
                }}
              >
                <MessageSquare
                  size={12}
                  className="mt-0.5 shrink-0"
                  style={{ color: 'var(--rover-text-tertiary)' }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] truncate">{s.title}</p>
                  <p
                    className="text-[10px] mt-0.5"
                    style={{ color: 'var(--rover-text-tertiary)' }}
                  >
                    {formatRelativeDate(s.last_at)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Thread */}
      <section
        className="flex-1 rounded-2xl flex flex-col overflow-hidden min-w-0"
        style={glassCardStyle}
      >
        <header
          className="px-4 py-3 flex items-center gap-2"
          style={{ borderBottom: '1px solid var(--rover-glass-border)' }}
        >
          <div className="w-6 h-6 rounded-full bg-[rgba(255,107,53,0.12)] flex items-center justify-center">
            <Bot size={12} className="text-rover-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <h1
              className="text-[13px] font-semibold truncate"
              style={{ color: 'var(--rover-text)' }}
            >
              {headerTitle ?? 'Ask Rover'}
            </h1>
            {headerTitle && headerTitle !== 'Ask Rover' && (
              <p
                className="text-[10px]"
                style={{ color: 'var(--rover-text-tertiary)' }}
              >
                Ask Rover
              </p>
            )}
          </div>
          {sessionId && (
            <span
              className="text-[10px] font-mono shrink-0"
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              {sessionId.slice(0, 8)}
            </span>
          )}
        </header>

        <div ref={threadRef} className="flex-1 overflow-y-auto px-6 py-6">
          {!sessionId && messages.length === 0 && !isSending && <NewChatHero />}
          {sessionId &&
            messages.length === 0 &&
            !messagesQuery.isLoading &&
            !isSending && (
              <p
                className="text-[12px] text-center py-12"
                style={{ color: 'var(--rover-text-tertiary)' }}
              >
                Send a message to start the conversation.
              </p>
            )}
          {messagesQuery.isLoading && (
            <p
              className="text-[12px] text-center py-12"
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              Loading messages…
            </p>
          )}
          <div className="space-y-4 max-w-3xl mx-auto">
            {messages.map((m, i) => (
              <MessageBubble key={m.id ?? `pending-${i}`} message={m} />
            ))}
            {/* Typing dots while waiting for the FIRST assistant token of
                THIS turn. They hide as soon as a streamed assistant bubble
                gets appended. */}
            {isWaitingForAssistant && <TypingIndicator />}
          </div>
        </div>

        <footer
          className="px-4 py-3"
          style={{ borderTop: '1px solid var(--rover-glass-border)' }}
        >
          {error && (
            <p
              className="text-[11px] mb-2 text-center"
              style={{ color: '#ff453a' }}
            >
              {error.message}
            </p>
          )}
          <form
            onSubmit={handleSubmit}
            className="flex gap-2 max-w-3xl mx-auto"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isSending}
              placeholder={
                isSending
                  ? 'Rover is thinking…'
                  : sessionId
                    ? 'Ask anything about parts, vendors, retrofits…'
                    : 'Type your first message — Rover will name this chat'
              }
              className="flex-1 px-4 py-2.5 rounded-full text-[13px] focus:outline-none disabled:opacity-60"
              style={{
                background: 'var(--rover-surface)',
                color: 'var(--rover-text)',
              }}
            />
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              className="w-9 h-9 bg-rover-accent hover:bg-rover-accent-hover rounded-full flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ArrowRight size={14} className="text-white" />
            </button>
          </form>
        </footer>
      </section>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user';
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[80%] px-4 py-2.5 rounded-2xl text-[13px] leading-relaxed ${
          isUser ? 'whitespace-pre-wrap' : 'chat-md'
        }`}
        style={
          isUser
            ? { background: 'var(--rover-accent)', color: 'white' }
            : { background: 'var(--rover-surface)', color: 'var(--rover-text)' }
        }
      >
        {isUser ? (
          message.content
        ) : (
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              p: ({ children }) => (
                <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>
              ),
              ul: ({ children }) => (
                <ul className="list-disc pl-5 my-1.5 space-y-0.5">{children}</ul>
              ),
              ol: ({ children }) => (
                <ol className="list-decimal pl-5 my-1.5 space-y-0.5">{children}</ol>
              ),
              li: ({ children }) => <li className="leading-snug">{children}</li>,
              strong: ({ children }) => (
                <strong
                  className="font-semibold"
                  style={{ color: 'var(--rover-text)' }}
                >
                  {children}
                </strong>
              ),
              em: ({ children }) => <em className="italic">{children}</em>,
              code: ({ children }) => (
                <code
                  className="px-1 py-0.5 rounded text-[12px] font-mono"
                  style={{ background: 'var(--rover-glass)' }}
                >
                  {children}
                </code>
              ),
              pre: ({ children }) => (
                <pre
                  className="my-2 p-2 rounded-md overflow-x-auto text-[12px] font-mono"
                  style={{ background: 'var(--rover-glass)' }}
                >
                  {children}
                </pre>
              ),
              a: ({ children, href }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-rover-accent"
                >
                  {children}
                </a>
              ),
              h1: ({ children }) => (
                <h3 className="text-[14px] font-semibold mt-2 mb-1">{children}</h3>
              ),
              h2: ({ children }) => (
                <h3 className="text-[14px] font-semibold mt-2 mb-1">{children}</h3>
              ),
              h3: ({ children }) => (
                <h3 className="text-[13px] font-semibold mt-2 mb-1">{children}</h3>
              ),
              hr: () => (
                <hr
                  className="my-2"
                  style={{ borderColor: 'var(--rover-glass-border)' }}
                />
              ),
              table: ({ children }) => (
                <div className="overflow-x-auto my-2">
                  <table className="text-[12px] border-collapse">{children}</table>
                </div>
              ),
              th: ({ children }) => (
                <th
                  className="text-left px-2 py-1 font-semibold"
                  style={{ borderBottom: '1px solid var(--rover-glass-border)' }}
                >
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td
                  className="px-2 py-1"
                  style={{ borderBottom: '1px solid var(--rover-glass-border)' }}
                >
                  {children}
                </td>
              ),
            }}
          >
            {message.content}
          </ReactMarkdown>
        )}
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex justify-start">
      <div
        className="px-4 py-2.5 rounded-2xl flex items-center gap-1"
        style={{ background: 'var(--rover-surface)' }}
      >
        <Dot delay={0} />
        <Dot delay={150} />
        <Dot delay={300} />
      </div>
    </div>
  );
}

function Dot({ delay }: { delay: number }) {
  return (
    <span
      className="w-1.5 h-1.5 rounded-full animate-pulse"
      style={{
        background: 'var(--rover-text-tertiary)',
        animationDelay: `${delay}ms`,
      }}
    />
  );
}

function NewChatHero() {
  return (
    <div className="h-full flex items-center justify-center">
      <div className="text-center max-w-md">
        <div className="w-12 h-12 mx-auto rounded-full bg-[rgba(255,107,53,0.12)] flex items-center justify-center mb-3">
          <Bot size={20} className="text-rover-accent" />
        </div>
        <h2
          className="text-[16px] font-semibold mb-1"
          style={{ color: 'var(--rover-text)' }}
        >
          Start a new chat
        </h2>
        <p
          className="text-[12px]"
          style={{ color: 'var(--rover-text-tertiary)' }}
        >
          Ask anything about parts, vendors, or retrofits. Rover will name the
          conversation for you and remember it in your history.
        </p>
      </div>
    </div>
  );
}

function formatRelativeDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}
