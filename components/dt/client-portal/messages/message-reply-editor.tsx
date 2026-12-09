"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { saveClientMessageReplyAction } from "@/app/dashboard/kundenbereich/messages-actions";
import { cn } from "@/components/dt/cn";
import { ClientMessageStatusPill } from "@/components/dt/client-portal/messages/message-status-pill";
import { cpButtonPrimary, cpButtonSecondary, cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_MESSAGE_KIND_LABELS,
  CLIENT_MESSAGE_MAX_LENGTH,
  CLIENT_MESSAGE_STATUS_LABELS,
  CLIENT_MESSAGE_STATUSES,
  formatClientMessageDateTime,
  type ClientMessageAdminItem,
  type ClientMessageStatus,
} from "@/lib/dt/client-portal/messages";

const labelClass = "text-xs font-semibold text-sbkm-navy";
const fieldClass =
  "w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";

/**
 * Platform admins: one message with its full text, a reply field and the status.
 * Saving a new or changed reply e-mails the author (see saveClientMessageReplyAction).
 */
export function ClientMessageReplyEditor({
  message,
  portalHref,
}: {
  message: ClientMessageAdminItem;
  /** On the cross-organisation page: link to the organisation's Kundenbereich. */
  portalHref?: string;
}) {
  const router = useRouter();
  const id = useId();
  const initialReply = message.reply ?? "";
  const [reply, setReply] = useState(initialReply);
  const [status, setStatus] = useState<ClientMessageStatus>(message.status);
  const [pending, startTransition] = useTransition();

  // Only an edited field touches the stored reply; a stale form is rejected by the server.
  const replyEdited = reply.trim() !== initialReply.trim();
  const dirty = replyEdited || status !== message.status;
  const willNotify = replyEdited && reply.trim() !== "";

  function save() {
    startTransition(async () => {
      const result = await saveClientMessageReplyAction({
        messageId: message.id,
        reply: { reply, status, replyEdited, loadedUpdatedAt: message.updatedAt },
      });
      if (!result.ok) {
        toast.error(
          result.message,
          result.conflict ? { action: { label: "Neu laden", onClick: () => router.refresh() } } : undefined,
        );
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <article className="grid gap-3 rounded-[12px] border border-sbkm-ink-200 bg-white p-3 text-sbkm-navy sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {message.organisationName ? <p className="font-semibold">{message.organisationName}</p> : null}
          <p className={cn("text-xs", cpMuted)}>
            <time dateTime={message.createdAt}>{formatClientMessageDateTime(message.createdAt)}</time>
            {" · "}
            {CLIENT_MESSAGE_KIND_LABELS[message.kind]}
            {" · von "}
            {message.authorEmail ?? "unbekannt"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ClientMessageStatusPill status={message.status} />
          {portalHref ? (
            <Link href={portalHref} className={cn(cpButtonSecondary, "min-h-9 px-3 text-xs")}>
              <ExternalLink className="size-3.5" aria-hidden />
              Kundenbereich öffnen
            </Link>
          ) : null}
        </div>
      </header>

      <p className="whitespace-pre-wrap break-words rounded-[12px] bg-sbkm-ink-50 px-3 py-2.5 text-sm">{message.body}</p>

      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty) save();
        }}
      >
        <div className="grid gap-1">
          <label htmlFor={`${id}-reply`} className={labelClass}>
            Antwort an den Kunden
          </label>
          <textarea
            id={`${id}-reply`}
            value={reply}
            rows={4}
            maxLength={CLIENT_MESSAGE_MAX_LENGTH}
            disabled={pending}
            onChange={(event) => setReply(event.target.value)}
            className={cn(fieldClass, "min-h-24 resize-y py-2 leading-relaxed")}
          />
          <p className={cn("text-xs", cpMuted)}>
            Der Kunde sieht die Antwort im Kundenbereich. Eine neue oder geänderte Antwort schickt dem Verfasser eine
            E-Mail mit kurzer Vorschau und Link.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <label htmlFor={`${id}-status`} className={labelClass}>
              Status
            </label>
            <select
              id={`${id}-status`}
              value={status}
              disabled={pending}
              onChange={(event) => setStatus(event.target.value as ClientMessageStatus)}
              className={cn(fieldClass, "h-11 w-auto")}
            >
              {CLIENT_MESSAGE_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {CLIENT_MESSAGE_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" disabled={!dirty || pending} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            {willNotify ? "Speichern und Kunden informieren" : "Speichern"}
          </button>
          {dirty && !pending ? (
            <button
              type="button"
              className={cpButtonSecondary}
              onClick={() => {
                setReply(initialReply);
                setStatus(message.status);
              }}
            >
              Verwerfen
            </button>
          ) : null}
        </div>
      </form>
    </article>
  );
}
