import { Inbox } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { ClientMessageStatusPill } from "@/components/dt/client-portal/messages/message-status-pill";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_MESSAGE_KIND_LABELS,
  clientMessageRest,
  clientMessageTitle,
  formatClientMessageDate,
  type ClientMessage,
} from "@/lib/dt/client-portal/messages";

/** "Ihre bisherigen Nachrichten": newest first, with status and our answer. */
export function ClientMessageHistory({
  messages,
  loadError,
}: {
  messages: ClientMessage[];
  /** Shown instead of the list when the messages could not be read. */
  loadError: string | null;
}) {
  return (
    <section className={cn(cpCard, cpCardPadding)} aria-labelledby="client-messages-history-title">
      <h2 id="client-messages-history-title" className="text-lg font-bold">
        Ihre bisherigen Nachrichten
      </h2>

      {loadError ? (
        <p className="mt-3 rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {loadError}
        </p>
      ) : messages.length === 0 ? (
        <div className="mt-3 flex items-start gap-3 rounded-[12px] bg-sbkm-ink-50 px-4 py-4">
          <Inbox className="mt-0.5 size-5 shrink-0 text-sbkm-ink-500" aria-hidden />
          <div className="text-sm">
            <p className="font-semibold">Sie haben uns noch nichts geschickt.</p>
            <p className={cpMuted}>Sobald Sie uns schreiben, sehen Sie Ihre Nachricht hier mit Stand und Antwort.</p>
          </div>
        </div>
      ) : (
        <ul className="mt-3 grid gap-3">
          {messages.map((message) => (
            <ClientMessageItem key={message.id} message={message} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ClientMessageItem({ message }: { message: ClientMessage }) {
  const rest = clientMessageRest(message.body);
  const date = formatClientMessageDate(message.createdAt);
  const repliedOn = message.repliedAt ? formatClientMessageDate(message.repliedAt) : "";

  return (
    <li className="rounded-[12px] border border-sbkm-ink-200 p-3 sm:p-4">
      <article className="grid gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className={cn("text-xs", cpMuted)}>
            {date ? <time dateTime={message.createdAt}>{date}</time> : null}
            {date ? " · " : null}
            {CLIENT_MESSAGE_KIND_LABELS[message.kind]}
          </p>
          <ClientMessageStatusPill status={message.status} />
        </div>
        <h3 className="break-words font-semibold">{clientMessageTitle(message.body)}</h3>
        {rest ? <p className="whitespace-pre-wrap break-words text-sm text-sbkm-ink-700">{rest}</p> : null}
        {message.reply ? (
          <div className="mt-1 rounded-[12px] bg-sbkm-ink-100 px-3 py-2.5">
            <p className={cn("text-xs font-semibold", cpMuted)}>
              Antwort Ihres Teams
              {repliedOn ? (
                <>
                  {" "}
                  vom <time dateTime={message.repliedAt ?? undefined}>{repliedOn}</time>
                </>
              ) : null}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-sbkm-ink-600">{message.reply}</p>
          </div>
        ) : null}
      </article>
    </li>
  );
}
