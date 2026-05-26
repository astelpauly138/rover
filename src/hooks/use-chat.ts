import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { env } from '../config/env';
import { authHeaders, fetchAuthed } from '../lib/api';
import { useAuth } from '../context/AuthContext';

export type ChatRole = 'user' | 'assistant';
export type ChatType = 'chat' | 'retrofit_chat';

export interface ChatMessage {
  id?: number;
  role: ChatRole;
  content: string;
  created_at?: string;
}

export interface ChatSessionSummary {
  session_id: string;
  title: string | null;
  last_at: string;
}

export type ChatProduct = Record<string, unknown>;

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  context_window: number;
  percent_used: number;
  tokens_remaining: number;
  near_limit: boolean;
  suggest_new_chat: boolean;
}

export interface ChatResponse {
  answer: string;
  products: ChatProduct[];
  session_id: string;
  title: string | null;
  usage: ChatUsage;
}

export interface ChatSendError {
  code: 'auth' | 'network' | 'upstream' | 'validation' | 'unknown';
  message: string;
}

const API_BASE = env.apiUrl;
const CHAT_ENDPOINT = `${API_BASE}/chat`;

// ---------------------------------------------------------------------------
// Query: sessions list (via Rover App backend)
// ---------------------------------------------------------------------------

export function useChatSessions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['chat_sessions', user?.id],
    queryFn: () =>
      fetchAuthed<ChatSessionSummary[]>(`${API_BASE}/api/chat/sessions`),
    enabled: Boolean(user),
    staleTime: 10_000,
  });
}

// ---------------------------------------------------------------------------
// Query: messages for a specific session (via Rover App backend)
// ---------------------------------------------------------------------------

export function useChatMessages(sessionId: string | null, type: ChatType = 'chat') {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['chat_messages', user?.id, sessionId, type],
    queryFn: () =>
      fetchAuthed<ChatMessage[]>(
        `${API_BASE}/api/chat/sessions/${encodeURIComponent(sessionId!)}?type=${type}`,
      ),
    enabled: Boolean(user) && Boolean(sessionId),
    staleTime: 5_000,
  });
}

// ---------------------------------------------------------------------------
// Hook: send a message to the FastAPI chatbot. Backend persists; we refetch.
// ---------------------------------------------------------------------------

interface UseChatSendArgs {
  /** When null, the next send creates a brand-new session on the server. */
  sessionId: string | null;
  /** 'chat' for the main chatbot, 'retrofit_chat' for the retrofit follow-up bubble. */
  type?: ChatType;
}

export interface SendResult {
  session_id: string;
  title: string | null;
  answer: string;
}

interface UseChatSendResult {
  /** Returns the response (with new session_id + title) on success, null on error. */
  send: (text: string) => Promise<SendResult | null>;
  isSending: boolean;
  error: ChatSendError | null;
  lastUsage: ChatUsage | null;
  lastProducts: ChatProduct[];
  /**
   * Locally-tracked messages for this session — appended on send and on response.
   * Survives even if the persisted refetch returns empty.
   * Reset when sessionId changes.
   */
  optimistic: ChatMessage[];
  /** Title returned with the most recent first-message response (null otherwise). */
  liveTitle: string | null;
  resetOptimistic: () => void;
}

export function useChatSend({ sessionId, type = 'chat' }: UseChatSendArgs): UseChatSendResult {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<ChatSendError | null>(null);
  const [lastUsage, setLastUsage] = useState<ChatUsage | null>(null);
  const [lastProducts, setLastProducts] = useState<ChatProduct[]>([]);
  const [optimistic, setOptimistic] = useState<ChatMessage[]>([]);
  const [liveTitle, setLiveTitle] = useState<string | null>(null);

  // Reset local state when the user navigates to a different session.
  // Skip the reset on the first-message promotion (null → assigned UUID)
  // so the just-sent exchange stays on screen while persisted refetches.
  const prevSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    const wasFirstMessagePromotion =
      prevSessionIdRef.current === null && sessionId !== null;
    prevSessionIdRef.current = sessionId;
    if (wasFirstMessagePromotion) return;
    setOptimistic([]);
    setError(null);
    setLiveTitle(null);
  }, [sessionId]);

  const resetOptimistic = useCallback(() => setOptimistic([]), []);

  const send = useCallback(
    async (text: string): Promise<SendResult | null> => {
      const trimmed = text.trim();
      if (!trimmed || isSending) return null;
      if (!user) {
        setError({ code: 'auth', message: 'You need to be signed in to chat.' });
        return null;
      }

      setError(null);
      setIsSending(true);
      setOptimistic((prev) => [
        ...prev,
        { role: 'user', content: trimmed, created_at: new Date().toISOString() },
      ]);

      try {
        // Backend treats an omitted/null session_id as "create new session".
        // user_id is NOT sent — backend derives it from the JWT (defends IDOR).
        const body: Record<string, unknown> = {
          message: trimmed,
          candidate_pool: 20,
          top_k: 5,
          show_reasoning: false,
          type,
        };
        if (sessionId) body.session_id = sessionId;

        const res = await fetch(CHAT_ENDPOINT, {
          method: 'POST',
          headers: {
            ...(await authHeaders()),
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify(body),
        });

        if (!res.ok || !res.body) {
          const errBody = (await res.json().catch(() => ({}))) as {
            detail?: unknown;
            error?: string;
          };
          const message =
            typeof errBody.error === 'string'
              ? errBody.error
              : typeof errBody.detail === 'string'
                ? errBody.detail
                : `Request failed (${res.status})`;
          setError({
            code:
              res.status >= 500
                ? 'upstream'
                : res.status === 422
                  ? 'validation'
                  : 'unknown',
            message,
          });
          return null;
        }

        // ----- Stream consumption (Server-Sent Events) -----
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let assistantContent = '';
        let assistantStarted = false;
        let serverSessionId: string = sessionId ?? '';
        let serverTitle: string | null = null;
        let streamError: string | null = null;

        const appendAssistantToken = (chunk: string) => {
          assistantContent += chunk;
          if (!assistantStarted) {
            assistantStarted = true;
            setOptimistic((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: assistantContent,
                created_at: new Date().toISOString(),
              },
            ]);
          } else {
            setOptimistic((prev) => {
              if (prev.length === 0) return prev;
              const last = prev[prev.length - 1];
              if (last.role !== 'assistant') return prev;
              const next = prev.slice();
              next[next.length - 1] = { ...last, content: assistantContent };
              return next;
            });
          }
        };

        const handleEvent = (raw: string) => {
          // Each SSE record is a block of lines; we only emit one "data:" line per event.
          const dataLine = raw
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!dataLine) return;
          const payload = dataLine.slice(5).trim();
          if (!payload) return;

          let event: Record<string, unknown>;
          try {
            event = JSON.parse(payload) as Record<string, unknown>;
          } catch {
            return;
          }

          switch (event.type) {
            case 'meta': {
              if (typeof event.session_id === 'string') {
                serverSessionId = event.session_id;
              }
              setLastProducts((event.products as ChatProduct[]) ?? []);
              break;
            }
            case 'token': {
              const content = event.content;
              if (typeof content === 'string' && content.length > 0) {
                appendAssistantToken(content);
              }
              break;
            }
            case 'done': {
              const title = event.title;
              if (typeof title === 'string' && title.length > 0) {
                serverTitle = title;
                setLiveTitle(title);
              }
              const usage = event.usage as ChatUsage | undefined;
              if (usage) setLastUsage(usage);
              break;
            }
            case 'error': {
              streamError =
                typeof event.message === 'string'
                  ? event.message
                  : 'Stream error';
              break;
            }
          }
        };

        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { done, value } = await reader.read();
          if (value) {
            sseBuffer += decoder.decode(value, { stream: true });
            let sep: number;
            // SSE events are separated by a blank line (\n\n).
            while ((sep = sseBuffer.indexOf('\n\n')) >= 0) {
              const raw = sseBuffer.slice(0, sep);
              sseBuffer = sseBuffer.slice(sep + 2);
              handleEvent(raw);
            }
          }
          if (done) break;
        }
        // Flush any trailing chunk that didn't end with \n\n.
        if (sseBuffer.trim().length > 0) handleEvent(sseBuffer);

        if (streamError) {
          setError({ code: 'upstream', message: streamError });
          return null;
        }

        // Refresh persisted data so the sidebar reflects new sessions/titles.
        if (serverSessionId) {
          queryClient.invalidateQueries({
            queryKey: ['chat_messages', user.id, serverSessionId, type],
          });
        }
        queryClient.invalidateQueries({ queryKey: ['chat_sessions', user.id] });

        return {
          session_id: serverSessionId,
          title: serverTitle,
          answer: assistantContent,
        };
      } catch (err) {
        setError({
          code: 'network',
          message: err instanceof Error ? err.message : 'Network error',
        });
        return null;
      } finally {
        setIsSending(false);
      }
    },
    [isSending, user, sessionId, type, queryClient],
  );

  return {
    send,
    isSending,
    error,
    lastUsage,
    lastProducts,
    optimistic,
    liveTitle,
    resetOptimistic,
  };
}
