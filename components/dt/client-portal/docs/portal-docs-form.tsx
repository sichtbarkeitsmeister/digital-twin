"use client";

import { useEffect, useMemo, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, ExternalLink, Loader2, Plus, Save } from "lucide-react";

import { reportDocsAccessTaskAction } from "@/app/dashboard/kundenbereich/docs-actions";
import { saveOnboardingAction } from "@/app/dashboard/onboarding/actions";
import { OnboardingFilesPanel } from "@/app/dashboard/onboarding/_components/onboarding-files-panel";
import { SecretField } from "@/app/dashboard/onboarding/_components/secret-field";
import { cn } from "@/components/dt/cn";
import { ProfileAdminNote } from "@/components/dt/client-portal/profile/profile-item-state";
import {
  cpButtonPrimary,
  cpButtonSecondary,
  cpCard,
  cpCardPadding,
  cpEyebrow,
  cpMuted,
  cpPill,
} from "@/components/dt/client-portal/styles";
import {
  DOCS_AREA_STATUS_LABELS,
  docsAreaAnchor,
  docsAreasCounterText,
  docsAreaStatuses,
  type DocsAreaKey,
  type DocsAreaStatus,
} from "@/lib/dt/client-portal/docs-areas";
import {
  DT_ONBOARDING_ADDITIONAL_INFO_MAX,
  DT_ONBOARDING_IT_CONTACT_DELEGATE,
  DT_ONBOARDING_IT_CONTACT_HINT,
  DT_ONBOARDING_IT_CONTACT_INTRO,
  DT_ONBOARDING_IT_CONTACT_SELF,
  DT_ONBOARDING_MAX_COMPETITORS,
  DT_ONBOARDING_MAX_CUSTOMER_CONTACTS,
  DT_ONBOARDING_MEDIA_INTRO,
  DT_ONBOARDING_MEDIA_ITEMS,
  DT_ONBOARDING_PASSFLOW_FALLBACK,
  DT_ONBOARDING_PASSFLOW_INTRO,
  DT_ONBOARDING_PASSFLOW_STEPS,
  DT_ONBOARDING_PASSFLOW_URL,
  DT_ONBOARDING_SMTP_PROTOCOLS,
  type DtOnboardingCustomerContact,
  type DtOnboardingItContact,
  type DtOnboardingRecord,
} from "@/lib/dt/onboarding/copy";

export type PortalDocsTask = {
  id: string;
  title: string;
  kind: "upload" | "access";
  /** The area the task is about, when known from its template. */
  area: DocsAreaKey | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Kundenbereich is light in both themes. The reused shadcn fields (SecretField, the files
 * panel) read the theme variables, so this block sets the light values for its children.
 */
const LIGHT_TOKENS = {
  "--background": "0 0% 100%",
  "--foreground": "240 27% 24.7%",
  "--card": "0 0% 100%",
  "--card-foreground": "240 27% 24.7%",
  "--secondary": "240 30% 96%",
  "--secondary-foreground": "240 27% 24.7%",
  "--muted": "240 22% 94%",
  "--muted-foreground": "240 10% 38%",
  "--accent": "240 22% 94%",
  "--accent-foreground": "240 27% 24.7%",
  "--border": "240 16% 90%",
  "--input": "240 16% 90%",
  "--ring": "240 27% 24.7%",
} as CSSProperties;

const fieldClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy placeholder:text-sbkm-ink-400 focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20 disabled:bg-sbkm-ink-50 disabled:text-sbkm-ink-600";
const labelClass = "text-sm font-semibold text-sbkm-navy";
// The Onboarding page's steps end with "Onboarding speichern"; here the button is "Speichern".
const PASSFLOW_STEPS = [...DT_ONBOARDING_PASSFLOW_STEPS.slice(0, 2), "Den Passflow-Link hier einfügen und unten speichern."];
const secretFieldClass =
  "[&_button]:h-11 [&_button]:rounded-[12px] [&_button]:border-sbkm-ink-200 [&_input]:h-11 [&_input]:rounded-[12px] [&_input]:border-sbkm-ink-200 [&_input]:bg-white [&_input]:text-sbkm-navy";

const STATUS_TONE: Record<DocsAreaStatus, string> = {
  complete: "bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-100",
  partial: "bg-[#FFF8E8] text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]",
  missing: "bg-red-50 text-red-800 ring-1 ring-inset ring-red-100",
  optional: "bg-white text-sbkm-ink-600 ring-1 ring-inset ring-sbkm-ink-200",
};

function formatSavedAt(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  }).format(date);
}

function filledContacts(record: DtOnboardingRecord): number {
  let last = 0;
  record.customerContacts.forEach((contact, index) => {
    if (contact.name.trim() || contact.role.trim() || contact.email.trim() || contact.phone.trim()) last = index + 1;
  });
  return last;
}

type Feedback = { tone: "success" | "error"; text: string } | null;

export function PortalDocsForm({
  organisationId,
  isPlatformAdmin,
  initialRecord,
  initialUpdatedAt,
  initialFileCount,
  tasks,
}: {
  organisationId: string;
  isPlatformAdmin: boolean;
  initialRecord: DtOnboardingRecord;
  initialUpdatedAt: string | null;
  initialFileCount: number;
  tasks: PortalDocsTask[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [record, setRecord] = useState(initialRecord);
  const [saved, setSaved] = useState(initialRecord);
  const [updatedAt, setUpdatedAt] = useState(initialUpdatedAt);
  const [fileCount, setFileCount] = useState(initialFileCount);
  const [contactSlots, setContactSlots] = useState(() => Math.max(1, filledContacts(initialRecord)));
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();

  const taskParam = searchParams.get("task");
  const task = useMemo(
    () => (taskParam && UUID.test(taskParam) ? (tasks.find((candidate) => candidate.id === taskParam) ?? null) : null),
    [taskParam, tasks],
  );
  const [reportedTask, setReportedTask] = useState<string | null>(null);

  // Opened from a task: bring its area into view.
  const focusArea = task?.area ?? null;
  useEffect(() => {
    if (!focusArea) return;
    document.getElementById(docsAreaAnchor(focusArea))?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusArea]);

  // Statuses follow what is saved (and the files, which save on upload), not unsaved typing.
  const areas = useMemo(() => docsAreaStatuses(saved, fileCount), [saved, fileCount]);
  const status = (key: DocsAreaKey) => areas.find((area) => area.key === key)!.status;
  const dirty = useMemo(() => JSON.stringify(record) !== JSON.stringify(saved), [record, saved]);
  // Opened from an access task whose data was already filled in earlier: saving still reports it.
  const accessTaskOpen = task?.kind === "access" && reportedTask !== task.id;
  const disabled = isPlatformAdmin || pending;
  const savedAtText = formatSavedAt(updatedAt);

  function patch<K extends keyof DtOnboardingRecord>(key: K, value: DtOnboardingRecord[K]) {
    setRecord((prev) => ({ ...prev, [key]: value }));
    if (feedback?.tone === "success") setFeedback(null);
  }

  function patchItContact(key: keyof DtOnboardingItContact, value: string) {
    setRecord((prev) => ({ ...prev, itContact: { ...prev.itContact, [key]: value } }));
  }

  function patchContact(index: number, key: keyof DtOnboardingCustomerContact, value: string) {
    setRecord((prev) => ({
      ...prev,
      customerContacts: prev.customerContacts.map((contact, i) => (i === index ? { ...contact, [key]: value } : contact)),
    }));
  }

  function save() {
    if (isPlatformAdmin || pending) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await saveOnboardingAction({ organisationId, record });
      if (!res.ok || !res.data) {
        setFeedback({ tone: "error", text: res.message });
        return;
      }
      setRecord(res.data.record);
      setSaved(res.data.record);
      setUpdatedAt(res.data.updatedAt);

      let text = "Gespeichert.";
      if (task && accessTaskOpen) {
        const report = await reportDocsAccessTaskAction({ organisationId, taskId: task.id });
        if (report.reported) {
          setReportedTask(task.id);
          text = `Gespeichert. Aufgabe „${report.title}“ als erledigt gemeldet. Ihr Team prüft sie.`;
        }
      }
      setFeedback({ tone: "success", text });
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4" style={LIGHT_TOKENS}>
      <section className={cn(cpCard, cpCardPadding, "grid gap-3")} aria-label="Stand">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-base font-bold">{docsAreasCounterText(areas)}</p>
          <p className={cn("text-sm", cpMuted)}>
            {savedAtText ? `zuletzt gespeichert am ${savedAtText}` : "noch nicht gespeichert"}
          </p>
        </div>
        <ol className="flex flex-wrap gap-2">
          {areas.map((area) => (
            <li key={area.key}>
              <a
                href={`#${docsAreaAnchor(area.key)}`}
                className={cn(cpPill, STATUS_TONE[area.status], "hover:underline")}
                title={DOCS_AREA_STATUS_LABELS[area.status]}
              >
                {area.number} {area.title}
              </a>
            </li>
          ))}
        </ol>
      </section>

      {isPlatformAdmin ? (
        <ProfileAdminNote>
          Vorschau: Hier trägt der Kunde ein und lädt hoch. Als Team bearbeiten Sie dieselben Daten auf der{" "}
          <Link
            href={`/dashboard/onboarding?org=${encodeURIComponent(organisationId)}`}
            className="font-semibold text-sbkm-navy underline underline-offset-2"
          >
            Onboarding-Seite
          </Link>
          .
        </ProfileAdminNote>
      ) : null}

      {task && !isPlatformAdmin ? (
        <p className="rounded-[14px] bg-sbkm-navy px-4 py-3 text-sm text-white">
          <span className="font-semibold">Aufgabe „{task.title}“:</span>{" "}
          {task.kind === "upload"
            ? "Sobald Sie eine Datei hochladen, melden wir die Aufgabe Ihrem Team als erledigt."
            : "Sobald Sie unten speichern, melden wir die Aufgabe Ihrem Team als erledigt."}
        </p>
      ) : null}

      <Area areaKey="media" number={1} title="Logo, Bilder und Videos" status={status("media")} focused={focusArea === "media"}>
        <p className="text-sm">{DT_ONBOARDING_MEDIA_INTRO}</p>
        <ul className={cn("list-disc space-y-0.5 pl-5 text-sm", cpMuted)}>
          {DT_ONBOARDING_MEDIA_ITEMS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        {isPlatformAdmin ? (
          <p className={cn("text-sm", cpMuted)}>
            {fileCount === 0 ? "Noch keine Dateien." : `${fileCount} ${fileCount === 1 ? "Datei" : "Dateien"} hochgeladen.`}
          </p>
        ) : (
          <OnboardingFilesPanel
            organisationId={organisationId}
            onCountChange={setFileCount}
            taskId={task?.kind === "upload" ? task.id : null}
          />
        )}
      </Area>

      <Area
        areaKey="hoster"
        number={2}
        title="Hoster und SMTP"
        description={DT_ONBOARDING_IT_CONTACT_INTRO}
        status={status("hoster")}
        focused={focusArea === "hoster"}
      >
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">Weg für Hoster- und SMTP-Daten</legend>
          {[
            { value: false, title: DT_ONBOARDING_IT_CONTACT_SELF, hint: "Login für den Webspace und den E-Mail-Postausgangsserver." },
            { value: true, title: DT_ONBOARDING_IT_CONTACT_DELEGATE, hint: "Wir fragen Hoster und SMTP bei Ihrer IT selbst nach." },
          ].map((option) => (
            <label
              key={String(option.value)}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-[12px] border p-3 text-sm",
                record.accessViaIt === option.value ? "border-sbkm-navy bg-sbkm-ink-50" : "border-sbkm-ink-200",
              )}
            >
              <input
                type="radio"
                name={`hoster-path-${organisationId}`}
                className="mt-1 accent-sbkm-navy"
                checked={record.accessViaIt === option.value}
                onChange={() => patch("accessViaIt", option.value)}
                disabled={disabled}
              />
              <span>
                <span className="font-semibold">{option.title}</span>
                <span className={cn("mt-0.5 block text-xs", cpMuted)}>{option.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {record.accessViaIt ? (
          <div className="grid gap-3">
            <p className={cn("text-sm", cpMuted)}>{DT_ONBOARDING_IT_CONTACT_HINT}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id="docs-it-name" label="Name" value={record.itContact.name} onChange={(v) => patchItContact("name", v)} disabled={disabled} />
              <TextField id="docs-it-company" label="Firma" value={record.itContact.company} onChange={(v) => patchItContact("company", v)} placeholder="optional, z. B. IT-Dienstleister" disabled={disabled} />
              <TextField id="docs-it-email" label="E-Mail" type="email" value={record.itContact.email} onChange={(v) => patchItContact("email", v)} disabled={disabled} />
              <TextField id="docs-it-phone" label="Telefon" value={record.itContact.phone} onChange={(v) => patchItContact("phone", v)} disabled={disabled} />
            </div>
          </div>
        ) : (
          <div className="grid gap-5">
            <div className="grid gap-3">
              <p className={cpEyebrow}>Zugang zum Hoster</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField id="docs-hoster-user" label="Benutzer" value={record.hosterUser} onChange={(v) => patch("hosterUser", v)} disabled={disabled} />
                <SecretInput id="docs-hoster-pass" label="Passwort" value={record.hosterPassword} onChange={(v) => patch("hosterPassword", v)} readOnly={isPlatformAdmin} disabled={pending} />
              </div>
            </div>
            <div className="grid gap-3">
              <p className={cpEyebrow}>SMTP-Zugang für das Kontaktformular</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <TextField id="docs-smtp-host" label="Mailserver" value={record.smtpHost} onChange={(v) => patch("smtpHost", v)} placeholder="z. B. mail.beispiel.de" disabled={disabled} />
                </div>
                <TextField id="docs-smtp-port" label="Port" value={record.smtpPort} onChange={(v) => patch("smtpPort", v)} placeholder="z. B. 587" inputMode="numeric" disabled={disabled} />
                <div className="grid gap-1.5">
                  <label htmlFor="docs-smtp-protocol" className={labelClass}>
                    Verschlüsselung
                  </label>
                  <select
                    id="docs-smtp-protocol"
                    value={record.smtpProtocol}
                    onChange={(event) => patch("smtpProtocol", event.target.value)}
                    disabled={disabled}
                    className={fieldClass}
                  >
                    {DT_ONBOARDING_SMTP_PROTOCOLS.map((protocol) => (
                      <option key={protocol} value={protocol}>
                        {protocol}
                      </option>
                    ))}
                  </select>
                </div>
                <TextField id="docs-smtp-user" label="Benutzer / E-Mail" value={record.smtpUsername} onChange={(v) => patch("smtpUsername", v)} disabled={disabled} />
                <SecretInput id="docs-smtp-pass" label="Passwort" value={record.smtpPassword} onChange={(v) => patch("smtpPassword", v)} readOnly={isPlatformAdmin} disabled={pending} />
              </div>
            </div>
          </div>
        )}
      </Area>

      <Area
        areaKey="cms"
        number={3}
        title="Zugang zum CMS"
        description="Der Zugang zum Content-Management-System Ihrer Website, z. B. WordPress. Ein Benutzer mit Administratorrechten genügt."
        status={status("cms")}
        focused={focusArea === "cms"}
      >
        <TextField id="docs-cms-url" label="Anmeldelink" value={record.cmsLoginUrl} onChange={(v) => patch("cmsLoginUrl", v)} placeholder="https://beispiel.de/wp-admin" disabled={disabled} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id="docs-cms-user" label="Benutzer" value={record.cmsUser} onChange={(v) => patch("cmsUser", v)} disabled={disabled} />
          <SecretInput id="docs-cms-pass" label="Passwort" value={record.cmsPassword} onChange={(v) => patch("cmsPassword", v)} readOnly={isPlatformAdmin} disabled={pending} />
        </div>
        <div className="grid gap-3 rounded-[12px] bg-sbkm-ink-100 p-3 sm:p-4">
          <p className="text-sm font-semibold">Lieber nicht hier eintragen? Dann über Passflow.</p>
          <p className={cn("text-sm", cpMuted)}>{DT_ONBOARDING_PASSFLOW_INTRO}</p>
          <ol className="list-decimal space-y-0.5 pl-5 text-sm">
            {PASSFLOW_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <TextField id="docs-passflow" label="Passflow-Link" type="url" value={record.passflowUrl} onChange={(v) => patch("passflowUrl", v)} placeholder="https://passflow.de/…" disabled={disabled} />
          <a href={DT_ONBOARDING_PASSFLOW_URL} target="_blank" rel="noopener noreferrer" className={cn(cpButtonSecondary, "w-fit")}>
            Passflow öffnen
            <ExternalLink className="size-4" aria-hidden />
          </a>
          <p className={cn("text-xs", cpMuted)}>{DT_ONBOARDING_PASSFLOW_FALLBACK}</p>
          <p className={cn("text-xs", cpMuted)}>
            Kennt nur Ihre IT die Zugänge? Tragen Sie unter 2 den IT-Kontakt ein, wir fragen dort nach.
          </p>
        </div>
      </Area>

      <Area
        areaKey="competitors"
        number={4}
        title="Mitbewerber"
        description="Ihre wichtigsten Mitbewerber, am besten drei. Name oder Website genügt."
        status={status("competitors")}
        focused={focusArea === "competitors"}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: DT_ONBOARDING_MAX_COMPETITORS }, (_, index) => (
            <TextField
              key={index}
              id={`docs-competitor-${index}`}
              label={`Mitbewerber ${index + 1}`}
              value={record.competitors[index] ?? ""}
              onChange={(value) => {
                const next = [...record.competitors];
                next[index] = value;
                patch("competitors", next);
              }}
              disabled={disabled}
            />
          ))}
        </div>
      </Area>

      <Area
        areaKey="billing"
        number={5}
        title="E-Mail für die Buchhaltung"
        description="Für Rechnungsthemen, damit Rechnungen direkt bei der richtigen Stelle ankommen."
        status={status("billing")}
        focused={focusArea === "billing"}
      >
        <div className="max-w-lg">
          <TextField id="docs-billing" label="E-Mail" type="email" value={record.billingEmail} onChange={(v) => patch("billingEmail", v)} disabled={disabled} />
        </div>
      </Area>

      <Area
        areaKey="contacts"
        number={6}
        title="Ansprechpartner"
        description="Wer bei Ihnen für das Projekt zuständig ist: Name, Funktion, E-Mail und Telefon."
        status={status("contacts")}
        focused={focusArea === "contacts"}
      >
        {record.customerContacts.slice(0, contactSlots).map((contact, index) => (
          <div key={index} className="grid gap-3 rounded-[12px] border border-sbkm-ink-200 p-3 sm:grid-cols-2">
            <p className={cn(cpEyebrow, "sm:col-span-2")}>Ansprechpartner {index + 1}</p>
            <TextField id={`docs-contact-name-${index}`} label="Name" value={contact.name} onChange={(v) => patchContact(index, "name", v)} disabled={disabled} />
            <TextField id={`docs-contact-role-${index}`} label="Funktion" value={contact.role} onChange={(v) => patchContact(index, "role", v)} placeholder="z. B. Geschäftsführung" disabled={disabled} />
            <TextField id={`docs-contact-email-${index}`} label="E-Mail" type="email" value={contact.email} onChange={(v) => patchContact(index, "email", v)} disabled={disabled} />
            <TextField id={`docs-contact-phone-${index}`} label="Telefon" value={contact.phone} onChange={(v) => patchContact(index, "phone", v)} disabled={disabled} />
          </div>
        ))}
        {!isPlatformAdmin && contactSlots < DT_ONBOARDING_MAX_CUSTOMER_CONTACTS ? (
          <button type="button" onClick={() => setContactSlots((n) => n + 1)} disabled={pending} className={cn(cpButtonSecondary, "w-fit")}>
            <Plus className="size-4" aria-hidden />
            Weiteren Ansprechpartner
          </button>
        ) : null}
      </Area>

      <Area
        areaKey="info"
        number={7}
        title="Weitere Informationen"
        description="Optional: Hinweise, weitere Zugänge oder Wünsche."
        status={status("info")}
        focused={focusArea === "info"}
      >
        <label htmlFor="docs-info" className="sr-only">
          Weitere Informationen
        </label>
        <textarea
          id="docs-info"
          value={record.additionalInfo}
          onChange={(event) => patch("additionalInfo", event.target.value)}
          disabled={disabled}
          rows={5}
          maxLength={DT_ONBOARDING_ADDITIONAL_INFO_MAX}
          className={cn(fieldClass, "h-auto min-h-32 resize-y py-2.5 leading-relaxed")}
        />
      </Area>

      {isPlatformAdmin ? null : (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-[14px] border border-sbkm-ink-200 bg-white/95 p-3 shadow-sm backdrop-blur">
          <button type="button" onClick={save} disabled={pending || (!dirty && !accessTaskOpen)} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            Speichern
          </button>
          <div aria-live="polite" className="min-w-0 text-sm">
            {feedback?.tone === "success" ? (
              <p className="flex items-center gap-1.5 font-semibold text-[#0F7A57]">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                {feedback.text}
              </p>
            ) : dirty ? (
              <p className={cpMuted}>Ungespeicherte Änderungen</p>
            ) : null}
          </div>
          {feedback?.tone === "error" ? (
            <p className="w-full rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
              {feedback.text}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Area({
  areaKey,
  number,
  title,
  description,
  status,
  focused,
  children,
}: {
  areaKey: DocsAreaKey;
  number: number;
  title: string;
  description?: string;
  status: DocsAreaStatus;
  focused: boolean;
  children: ReactNode;
}) {
  const headingId = `${docsAreaAnchor(areaKey)}-title`;
  return (
    <section
      id={docsAreaAnchor(areaKey)}
      aria-labelledby={headingId}
      className={cn(cpCard, cpCardPadding, "grid scroll-mt-4 gap-4", focused && "ring-2 ring-sbkm-navy")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-sbkm-navy text-sm font-bold text-white">
            {number}
          </span>
          <div className="min-w-0">
            <h3 id={headingId} className="text-base font-bold leading-8">
              {title}
            </h3>
            {description ? <p className={cn("text-sm", cpMuted)}>{description}</p> : null}
          </div>
        </div>
        <span className={cn(cpPill, "shrink-0", STATUS_TONE[status])}>{DOCS_AREA_STATUS_LABELS[status]}</span>
      </div>
      {children}
    </section>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  disabled,
  type = "text",
  placeholder,
  inputMode,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  type?: "text" | "email" | "url";
  placeholder?: string;
  inputMode?: "numeric";
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete="off"
        className={fieldClass}
      />
    </div>
  );
}

/** The Onboarding page's SecretField (show/hide, copy); read-only in the admin preview. */
function SecretInput({
  id,
  label,
  value,
  onChange,
  readOnly,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {/* SecretField takes no className: match the other fields from here (height, radius, border). */}
      <div className={secretFieldClass}>
        <SecretField id={id} value={value} onChange={readOnly ? undefined : onChange} readOnly={readOnly} disabled={disabled} />
      </div>
    </div>
  );
}
