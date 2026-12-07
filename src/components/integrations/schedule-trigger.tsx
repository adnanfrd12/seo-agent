"use client";

import { useEffect } from "react";
import { runScheduledIfDue } from "@/app/(dashboard)/integrations/setup-actions";

/**
 * Owners and admins only: once a day per client and browser tab session, asks the server whether the client's
 * scheduled syncs are due and starts them in the background if so (Integrations → First-time setup → Repeat).
 */
export function ScheduleTrigger({ clientId }: { clientId: string }) {
  useEffect(() => {
    const key = `setup-schedule-check|${clientId}|${new Date().toISOString().slice(0, 10)}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch { /* storage blocked: check anyway */ }
    runScheduledIfDue().catch(() => undefined);
  }, [clientId]);
  return null;
}
