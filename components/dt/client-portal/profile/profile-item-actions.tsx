"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Send } from "lucide-react";

import { confirmProfileItemAction, proposeProfileChangeAction } from "@/app/dashboard/kundenbereich/profile-actions";
import { cn } from "@/components/dt/cn";
import { ProfileItemStatePill } from "@/components/dt/client-portal/profile/profile-item-state";
import { cpButtonBase, cpButtonPrimary, cpButtonSecondary, cpMuted } from "@/components/dt/client-portal/styles";
import { PROFILE_PROPOSAL_MAX, type ClientProfileItemState } from "@/lib/dt/client-portal/profile";

const fieldClass =
  "w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 py-2.5 text-sm leading-relaxed text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";

type Feedback = { tone: "success" | "error"; text: string } | null;

/**
 * "Stimmt so" / "Änderung vorschlagen" under one section or Zielgruppe, or its state once the
 * client acted. Rendered for clients only; the tab shows admins a note instead.
 */
export function ProfileItemActions({
  organisationId,
  itemKey,
  state: initialState,
  itemTitle,
  proposalLabel,
}: {
  organisationId: string;
  itemKey: string;
  state: ClientProfileItemState;
  /** For screen readers: which part the buttons belong to. */
  itemTitle: string;
  proposalLabel: string;
}) {
  const router = useRouter();
  const id = useId();
  const [state, setState] = useState(initialState);
  // Follow the server after a refresh (e.g. the team handled a proposal) but keep the feedback.
  const [serverState, setServerState] = useState(initialState);
  if (initialState !== serverState) {
    setServerState(initialState);
    setState(initialState);
  }
  const [open, setOpen] = useState(false);
  const [proposal, setProposal] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();

  function confirm() {
    setFeedback(null);
    startTransition(async () => {
      const result = await confirmProfileItemAction({ organisationId, itemKey });
      if (!result.ok) {
        setFeedback({ tone: "error", text: result.message });
        return;
      }
      setState("confirmed");
      router.refresh();
    });
  }

  function propose() {
    if (!proposal.trim() || pending) return;
    setFeedback(null);
    startTransition(async () => {
      const result = await proposeProfileChangeAction({ organisationId, itemKey, proposal });
      if (!result.ok) {
        setFeedback({ tone: "error", text: result.message });
        return;
      }
      setState("proposed");
      setOpen(false);
      setProposal("");
      setFeedback({ tone: "success", text: result.message });
      router.refresh();
    });
  }

  if (state === "proposed") {
    return (
      <div className="grid gap-2" aria-live="polite">
        <ProfileItemStatePill state="proposed" />
        {feedback?.tone === "success" ? <p className="text-sm font-semibold text-[#0F7A57]">{feedback.text}</p> : null}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      {state === "confirmed" ? <ProfileItemStatePill state="confirmed" /> : null}

      {open ? (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            propose();
          }}
        >
          <label htmlFor={`${id}-proposal`} className="text-sm font-semibold text-sbkm-navy">
            {proposalLabel}
          </label>
          <textarea
            id={`${id}-proposal`}
            value={proposal}
            rows={4}
            maxLength={PROFILE_PROPOSAL_MAX}
            disabled={pending}
            autoFocus
            onChange={(event) => setProposal(event.target.value)}
            className={cn(fieldClass, "min-h-28 resize-y")}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending || proposal.trim().length === 0}
              className={cn(cpButtonPrimary, "disabled:opacity-50")}
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              Vorschlag senden
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                setFeedback(null);
              }}
              className={cn(cpButtonBase, "text-sbkm-navy hover:bg-sbkm-ink-100")}
            >
              Abbrechen
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label={`${itemTitle}: prüfen`}>
          {state === "open" ? (
            <button type="button" onClick={confirm} disabled={pending} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
              Stimmt so
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setFeedback(null);
            }}
            disabled={pending}
            className={cn(cpButtonSecondary, "disabled:opacity-50")}
          >
            Änderung vorschlagen
          </button>
        </div>
      )}

      {feedback?.tone === "error" ? (
        <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {feedback.text}
        </p>
      ) : null}
      {open ? (
        <p className={cn("text-xs", cpMuted)}>Ihr Team prüft den Vorschlag und passt die Übersicht an.</p>
      ) : null}
    </div>
  );
}
