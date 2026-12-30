'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ExternalLink, Loader2, Search, X } from 'lucide-react';
import clsx from 'clsx';
import { formatDistanceToNow } from 'date-fns';
import { apiFetch } from '@/lib/api-client';
import {
  Button,
  CATEGORY_LABEL,
  PLATFORM_LABEL,
  PriorityMark,
  SENTIMENT_LABEL,
  shortAgo,
  type Priority,
} from './ui';

type PlatformFilter = 'ALL' | 'FACEBOOK' | 'INSTAGRAM';
type PostTypeFilter = 'ALL' | 'ORGANIC' | 'PAID';
type QueueFilter = 'NEEDS_ATTENTION' | 'HIGH_INTENT' | 'COMPLAINTS' | 'ANSWERED' | 'SPAM';
type BulkAction = 'mark_answered' | 'mark_ignored' | 'hide';

const PAGE_SIZE = 50;
const POLL_INTERVAL_MS = 30_000;

export function InboxView() {
  const [platform, setPlatform] = useState<PlatformFilter>('ALL');
  const [postType, setPostType] = useState<PostTypeFilter>('ALL');
  const [queue, setQueue] = useState<QueueFilter>('NEEDS_ATTENTION');
  const [search, setSearch] = useState('');
  const [comments, setComments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);

  // Pagination (D-22): cursor for "Load more"; polling is skipped while a load-more is in flight.
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);

  // Bulk selection (D-22): checkbox per card → toolbar.
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  const feedRef = useRef<HTMLDivElement>(null);

  // Inspector State
  const [isPostContextOpen, setIsPostContextOpen] = useState(true);
  const [replyText, setReplyText] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [toneLoading, setToneLoading] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [feedbackKind, setFeedbackKind] = useState<'success' | 'error'>('success');
  const showFeedback = useCallback((text: string, kind: 'success' | 'error' = 'success') => {
    setFeedbackKind(kind);
    setFeedbackMessage(text);
  }, []);
  // Last AI draft copied into the composer, so polling never overwrites what someone is typing.
  const lastSyncedDraftRef = useRef<{ id: string | null; draft: string }>({ id: null, draft: '' });

  const buildParams = useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams({
        platform,
        postType,
        queue,
        limit: String(PAGE_SIZE),
      });
      if (search.trim()) params.append('search', search.trim());
      if (cursor) params.append('cursor', cursor);
      return params;
    },
    [platform, postType, queue, search]
  );

  // Fetch the first page (also used by polling). `silent` keeps the spinner off for background refreshes.
  const fetchComments = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      try {
        if (!opts.silent) setLoading(true);
        const data = await apiFetch(`/api/comments?${buildParams().toString()}`);
        if (data.success) {
          setComments(data.comments);
          setNextCursor(data.nextCursor ?? null);
          setCheckedIds((prev) => {
            if (prev.size === 0) return prev;
            const live = new Set<string>(data.comments.map((c: any) => c.id));
            const next = new Set<string>();
            prev.forEach((id) => live.has(id) && next.add(id));
            return next;
          });
          if (data.comments.length > 0) {
            // If previous selection is not in list or null, select first
            setSelectedCommentId((prev) => {
              if (prev && data.comments.some((c: any) => c.id === prev)) return prev;
              return data.comments[0].id;
            });
          } else {
            setSelectedCommentId(null);
          }
        }
      } catch (err) {
        console.error('Error fetching comments:', err);
      } finally {
        if (!opts.silent) setLoading(false);
      }
    },
    [buildParams]
  );

  useEffect(() => {
    // Fetch-on-change: the loading flag is set as the request starts, which is intended.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchComments();
  }, [fetchComments]);

  // Append the next page (D-22 cursor pagination).
  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const data = await apiFetch(`/api/comments?${buildParams(nextCursor).toString()}`);
      if (data.success) {
        setComments((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...data.comments.filter((c: any) => !seen.has(c.id))];
        });
        setNextCursor(data.nextCursor ?? null);
      }
    } catch (err) {
      console.error('Error loading more comments:', err);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [nextCursor, buildParams]);

  // Live updates: poll the first page every 30s (skipped while a load-more is in flight).
  useEffect(() => {
    const timer = setInterval(() => {
      if (loadingMoreRef.current) return;
      fetchComments({ silent: true });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [fetchComments]);

  // Listen to simulator events
  useEffect(() => {
    const handleRefresh = () => fetchComments();
    window.addEventListener('social_monitor_refresh', handleRefresh);
    return () => window.removeEventListener('social_monitor_refresh', handleRefresh);
  }, [fetchComments]);

  const selectedComment = comments.find((c) => c.id === selectedCommentId) || null;

  // Keyboard navigation: j/k or ArrowDown/ArrowUp move the selection when the feed has focus.
  const moveSelection = useCallback(
    (delta: 1 | -1) => {
      if (comments.length === 0) return;
      const index = comments.findIndex((c) => c.id === selectedCommentId);
      const nextIndex = index === -1 ? 0 : Math.min(comments.length - 1, Math.max(0, index + delta));
      const nextId = comments[nextIndex].id;
      setSelectedCommentId(nextId);
      const el = feedRef.current?.querySelector<HTMLElement>(`[data-comment-id="${nextId}"]`);
      el?.focus();
      el?.scrollIntoView({ block: 'nearest' });
    },
    [comments, selectedCommentId]
  );

  const handleFeedKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;
    if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      moveSelection(1);
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveSelection(-1);
    }
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Bulk actions → POST /api/comments/bulk (max 50 ids per request).
  const handleBulkAction = async (action: BulkAction) => {
    const ids = Array.from(checkedIds).slice(0, 50);
    if (ids.length === 0) return;
    if (action === 'hide' && !confirm(`Hide ${ids.length} comment(s) on Meta?`)) return;
    setBulkLoading(true);
    try {
      const data = await apiFetch(
        '/api/comments/bulk',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, action }),
        },
        { quiet: true }
      );
      if (data.success) {
        const label =
          action === 'mark_answered' ? 'marked answered' : action === 'mark_ignored' ? 'ignored' : 'hidden on Meta';
        showFeedback(
          `${data.affected} comment(s) ${label}${data.failed?.length ? ` (${data.failed.length} failed)` : ''}.`,
          data.failed?.length ? 'error' : 'success'
        );
        setCheckedIds(new Set());
        await fetchComments();
      } else {
        showFeedback(`Bulk action failed: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      console.error('Bulk action failed:', err);
      showFeedback('Bulk action failed. Check your connection and try again.', 'error');
    } finally {
      setBulkLoading(false);
    }
  };

  // Sync composer with the AI draft: on selection change always; on background refresh only
  // if the person has not edited the text (polling used to wipe a reply mid-typing).
  const selectedDraft: string = selectedComment?.triage?.aiDraftReply || '';
  const selectedId: string | null = selectedComment?.id ?? null;
  useEffect(() => {
    if (!selectedId) return;
    const last = lastSyncedDraftRef.current;
    if (last.id !== selectedId) {
      setReplyText(selectedDraft);
      setFeedbackMessage(null);
      lastSyncedDraftRef.current = { id: selectedId, draft: selectedDraft };
      return;
    }
    if (selectedDraft !== last.draft) {
      setReplyText((prev) => (prev === last.draft ? selectedDraft : prev));
      lastSyncedDraftRef.current = { id: selectedId, draft: selectedDraft };
    }
  }, [selectedId, selectedDraft]);

  // Reply submission
  const handleSendReply = async () => {
    if (!selectedComment || !replyText.trim()) return;
    setActionLoading(true);
    try {
      const data = await apiFetch(
        `/api/comments/${selectedComment.id}/reply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: replyText }),
        },
        { quiet: true }
      );
      if (data.success) {
        showFeedback(
          data.duplicate
            ? 'That reply was already posted, so it was not sent again.'
            : 'Reply posted. The thread is marked answered.'
        );
        await fetchComments();
      } else {
        // Keep the typed reply so nothing is lost; explain why it did not go out.
        showFeedback(`Reply not sent: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to post reply:', err);
      showFeedback('Reply not sent. Check your connection and try again; your text is kept.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Mark answered without replying
  const handleMarkAnswered = async () => {
    if (!selectedComment) return;
    setActionLoading(true);
    try {
      const data = await apiFetch(
        `/api/comments/${selectedComment.id}/triage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'ANSWERED' }),
        },
        { quiet: true }
      );
      if (data.success) {
        showFeedback('Marked answered.');
        await fetchComments();
      } else {
        showFeedback(`Could not update status: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to update status:', err);
      showFeedback('Could not update status. Check your connection and try again.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Hide or unhide comment
  const handleToggleHide = async () => {
    if (!selectedComment) return;
    setActionLoading(true);
    try {
      const newHiddenState = !selectedComment.isHidden;
      const data = await apiFetch(
        `/api/comments/${selectedComment.id}/visibility`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isHidden: newHiddenState }),
        },
        { quiet: true }
      );
      if (data.success) {
        showFeedback(newHiddenState ? 'Comment hidden on Meta.' : 'Comment visible on Meta again.');
        await fetchComments();
      } else {
        showFeedback(`Visibility not changed: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to update visibility:', err);
      showFeedback('Visibility not changed. Check your connection and try again.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Delete comment (GDPR)
  const handleDeleteComment = async () => {
    if (!selectedComment) return;
    if (!confirm('Delete this comment from Meta and from Comment Desk? This cannot be undone.')) {
      return;
    }
    setActionLoading(true);
    try {
      const data = await apiFetch(`/api/comments/${selectedComment.id}`, { method: 'DELETE' }, { quiet: true });
      if (data.success) {
        showFeedback('Comment deleted from Meta and Comment Desk.');
        await fetchComments();
      } else {
        showFeedback(`Comment not deleted: ${data.error || 'unknown error'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to delete comment:', err);
      showFeedback('Comment not deleted. Check your connection and try again.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Tone regeneration
  const handleToneRegen = async (tone: 'shorter' | 'empathetic' | 'cta') => {
    if (!selectedComment) return;
    setToneLoading(true);
    try {
      const data = await apiFetch(`/api/comments/${selectedComment.id}/tone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tone }),
      });
      if (data.success && data.aiDraftReply) {
        setReplyText(data.aiDraftReply);
        if (selectedComment) lastSyncedDraftRef.current = { id: selectedComment.id, draft: data.aiDraftReply };
      }
    } catch (err) {
      console.error('Tone regen failed:', err);
    } finally {
      setToneLoading(false);
    }
  };

  // Priority / Category override
  const handleOverrideTriage = async (type: 'priority' | 'category', value: string) => {
    if (!selectedComment) return;
    try {
      const data = await apiFetch(`/api/comments/${selectedComment.id}/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [type]: value }),
      });
      if (data.success) await fetchComments();
    } catch (err) {
      console.error('Override failed:', err);
    }
  };


  const QUEUES: { id: QueueFilter; label: string }[] = [
    { id: 'NEEDS_ATTENTION', label: 'Needs attention' },
    { id: 'HIGH_INTENT', label: 'Sales leads' },
    { id: 'COMPLAINTS', label: 'Complaints' },
    { id: 'ANSWERED', label: 'Answered' },
    { id: 'SPAM', label: 'Hidden & spam' },
  ];
  const queueLabel = QUEUES.find((q) => q.id === queue)?.label ?? 'Comments';

  const sideItem = (active: boolean) =>
    clsx(
      'flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] transition-colors',
      active
        ? 'bg-stone-200/70 font-medium text-stone-900 dark:bg-stone-800 dark:text-stone-50'
        : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-900 dark:hover:text-stone-100'
    );
  const sideHeading = 'mb-1 px-2 text-xs font-medium text-stone-400 dark:text-stone-500';

  return (
    <div className="flex h-[calc(100vh-3rem)] overflow-hidden bg-white dark:bg-stone-950">
      {/* Filters */}
      <aside className="w-52 shrink-0 space-y-6 overflow-y-auto border-r border-stone-200 bg-stone-50 px-3 py-4 dark:border-stone-800 dark:bg-stone-950">
        <nav aria-label="Queues">
          <h3 className={sideHeading}>Queues</h3>
          {QUEUES.map((q) => (
            <button key={q.id} type="button" onClick={() => setQueue(q.id)} className={sideItem(queue === q.id)} aria-current={queue === q.id ? 'true' : undefined}>
              {q.label}
            </button>
          ))}
        </nav>

        <div>
          <h3 className={sideHeading}>Channel</h3>
          {(
            [
              ['ALL', 'All channels'],
              ['FACEBOOK', 'Facebook'],
              ['INSTAGRAM', 'Instagram'],
            ] as [PlatformFilter, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setPlatform(id)} className={sideItem(platform === id)} aria-pressed={platform === id}>
              {label}
            </button>
          ))}
        </div>

        <div>
          <h3 className={sideHeading}>Post type</h3>
          <div className="mx-2 grid grid-cols-3 rounded-md border border-stone-300 text-xs dark:border-stone-700">
            {(['ALL', 'ORGANIC', 'PAID'] as PostTypeFilter[]).map((type, i) => (
              <button
                key={type}
                type="button"
                onClick={() => setPostType(type)}
                aria-pressed={postType === type}
                className={clsx(
                  'py-1 transition-colors',
                  i > 0 && 'border-l border-stone-300 dark:border-stone-700',
                  postType === type
                    ? 'bg-white font-medium text-stone-900 dark:bg-stone-800 dark:text-stone-50'
                    : 'text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
                )}
              >
                {type === 'ALL' ? 'All' : type === 'ORGANIC' ? 'Organic' : 'Paid'}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Comment list */}
      <section className="flex w-[400px] shrink-0 flex-col border-r border-stone-200 dark:border-stone-800">
        <div className="space-y-3 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-stone-400" />
            <input
              type="search"
              placeholder="Search comments, people or captions"
              aria-label="Search comments"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-md border border-stone-300 bg-white py-1.5 pl-8 pr-3 text-sm text-stone-900 placeholder:text-stone-400 focus:border-ink-500 focus:outline-none focus:ring-1 focus:ring-ink-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
            />
          </div>

          {checkedIds.size > 0 ? (
            <div role="toolbar" aria-label="Bulk actions" className="flex items-center justify-between gap-2 text-[13px]">
              <span className="font-medium text-stone-900 dark:text-stone-100">{checkedIds.size} selected</span>
              <div className="flex items-center gap-1">
                <Button variant="ghost" onClick={() => handleBulkAction('mark_answered')} disabled={bulkLoading}>
                  Mark answered
                </Button>
                <Button variant="ghost" onClick={() => handleBulkAction('mark_ignored')} disabled={bulkLoading}>
                  Ignore
                </Button>
                <Button variant="danger" onClick={() => handleBulkAction('hide')} disabled={bulkLoading}>
                  {bulkLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Hide'}
                </Button>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  disabled={bulkLoading}
                  aria-label="Clear selection"
                  className="rounded p-1 text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{queueLabel}</h2>
              <span className="text-xs tabular-nums text-stone-500 dark:text-stone-400">
                {comments.length}
                {nextCursor ? '+' : ''}
              </span>
            </div>
          )}
        </div>

        {/* j/k or ↑/↓ move the selection; Enter/Space selects */}
        <div
          ref={feedRef}
          role="listbox"
          aria-label="Comment feed"
          tabIndex={0}
          onKeyDown={handleFeedKeyDown}
          className="flex-1 divide-y divide-stone-100 overflow-y-auto focus:outline-none dark:divide-stone-800/70"
        >
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 text-sm text-stone-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading
            </div>
          ) : comments.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm font-medium text-stone-700 dark:text-stone-300">Nothing here</p>
              <p className="mt-1 text-[13px] text-stone-500">No comments match these filters.</p>
            </div>
          ) : (
            <>
              {comments.map((comment) => {
                const isSelected = comment.id === selectedCommentId;
                const isChecked = checkedIds.has(comment.id);
                const priority = (comment.triage?.priority || 'P3_STANDARD') as Priority;
                const category = comment.triage?.category || 'GENERAL_CHAT';
                const meta = [
                  CATEGORY_LABEL[category] ?? category,
                  PLATFORM_LABEL[comment.post.account.platform] ?? comment.post.account.platform,
                  comment.post.isPaidAd ? 'Paid ad' : null,
                ].filter(Boolean);
                const status = rowStatus(comment);

                return (
                  <div
                    key={comment.id}
                    data-comment-id={comment.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedCommentId(comment.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedCommentId(comment.id);
                      }
                    }}
                    className={clsx(
                      'relative flex cursor-pointer gap-3 px-4 py-3 transition-colors focus:outline-none focus-visible:bg-stone-100 dark:focus-visible:bg-stone-900',
                      isSelected ? 'bg-ink-50 dark:bg-ink-950/60' : 'hover:bg-stone-50 dark:hover:bg-stone-900/60'
                    )}
                  >
                    {isSelected && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-ink-600 dark:bg-ink-300" />}
                    <input
                      type="checkbox"
                      checked={isChecked}
                      aria-label={`Select comment by ${comment.authorName}`}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={() => toggleChecked(comment.id)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-stone-300 accent-ink-700 dark:border-stone-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{comment.authorName}</span>
                        {comment.authorUsername && (
                          <span className="truncate text-xs text-stone-400 dark:text-stone-500">@{comment.authorUsername}</span>
                        )}
                        <time
                          dateTime={comment.publishedAt}
                          title={new Date(comment.publishedAt).toLocaleString('en-GB')}
                          className="ml-auto shrink-0 text-xs tabular-nums text-stone-400 dark:text-stone-500"
                        >
                          {shortAgo(comment.publishedAt)}
                        </time>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-stone-600 dark:text-stone-300">{comment.body}</p>
                      <div className="mt-1.5 flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                        <PriorityMark priority={priority} short />
                        <span className="truncate">{meta.join(' · ')}</span>
                        {status && <span className={clsx('ml-auto shrink-0', status.className)}>{status.label}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}

              {nextCursor && (
                <div className="flex justify-center p-3">
                  <Button variant="ghost" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {loadingMore ? 'Loading' : 'Load more'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Thread */}
      <main className="flex-1 overflow-y-auto">
        {selectedComment ? (
          <div className="mx-auto max-w-3xl px-8 py-6">
            {feedbackMessage && (
              <div
                role={feedbackKind === 'error' ? 'alert' : 'status'}
                className={clsx(
                  'mb-5 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-[13px]',
                  feedbackKind === 'error'
                    ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
                    : 'border-stone-200 bg-stone-50 text-stone-700 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-300'
                )}
              >
                <span>{feedbackMessage}</span>
                <button type="button" onClick={() => setFeedbackMessage(null)} aria-label="Dismiss message" className="opacity-60 hover:opacity-100">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* The comment */}
            <header>
              <div className="flex items-baseline gap-2">
                <span className="text-base font-semibold text-stone-900 dark:text-stone-50">{selectedComment.authorName}</span>
                {selectedComment.authorUsername && (
                  <span className="text-sm text-stone-500 dark:text-stone-400">@{selectedComment.authorUsername}</span>
                )}
                <time
                  dateTime={selectedComment.publishedAt}
                  className="ml-auto text-xs text-stone-400 dark:text-stone-500"
                  title={new Date(selectedComment.publishedAt).toLocaleString('en-GB')}
                >
                  {formatDistanceToNow(new Date(selectedComment.publishedAt), { addSuffix: true })}
                </time>
              </div>
              <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-stone-800 dark:text-stone-200">{selectedComment.body}</p>
            </header>

            {/* Replies already on the thread */}
            {selectedComment.replies && selectedComment.replies.length > 0 && (
              <ol className="ml-1 mt-4 space-y-3 border-l-2 border-stone-200 pl-4 dark:border-stone-800">
                {selectedComment.replies.map((reply: any) => (
                  <li key={reply.id}>
                    <div className="flex items-baseline gap-2 text-[13px]">
                      <span className="font-medium text-stone-900 dark:text-stone-100">{reply.authorName}</span>
                      {reply.isFromBrand && <span className="text-xs text-ink-600 dark:text-ink-300">Your reply</span>}
                      <span className="ml-auto text-xs text-stone-400">{shortAgo(reply.publishedAt)}</span>
                    </div>
                    <p className="mt-0.5 text-sm leading-relaxed text-stone-700 dark:text-stone-300">{reply.body}</p>
                  </li>
                ))}
              </ol>
            )}

            {/* The post it was left on */}
            <div className="mt-5 text-[13px] text-stone-500 dark:text-stone-400">
              <span>
                On {PLATFORM_LABEL[selectedComment.post.account.platform] ?? selectedComment.post.account.platform}{' '}
                {selectedComment.post.isPaidAd ? 'ad' : 'post'} by {selectedComment.post.account.name}
              </span>
              <button
                type="button"
                onClick={() => setIsPostContextOpen(!isPostContextOpen)}
                aria-expanded={isPostContextOpen}
                className="ml-3 text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline dark:hover:text-stone-100"
              >
                {isPostContextOpen ? 'Hide post' : 'Show post'}
              </button>
              {selectedComment.post.permalink && (
                <a
                  href={selectedComment.post.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-3 inline-flex items-center gap-1 text-ink-600 hover:underline dark:text-ink-300"
                >
                  Open on {PLATFORM_LABEL[selectedComment.post.account.platform] ?? 'Meta'}
                  <ExternalLink aria-hidden className="h-3 w-3" />
                </a>
              )}
              {isPostContextOpen && (
                <div className="mt-2 flex items-start gap-3 rounded-md bg-stone-50 p-3 dark:bg-stone-900">
                  {selectedComment.post.mediaUrl && (
                    // Plain <img> on purpose: the image optimiser is disabled (next.config.mjs) and Meta CDN URLs expire.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={selectedComment.post.mediaUrl} alt="" className="h-14 w-14 shrink-0 rounded object-cover" />
                  )}
                  <div className="min-w-0">
                    <p className="line-clamp-3 text-[13px] leading-relaxed text-stone-700 dark:text-stone-300">
                      {selectedComment.post.caption || 'No caption.'}
                    </p>
                    <p className="mt-1 text-xs text-stone-400">
                      Posted {formatDistanceToNow(new Date(selectedComment.post.publishedAt), { addSuffix: true })}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Classification */}
            <section aria-label="Classification" className="mt-6 border-t border-stone-200 pt-5 dark:border-stone-800">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px]">
                <label className="flex items-center gap-2 text-stone-500 dark:text-stone-400">
                  Priority
                  <select
                    value={selectedComment.triage?.priority || 'P3_STANDARD'}
                    onChange={(e) => handleOverrideTriage('priority', e.target.value)}
                    className="rounded-md border border-stone-300 bg-white py-1 pl-2 pr-7 text-[13px] text-stone-900 focus:border-ink-500 focus:outline-none dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
                  >
                    <option value="P1_CRITICAL">P1 · Urgent</option>
                    <option value="P2_HIGH">P2 · High</option>
                    <option value="P3_STANDARD">P3 · Normal</option>
                    <option value="P4_LOW">P4 · Low</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-stone-500 dark:text-stone-400">
                  Category
                  <select
                    value={selectedComment.triage?.category || 'GENERAL_CHAT'}
                    onChange={(e) => handleOverrideTriage('category', e.target.value)}
                    className="rounded-md border border-stone-300 bg-white py-1 pl-2 pr-7 text-[13px] text-stone-900 focus:border-ink-500 focus:outline-none dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
                  >
                    {Object.entries(CATEGORY_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-stone-500 dark:text-stone-400">
                  Tone{' '}
                  <span className="text-stone-900 dark:text-stone-100">
                    {SENTIMENT_LABEL[selectedComment.triage?.sentiment || 'NEUTRAL'] ?? selectedComment.triage?.sentiment}
                  </span>
                </span>
              </div>
              {selectedComment.triage?.aiReasoning && (
                <p className="mt-3 text-[13px] leading-relaxed text-stone-600 dark:text-stone-400">
                  <span className="text-stone-400 dark:text-stone-500">Why: </span>
                  {selectedComment.triage.aiReasoning}
                </p>
              )}
              {selectedComment.triage?.topicTags?.length > 0 && (
                <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">
                  {selectedComment.triage.topicTags.map((t: string) => `#${t}`).join('  ')}
                </p>
              )}
            </section>

            {/* Reply */}
            <section aria-label="Reply" className="mt-6 border-t border-stone-200 pt-5 dark:border-stone-800">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="reply-text" className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Reply
                </label>
                <div className="flex items-center gap-1 text-xs text-stone-500 dark:text-stone-400">
                  <span className="mr-1">Rewrite:</span>
                  {(
                    [
                      ['shorter', 'Shorter'],
                      ['empathetic', 'Warmer'],
                      ['cta', 'Add call to action'],
                    ] as const
                  ).map(([tone, label]) => (
                    <button
                      key={tone}
                      type="button"
                      onClick={() => handleToneRegen(tone)}
                      disabled={toneLoading}
                      className="rounded px-1.5 py-0.5 text-stone-700 underline-offset-2 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50 dark:text-stone-300 dark:hover:bg-stone-800"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <textarea
                  id="reply-text"
                  rows={5}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a reply"
                  className="w-full resize-y rounded-md border border-stone-300 bg-white p-3 text-sm leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-ink-500 focus:outline-none focus:ring-1 focus:ring-ink-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
                />
                {toneLoading && (
                  <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-md bg-white/80 text-[13px] text-stone-600 dark:bg-stone-900/80 dark:text-stone-300">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Rewriting
                  </div>
                )}
              </div>
              {selectedComment.triage?.status === 'DRAFT_READY' && replyText === selectedDraft && (
                <p className="mt-1 text-xs text-stone-400 dark:text-stone-500">Suggested draft. Check it before sending.</p>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button variant="primary" onClick={handleSendReply} disabled={actionLoading || !replyText.trim()}>
                    {actionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Send reply
                  </Button>
                  <Button onClick={handleMarkAnswered} disabled={actionLoading}>
                    Mark answered
                  </Button>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" onClick={handleToggleHide} disabled={actionLoading}>
                    {selectedComment.isHidden ? 'Unhide on Meta' : 'Hide on Meta'}
                  </Button>
                  <Button variant="danger" onClick={handleDeleteComment} disabled={actionLoading} title="Deletes it on Meta and here (for erasure requests)">
                    Delete
                  </Button>
                </div>
              </div>
            </section>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-stone-500">Select a comment to read the thread.</div>
        )}
      </main>
    </div>
  );
}

function rowStatus(comment: any): { label: string; className: string } | null {
  switch (comment.triage?.status) {
    case 'DRAFT_READY':
      return { label: 'Draft ready', className: 'text-ink-600 dark:text-ink-300' };
    case 'ANSWERED':
      return { label: comment.triage?.respondedBy?.includes('Native') ? 'Answered on Meta' : 'Answered', className: '' };
    case 'ESCALATED':
      return { label: 'Escalated', className: 'text-red-700 dark:text-red-400' };
    case 'IGNORED':
      return { label: 'Ignored', className: '' };
    case 'NEEDS_REPLY':
      return { label: 'Needs reply', className: '' };
    default:
      return null;
  }
}
