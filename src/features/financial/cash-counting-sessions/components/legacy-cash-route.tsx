"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { legacyCountingHref } from "../navigation";
export function LegacyCashRoute({ sessionId, newSession, deposits }: { sessionId?: string; newSession?: boolean; deposits?: boolean }) {
 const router = useRouter();
 useEffect(() => { router.replace(legacyCountingHref(window.location.search, window.location.hash, {sessionId,newSession,deposits})); }, [router, sessionId, newSession, deposits]);
 return <p role="status">Abrindo contagem para depósito…</p>;
}
