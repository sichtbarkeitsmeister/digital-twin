"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Send } from "lucide-react";

import { sendClientMessageAction } from "@/app/dashboard/kundenbereich/messages-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_MESSAGE_COMPOSE_ANCHOR,
  CLIENT_MESSAGE_KIND_LABELS,
  CLIENT_MESSAGE_KINDS,
  CLIENT_MESSAGE_MAX_LENGTH,
  type ClientMessageKind,
} from "@/lib/dt/client-portal/messages";

const labelClass = "text-sm font-semibold text-sbkm-navy";
const fieldClass =
  "w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";

type Feedback = { tone: "success" | "error"; text: string } | null;

/**
 * "Nachricht schreiben". The card carries the anchor id: the contact card's button links to
 * `#nachricht-schreiben`, Next scrolls the card into view and focuses it, and the card passes
 * the focus on to the text field. On a fresh page load with that hash the effect does the same.
 */
export function ClientMessageComposeCard({ organisationId }: { organisationId: string }) {
  const router = useRouter();
  const id = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [kind, setKind] = useState<ClientMessageKind>("frage");
  const [body, setBody] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (window.location.hash === `#${CLIENT_MESSAGE_COMPOSE_ANCHOR}`) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const empty = body.trim().length === 0;
  const nearLimit = body.length > CLIENT_MESSAGE_MAX_LENGTH - 500;

  function submit() {
    if (empty || pending) return;
    setFeedback(null);
    startTransition(async () => {
      const result = await sendClientMessageAction({ organisationId, message: { kind, body } });
      if (!result.ok) {
        setFeedback({ tone: "error", text: result.message });
        return;
      }
      setBody("");
      setKind("frage");
      setFeedback({ tone: "success", text: result.message });
      router.refresh();
    });
  }

  return (
    <section
      id={CLIENT_MESSAGE_COMPOSE_ANCHOR}
      tabIndex={-1}
      onFocus={(event) => {
        if (event.target === event.currentTarget) textareaRef.current?.focus({ preventScroll: true });
      }}
      aria-labelledby={`${id}-title`}
      className={cn(cpCard, cpCardPadding, "scroll-mt-4 focus:outline-none")}
    >
      <h2 id={`${id}-title`} className="text-lg font-bold">
        Nachricht schreiben
      </h2>

      <form
        className="mt-3 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-1.5 sm:max-w-sm">
          <label htmlFor={`${id}-kind`} className={labelClass}>
            Worum geht es?
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            disabled={pending}
            onChange={(event) => setKind(event.target.value as ClientMessageKind)}
            className={cn(fieldClass, "h-11")}
          >
            {CLIENT_MESSAGE_KINDS.map((value) => (
              <option key={value} value={value}>
                {CLIENT_MESSAGE_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1.5">
          <label htmlFor={`${id}-body`} className={labelClass}>
            Ihre Nachricht
          </label>
          <textarea
            id={`${id}-body`}
            ref={textareaRef}
            value={body}
            rows={6}
            maxLength={CLIENT_MESSAGE_MAX_LENGTH}
            disabled={pending}
            aria-describedby={nearLimit ? `${id}-count` : undefined}
            onChange={(event) => {
              setBody(event.target.value);
              if (feedback?.tone === "success") setFeedback(null);
            }}
            className={cn(fieldClass, "min-h-36 resize-y py-2.5 leading-relaxed")}
          />
          {nearLimit ? (
            <p id={`${id}-count`} className={cn("text-xs", cpMuted)}>
              {body.length} von {CLIENT_MESSAGE_MAX_LENGTH} Zeichen
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={empty || pending} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
            Nachricht senden
          </button>
          <div aria-live="polite" className="min-w-0">
            {feedback?.tone === "success" ? (
              <p className="flex items-center gap-1.5 text-sm font-semibold text-[#0F7A57]">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                {feedback.text}
              </p>
            ) : null}
          </div>
        </div>
        {feedback?.tone === "error" ? (
          <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            {feedback.text}
          </p>
        ) : null}
      </form>
    </section>
  );
}
