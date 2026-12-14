"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/** Modal dialog on the native <dialog> element: focus is trapped, Escape closes, the page behind is inert. */
export function Dialog({ open, onClose, title, children, actions, label }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; actions?: ReactNode; label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="aiv-dialog" aria-label={label ?? title} onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className="in">
          <h3>{title}</h3>
          {children}
          {actions && <div className="acts">{actions}</div>}
        </div>
      )}
    </dialog>
  );
}

/** One short message at the bottom of the screen after an action; announced to screen readers. */
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div aria-live="polite" role="status">{msg && <div className="aiv-toast">{msg}</div>}</div>
    </ToastCtx.Provider>
  );
}
