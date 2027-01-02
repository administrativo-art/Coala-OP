"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { resolveSafeReturnPath } from "@/lib/safe-return-path";
import { useAuth } from "@/hooks/use-auth";
import { listUserNotifications, markUserNotificationsRead, type UserNotification } from "@/features/notifications/client";

export interface LegacyTask {
  hasMore?: boolean;
  id: string;
  type: string;
  title: string;
  description: string;
  link: string;
  icon: React.FC<{ className?: string }>;
}

type TabKey = "all" | "task" | "absence";

export function safeAbsenceNotificationPath(path: string): string | null {
  if (path === '/dashboard/collaborator/requests' || path === '/dashboard/dp/requests') {
    return resolveSafeReturnPath(path, '/dashboard/collaborator/requests');
  }
  return null;
}

interface NotificationCenterProps {
  tasks: LegacyTask[];
  /** `dark`: botão para o cabeçalho escuro flutuante. */
  tone?: "light" | "dark";
}

export function NotificationCenter({
  tasks,
  tone = "light",
}: NotificationCenterProps) {
  const { firebaseUser } = useAuth();
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("all");
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [notices, setNotices] = useState<UserNotification[]>([]);
  const [hasOlderNotices, setHasOlderNotices] = useState(false);
  const [nextNoticeCursor, setNextNoticeCursor] = useState<string | null>(null);
  const [loadingNotices, setLoadingNotices] = useState(false);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const requestSequence = useRef(0);
  const identity = firebaseUser?.uid ?? '';
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const panelRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const unreadTasks = tasks.filter((t) => !readIds.has(t.id));
  const unreadNotices = notices.filter((item) => !item.readAt);
  const totalUnread = unreadTasks.length + unreadNotices.length;

  useEffect(() => {
    requestSequence.current++;
    setNotices([]);
    setHasOlderNotices(false);
    setNextNoticeCursor(null);
    setReadIds(new Set());
    setNoticeError(null);
    setLoadingNotices(false);
    setMarking(false);
    setOpen(false);
  }, [identity]);

  async function loadNotices(cursor?: string) {
    if (!firebaseUser) return;
    const request = ++requestSequence.current;
    const uid = firebaseUser.uid;
    setLoadingNotices(true);
    setNoticeError(null);
    try {
      const response = await listUserNotifications(firebaseUser, cursor);
      if (request === requestSequence.current && uid === identityRef.current) { setNotices(response.notifications); setHasOlderNotices(Boolean(response.nextCursor)); setNextNoticeCursor(response.nextCursor); }
    } catch (cause) {
      if (request === requestSequence.current && uid === identityRef.current) setNoticeError(cause instanceof Error ? cause.message : 'Não foi possível carregar os avisos.');
    } finally {
      if (request === requestSequence.current && uid === identityRef.current) setLoadingNotices(false);
    }
  }

  useEffect(() => {
    if (open) void loadNotices();
    return () => { requestSequence.current++; };
    // Carregar apenas ao abrir ou trocar de conta; sem polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, identity]);

  function markRead(id: string) {
    setReadIds((prev) => new Set([...prev, id]));
  }

  async function markNoticeIds(ids: string[]) {
    if (!firebaseUser || !ids.length) return;
    const uid = firebaseUser.uid;
    await markUserNotificationsRead(firebaseUser, ids);
    if (uid === identityRef.current) setNotices((current) => current.map((item) => ids.includes(item.id) ? { ...item, readAt: new Date().toISOString() } : item));
  }

  async function markAllRead() {
    const uid = identity;
    const request = requestSequence.current;
    const visibleNotices = activeTab === 'task' ? [] : unreadNotices;
    const visibleTasks = activeTab === 'absence' ? [] : tasks;
    setReadIds((current) => new Set([...current, ...visibleTasks.map((item) => item.id)]));
    if (!visibleNotices.length || marking) return;
    setMarking(true);
    setNoticeError(null);
    try { await markNoticeIds(visibleNotices.map((item) => item.id)); }
    catch (cause) { if (uid === identityRef.current && request === requestSequence.current) setNoticeError(cause instanceof Error ? cause.message : 'Não foi possível marcar os avisos como lidos.'); }
    finally { if (uid === identityRef.current && request === requestSequence.current) setMarking(false); }
  }

  async function markNotice(item: UserNotification) {
    if (item.readAt) return;
    const uid = identity;
    const request = requestSequence.current;
    setNoticeError(null);
    try { await markNoticeIds([item.id]); }
    catch (cause) { if (uid === identityRef.current && request === requestSequence.current) setNoticeError(cause instanceof Error ? cause.message : 'Não foi possível marcar o aviso como lido.'); }
  }

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        btnRef.current &&
        !btnRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setOpen(false);
      btnRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const tabs: { key: TabKey; label: string; count: number }[] = [
    { key: "all", label: "Todos", count: totalUnread },
    { key: "task", label: "Tarefas", count: unreadTasks.length },
    { key: "absence", label: "Ausências", count: unreadNotices.length },
  ];

  const visibleLegacyTasks = activeTab === "all" || activeTab === "task" ? tasks : [];
  const visibleNotices = activeTab === 'all' || activeTab === 'absence' ? notices : [];

  return (
    <div className="relative">
      {/* Bell button */}
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`relative flex h-[34px] w-[34px] items-center justify-center rounded-[9px] border transition-colors ${
          tone === "dark"
            ? open
              ? "border-white/20 bg-white/15 text-white"
              : "border-white/10 bg-white/[0.07] text-ds-on-dark-2 hover:bg-white/10 hover:text-white"
            : open
              ? "border-rose-200 bg-rose-50 text-rose-500 dark:border-rose-800 dark:bg-rose-950/40"
              : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
        aria-label="Notificações"
      >
        <Bell className="h-4 w-4" />
        {totalUnread > 0 && (
          <span className={`absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full border-2 ${tone === "dark" ? "border-ds-dark" : "border-background"} bg-destructive px-[3px] text-[8px] font-bold text-white`}>
            {totalUnread > 99 ? "99+" : totalUnread}
          </span>
        )}
      </button>

      {/* Panel */}
      {open && (
        <div
          ref={panelRef}
          className="absolute right-0 top-full z-50 mt-2 flex w-[calc(100vw-2rem)] max-w-[340px] flex-col overflow-hidden rounded-xl border bg-background shadow-xl sm:w-[340px]"
          style={{ maxHeight: 480 }}
        >
          {/* Header */}
          <div className="shrink-0 px-4 pb-0 pt-3.5">
            <div className="mb-3 flex items-center">
              <span className="flex-1 text-sm font-bold">Notificações</span>
              <button
                type="button"
                onClick={() => void markAllRead()}
                disabled={marking}
                className="rounded-md px-1.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10 transition-colors"
              >
                Marcar tudo como lido
              </button>
            </div>
            {/* Tabs */}
            <div className="flex border-b border-border">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    activeTab === tab.key
                      ? "border-rose-500 text-rose-500"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                  {tab.count > 0 ? (
                    <span className="rounded-full bg-destructive px-1.5 py-px text-[9px] font-bold text-white">
                      {tab.count}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-1.5 py-px text-[9px] font-bold text-muted-foreground">
                      0
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto">
            {noticeError ? <div role="alert" className="space-y-1 px-4 py-2 text-xs text-ds-danger"><p>{noticeError}</p><button type="button" className="font-bold underline" onClick={() => void loadNotices()}>Tentar novamente</button></div> : null}
            {loadingNotices ? <p role="status" className="px-4 py-2 text-xs text-muted-foreground">Carregando avisos…</p> : null}
            {hasOlderNotices && activeTab !== 'task' ? <div className="px-4 py-2 text-[11px] text-muted-foreground"><p>Mostrando até 25 avisos por vez.</p><button type="button" disabled={loadingNotices} className="mt-1 font-bold text-primary hover:underline" onClick={() => { if (nextNoticeCursor) void loadNotices(nextNoticeCursor); }}>Ver avisos anteriores</button></div> : null}
            {visibleLegacyTasks.length === 0 && visibleNotices.length === 0 && !loadingNotices ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <Bell className="mb-2 h-8 w-8 text-muted-foreground/30" />
                <p className="text-xs text-muted-foreground">Nenhuma notificação.</p>
              </div>
            ) : (
              <div>
                {visibleNotices.map((notice) => {
                  const href = safeAbsenceNotificationPath(notice.path);
                  return <div key={notice.id} className={`border-b border-border/60 px-4 py-3 text-xs ${notice.readAt ? '' : 'bg-ds-info-bg'}`}>
                    <p className="font-bold">{notice.title}</p><p className="mt-1 text-muted-foreground">{notice.body}</p>
                    <div className="mt-2 flex gap-3">
                      {href ? <Link href={href} onClick={() => { void markNotice(notice); setOpen(false); }} className="font-bold text-primary hover:underline">Abrir pedido →</Link> : null}
                      {!notice.readAt ? <button type="button" onClick={() => void markNotice(notice)} className="font-bold text-primary hover:underline">Marcar como lido</button> : null}
                    </div>
                  </div>;
                })}
                {visibleLegacyTasks.map((task) => {
                  const isUnread = !readIds.has(task.id);
                  const Icon = task.icon;
                  return (
                    <div
                      key={task.id}
                      onClick={() => markRead(task.id)}
                      className={`group relative flex cursor-pointer items-start gap-2.5 border-b border-border/60 px-4 py-3 transition-colors last:border-b-0 ${
                        isUnread
                          ? "bg-rose-50/40 hover:bg-rose-50/70 dark:bg-rose-950/10 dark:hover:bg-rose-950/20"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="mt-1.5 h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: isUnread ? "#3b82f6" : "transparent" }} />

                      <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-blue-50 dark:bg-blue-950/30">
                        <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="mb-0.5 text-xs font-semibold leading-tight">{task.title}</p>
                        <p className="mb-1 text-[11px] leading-snug text-muted-foreground line-clamp-2">{task.description}</p>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="rounded-full px-1.5 py-px text-[9px] font-semibold"
                            style={{ background: "#eff6ff", color: "#1d4ed8" }}
                          >
                            {task.type}
                          </span>
                        </div>
                      </div>

                      <Link
                        href={resolveSafeReturnPath(task.link, "/dashboard/tasks")}
                        onClick={(e) => e.stopPropagation()}
                        className="hidden shrink-0 self-center rounded-md bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary group-hover:flex hover:bg-primary/20 transition-colors"
                      >
                        Abrir →
                      </Link>
                    </div>
                  );
                })}

              </div>
            )}
          </div>

          {/* Footer */}
          <div className="shrink-0 border-t border-border px-4 py-2.5 text-center">
            <Link
              href="/dashboard/forms"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-primary hover:underline"
            >
              Abrir central operacional →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
