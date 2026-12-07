"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { ConfirmButton } from "@/components/dashboard/dialog";

/**
 * The saved choice of an integration (one property, site or location per client), shown read-only.
 * "Change selection" warns first and then hands back to the picker.
 */
export function LockedChoice({ noun, items, canEdit, disabled, onChange }: {
  noun: string; items: { key: string; name: string; sub?: string | null }[]; canEdit: boolean; disabled?: boolean; onChange: () => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium">Tracked {noun}</p>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.key} className="flex min-w-0 items-center gap-2 rounded-md bg-surface-muted px-2 py-1.5 text-sm">
            <CheckCircle2 className="size-4 shrink-0 text-positive" aria-hidden />
            <span className="min-w-0">
              <span className="block truncate">{i.name}</span>
              {i.sub && <span className="block truncate text-xs text-muted" title={i.sub}>{i.sub}</span>}
            </span>
          </li>
        ))}
      </ul>
      {items.length > 1 && (
        <p className="text-xs text-warn">{items.length} {noun}s were chosen before one-per-client applied. They stay tracked until the selection is changed.</p>
      )}
      {canEdit && (
        <ConfirmButton className="text-sm font-medium text-accent underline-offset-2 hover:underline disabled:opacity-50" disabled={disabled}
          title={`Change the ${noun}?`} confirmLabel="Change selection" tone="primary" onConfirm={onChange}
          icon={<span className="grid size-10 shrink-0 place-items-center rounded-full bg-warn-soft text-warn"><AlertTriangle className="size-5" aria-hidden /></span>}
          body={<p>Every report for this client uses this {noun}. If you choose another one, its data is imported and the current one stops syncing (data already stored is kept). Charts will mix the two, so change it only if the wrong {noun} was chosen.</p>}>
          Change selection
        </ConfirmButton>
      )}
    </div>
  );
}
