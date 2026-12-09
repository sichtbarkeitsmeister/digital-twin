"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, CheckCircle2, Clock, Loader2, Send } from "lucide-react";

import { requestClientEventRescheduleAction } from "@/app/dashboard/kundenbereich/events-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonBase, cpButtonMint } from "@/components/dt/client-portal/styles";
import {
  CLIENT_EVENT_ADMIN_RESCHEDULE_NOTE,
  CLIENT_EVENT_RESCHEDULE_MAX_LENGTH,
} from "@/lib/dt/client-portal/events";

/** Outline button on the dark card. */
const buttonOnDark = `${cpButtonBase} border border-white/40 bg-transparent text-white hover:bg-white/10 focus-visible:ring-sbkm-mint focus-visible:ring-offset-sbkm-ink-700`;

type Feedback = { tone: "success" | "error"; text: string } | null;

/**
 * Buttons of the highlighted appointment on the Termine card: "In Kalender eintragen" (.ics) and
 * "Verschieben" with the inline field "Wann passt es Ihnen besser?".
 *
 * Platform admins get the .ics link (it changes nothing) but not "Verschieben": the server
 * refuses them too, because the request mails the project lead as if the client had asked.
 */
export function ClientEventActions({
  organisationId,
  eventId,
  eventTitle,
  icsHref,
  isPlatformAdmin,
  reschedule,
}: {
  organisationId: string;
  eventId: string;
  eventTitle: string;
  icsHref: string;
  isPlatformAdmin: boolean;
  /** The client already asked to move it (saved on the appointment). */
  reschedule: { note: string; requestedText: string } | null;
}) {
  const router = useRouter();
  const id = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();

  const sent = feedback?.tone === "success";

  function submit() {
    if (pending || !note.trim()) return;
    setFeedback(null);
    startTransition(async () => {
      const result = await requestClientEventRescheduleAction({ organisationId, eventId, note });
      if (!result.ok) {
        setFeedback({ tone: "error", text: result.message });
        return;
      }
      setOpen(false);
      setNote("");
      setFeedback({ tone: "success", text: result.message });
      router.refresh();
    });
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <a href={icsHref} className={cpButtonMint}>
          <CalendarPlus className="size-4" aria-hidden />
          In Kalender eintragen
          <span className="sr-only">: {eventTitle}</span>
        </a>
        {!isPlatformAdmin && !reschedule && !sent && !open ? (
          <button
            type="button"
            className={buttonOnDark}
            onClick={() => {
              setOpen(true);
              setFeedback(null);
              requestAnimationFrame(() => textareaRef.current?.focus());
            }}
          >
            <Clock className="size-4" aria-hidden />
            Verschieben
          </button>
        ) : null}
      </div>

      {isPlatformAdmin ? (
        <p className="w-fit max-w-full rounded-[8px] border border-dashed border-[#B36B00] bg-[#FFF8E8] px-2 py-1 text-xs font-medium text-[#7A4600]">
          {CLIENT_EVENT_ADMIN_RESCHEDULE_NOTE}
        </p>
      ) : null}

      {open && !isPlatformAdmin ? (
        <form
          className="grid gap-2"
          aria-label="Termin verschieben"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor={`${id}-note`} className="text-sm font-semibold text-white">
            Wann passt es Ihnen besser?
          </label>
          <textarea
            id={`${id}-note`}
            ref={textareaRef}
            rows={2}
            maxLength={CLIENT_EVENT_RESCHEDULE_MAX_LENGTH}
            value={note}
            disabled={pending}
            placeholder="z. B. lieber nächste Woche, Dienstag oder Donnerstag ab 14 Uhr"
            onChange={(event) => setNote(event.target.value)}
            className="w-full min-w-0 rounded-[12px] border border-white/25 bg-sbkm-navy px-3 py-2 text-sm text-white placeholder:text-white/50 focus:border-sbkm-mint focus:outline-none focus:ring-2 focus:ring-sbkm-mint/40"
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending || !note.trim()} className={cn(cpButtonMint, "disabled:opacity-60")}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              Anfrage senden
            </button>
            <button
              type="button"
              disabled={pending}
              className={cn(buttonOnDark, "border-transparent")}
              onClick={() => {
                setOpen(false);
                setFeedback(null);
              }}
            >
              Abbrechen
            </button>
          </div>
        </form>
      ) : null}

      <div aria-live="polite" className="empty:hidden">
        {feedback ? (
          <p
            className={cn(
              "flex items-start gap-2 text-sm",
              feedback.tone === "success" ? "text-sbkm-mint" : "rounded-[8px] bg-red-50 px-2 py-1 text-red-800",
            )}
            role={feedback.tone === "error" ? "alert" : undefined}
          >
            {feedback.tone === "success" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
            {feedback.text}
          </p>
        ) : reschedule ? (
          <p className="flex items-start gap-2 text-sm text-white/85">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-sbkm-mint" aria-hidden />
            <span>
              Sie haben am {reschedule.requestedText} Uhr um einen anderen Termin gebeten („{reschedule.note}“). Wir
              melden uns mit einem neuen Termin.
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
