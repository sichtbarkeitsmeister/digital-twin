"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ClipboardList, ExternalLink, Loader2 } from "lucide-react";

import {
  loadOnboardingAction,
  saveOnboardingAction,
} from "@/app/dashboard/onboarding/actions";
import { OnboardingFilesPanel } from "@/app/dashboard/onboarding/_components/onboarding-files-panel";
import { SecretField } from "@/app/dashboard/onboarding/_components/secret-field";
import { OrganisationSwitcher } from "@/app/dashboard/_components/organisation-switcher";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DT_ONBOARDING_ADDITIONAL_INFO_MAX,
  DT_ONBOARDING_MAX_COMPETITORS,
  DT_ONBOARDING_MAX_CUSTOMER_CONTACTS,
  DT_ONBOARDING_PASSFLOW_FALLBACK,
  DT_ONBOARDING_PASSFLOW_INTRO,
  DT_ONBOARDING_PASSFLOW_STEPS,
  DT_ONBOARDING_PASSFLOW_TITLE,
  DT_ONBOARDING_PASSFLOW_URL,
  DT_ONBOARDING_IT_CONTACT_DELEGATE,
  DT_ONBOARDING_IT_CONTACT_HINT,
  DT_ONBOARDING_IT_CONTACT_INTRO,
  DT_ONBOARDING_IT_CONTACT_SELF,
  DT_ONBOARDING_MEDIA_INTRO,
  DT_ONBOARDING_MEDIA_ITEMS,
  DT_ONBOARDING_SMTP_PROTOCOLS,
  EMPTY_IT_CONTACT,
  EMPTY_ONBOARDING_RECORD,
  type DtOnboardingCustomerContact,
  type DtOnboardingItContact,
  type DtOnboardingRecord,
} from "@/lib/dt/onboarding/copy";
import {
  onboardingChecklist,
  onboardingFilledCount,
} from "@/lib/dt/onboarding/normalize";

function formatUpdatedAt(value: string | null) {
  if (!value) return null;
  try {
    return new Date(value).toLocaleString("de-DE", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

export function OnboardingForm(props: {
  organisationId: string | null;
  organisations: Array<{ id: string; name: string; slug?: string | null }>;
  /** Kundenbereich task from `?task=`, passed on to the upload. */
  taskId?: string | null;
}) {
  const organisationId = props.organisationId;
  const [isPending, startTransition] = useTransition();
  const [record, setRecord] = useState<DtOnboardingRecord>(EMPTY_ONBOARDING_RECORD);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(organisationId));
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [fileCount, setFileCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!organisationId) {
      setRecord(EMPTY_ONBOARDING_RECORD);
      setUpdatedAt(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    setStatus(null);
    void (async () => {
      const res = await loadOnboardingAction({ organisationId });
      if (cancelled) return;
      if (!res.ok || !res.data) {
        setError(res.message);
        setLoading(false);
        return;
      }
      setRecord(res.data.record);
      setUpdatedAt(res.data.updatedAt);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [organisationId]);

  const checklist = useMemo(
    () => onboardingChecklist(record, fileCount),
    [record, fileCount],
  );
  const counts = useMemo(() => onboardingFilledCount(checklist), [checklist]);

  function patch<K extends keyof DtOnboardingRecord>(key: K, value: DtOnboardingRecord[K]) {
    setRecord((prev) => ({ ...prev, [key]: value }));
  }

  function patchItContact(key: keyof DtOnboardingItContact, value: string) {
    patch("itContact", { ...record.itContact, [key]: value });
  }

  function patchContact(
    index: number,
    key: keyof DtOnboardingCustomerContact,
    value: string,
  ) {
    const next = record.customerContacts.map((contact, i) =>
      i === index ? { ...contact, [key]: value } : contact,
    );
    patch("customerContacts", next);
  }

  function persist() {
    if (!organisationId) {
      setError("Bitte zuerst eine Organisation wählen.");
      return;
    }
    setError(null);
    setStatus(null);
    startTransition(async () => {
      setStatus("Speichere Onboarding…");
      const res = await saveOnboardingAction({
        organisationId,
        record,
      });
      setStatus(null);
      if (!res.ok || !res.data) {
        setError(res.message);
        return;
      }
      setRecord(res.data.record);
      setUpdatedAt(res.data.updatedAt);
      setStatus(res.message);
    });
  }

  const disabled = !organisationId || loading;

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-primary">Onboarding</h1>
        <p className="max-w-2xl text-sm text-secondary">
          Zugangsdaten, Bildmaterial und Ansprechpartner — alles über den DigitalTwin-Zugang.
          Bitte die Felder ausfüllen. Hochgeladene Bilder erscheinen unter „Bilder und Videos“.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ClipboardList className="size-4" aria-hidden />
            Organisation
          </CardTitle>
          <CardDescription>
            Eine Onboarding-Akte pro Organisation. Mitglieder und das Agentur-Team sehen dieselben
            Daten.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <div className="grid max-w-md gap-2">
            <Label>Organisation</Label>
            <OrganisationSwitcher
              organisations={props.organisations}
              selectedOrganisationId={organisationId}
              orgPath="/dashboard/onboarding"
            />
          </div>
          {!organisationId ? (
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Bitte oben eine Organisation wählen.
            </p>
          ) : loading ? (
            <p className="text-xs text-secondary">Lade Onboarding…</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Badge variant={counts.filled === counts.total ? "default" : "secondary"}>
                {counts.filled}/{counts.total} Bereiche ausgefüllt
              </Badge>
              {fileCount > 0 ? (
                <Badge variant="outline">{fileCount} Datei{fileCount === 1 ? "" : "en"}</Badge>
              ) : null}
              {updatedAt ? (
                <Badge variant="outline">Zuletzt {formatUpdatedAt(updatedAt)}</Badge>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">1. Bilder und Videos</CardTitle>
          <CardDescription>
            Hier liegen alle Dateien, die für diese Organisation hochgeladen wurden. Zum Öffnen
            eine Datei anklicken.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-sm font-medium text-primary">{DT_ONBOARDING_MEDIA_INTRO}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">
            {DT_ONBOARDING_MEDIA_ITEMS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <OnboardingFilesPanel
            organisationId={organisationId}
            onCountChange={setFileCount}
            taskId={props.taskId}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">2. Hoster und E-Mail-Versand (SMTP)</CardTitle>
          <CardDescription>{DT_ONBOARDING_IT_CONTACT_INTRO}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">Weg für Hoster- und SMTP-Daten</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-sbkm-navy/10 p-3 text-sm dark:border-white/10">
              <input
                type="radio"
                name="hoster-smtp-path"
                className="mt-1"
                checked={!record.accessViaIt}
                onChange={() => patch("accessViaIt", false)}
                disabled={disabled}
              />
              <span>
                <span className="font-medium text-primary">{DT_ONBOARDING_IT_CONTACT_SELF}</span>
                <span className="mt-1 block text-xs text-secondary">
                  Login für den Webspace und den E-Mail-Postausgangsserver.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-sbkm-navy/10 p-3 text-sm dark:border-white/10">
              <input
                type="radio"
                name="hoster-smtp-path"
                className="mt-1"
                checked={record.accessViaIt}
                onChange={() => patch("accessViaIt", true)}
                disabled={disabled}
              />
              <span>
                <span className="font-medium text-primary">{DT_ONBOARDING_IT_CONTACT_DELEGATE}</span>
                <span className="mt-1 block text-xs text-secondary">
                  Wir fragen Hoster und SMTP bei der IT selbst nach.
                </span>
              </span>
            </label>
          </fieldset>

          {record.accessViaIt ? (
            <div className="grid gap-4">
              <p className="text-sm text-secondary">{DT_ONBOARDING_IT_CONTACT_HINT}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="it-name">Name</Label>
                  <Input
                    id="it-name"
                    value={record.itContact?.name ?? EMPTY_IT_CONTACT.name}
                    onChange={(e) => patchItContact("name", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="it-company">Firma</Label>
                  <Input
                    id="it-company"
                    value={record.itContact?.company ?? ""}
                    onChange={(e) => patchItContact("company", e.target.value)}
                    placeholder="optional, z. B. IT-Dienstleister"
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="it-email">E-Mail</Label>
                  <Input
                    id="it-email"
                    type="email"
                    value={record.itContact?.email ?? ""}
                    onChange={(e) => patchItContact("email", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="it-phone">Telefon</Label>
                  <Input
                    id="it-phone"
                    value={record.itContact?.phone ?? ""}
                    onChange={(e) => patchItContact("phone", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-6">
              <div className="grid gap-4">
                <p className="text-sm font-medium text-primary">Zugangsdaten zum Hoster</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="hoster-user">User</Label>
                    <Input
                      id="hoster-user"
                      value={record.hosterUser}
                      onChange={(e) => patch("hosterUser", e.target.value)}
                      disabled={disabled}
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="hoster-pass">Pass</Label>
                    <SecretField
                      id="hoster-pass"
                      value={record.hosterPassword}
                      onChange={(v) => patch("hosterPassword", v)}
                      disabled={disabled}
                    />
                  </div>
                </div>
              </div>
              <div className="grid gap-4">
                <p className="text-sm font-medium text-primary">SMTP-Zugang E-Mail</p>
                <p className="text-sm text-secondary">
                  Für das Kontaktformular auf der Webseite. Zugangsdaten vom
                  E-Mail-Postausgangsserver.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2 sm:col-span-2">
                    <Label htmlFor="smtp-host">Mailserver</Label>
                    <Input
                      id="smtp-host"
                      value={record.smtpHost}
                      onChange={(e) => patch("smtpHost", e.target.value)}
                      placeholder="z. B. mail.beispiel.de"
                      disabled={disabled}
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-port">SMTP Auth Port</Label>
                    <Input
                      id="smtp-port"
                      value={record.smtpPort}
                      onChange={(e) => patch("smtpPort", e.target.value)}
                      placeholder="Beispiel: 587"
                      disabled={disabled}
                      inputMode="numeric"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-protocol">SMTP Auth Protokoll</Label>
                    <select
                      id="smtp-protocol"
                      value={record.smtpProtocol}
                      onChange={(e) => patch("smtpProtocol", e.target.value)}
                      disabled={disabled}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    >
                      {DT_ONBOARDING_SMTP_PROTOCOLS.map((protocol) => (
                        <option key={protocol} value={protocol}>
                          {protocol}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-secondary">Beispiel: TLS</p>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-user">Username / E-Mail</Label>
                    <Input
                      id="smtp-user"
                      value={record.smtpUsername}
                      onChange={(e) => patch("smtpUsername", e.target.value)}
                      disabled={disabled}
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-pass">Passwort</Label>
                    <SecretField
                      id="smtp-pass"
                      value={record.smtpPassword}
                      onChange={(v) => patch("smtpPassword", v)}
                      disabled={disabled}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">3. Zugang zum CMS-System der Webseite</CardTitle>
          <CardDescription>
            Wir benötigen außerdem den Zugang zum Content Management System (CMS) der Webseite.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="cms-url">Anmeldelink</Label>
            <Input
              id="cms-url"
              value={record.cmsLoginUrl}
              onChange={(e) => patch("cmsLoginUrl", e.target.value)}
              placeholder="https://beispiel.de/wp-admin"
              disabled={disabled}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="cms-user">User</Label>
              <Input
                id="cms-user"
                value={record.cmsUser}
                onChange={(e) => patch("cmsUser", e.target.value)}
                disabled={disabled}
                autoComplete="off"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="cms-pass">Pass</Label>
              <SecretField
                id="cms-pass"
                value={record.cmsPassword}
                onChange={(v) => patch("cmsPassword", v)}
                disabled={disabled}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Notlösung</Badge>
            <CardTitle className="text-base">{DT_ONBOARDING_PASSFLOW_TITLE}</CardTitle>
          </div>
          <CardDescription>{DT_ONBOARDING_PASSFLOW_INTRO}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-primary">
            {DT_ONBOARDING_PASSFLOW_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="grid gap-2">
            <Label htmlFor="passflow-url">Passflow-Link</Label>
            <Input
              id="passflow-url"
              type="url"
              value={record.passflowUrl}
              onChange={(e) => patch("passflowUrl", e.target.value)}
              placeholder="https://passflow.de/…"
              disabled={disabled}
              autoComplete="off"
            />
          </div>
          <Button asChild variant="outline" className="w-fit">
            <a
              href={DT_ONBOARDING_PASSFLOW_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Passflow öffnen
              <ExternalLink className="size-4" aria-hidden />
            </a>
          </Button>
          <p className="text-xs text-secondary">{DT_ONBOARDING_PASSFLOW_FALLBACK}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">4. Mitbewerber</CardTitle>
          <CardDescription>
            Bis zu 5 Mitbewerber für den Vergleich.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {Array.from({ length: DT_ONBOARDING_MAX_COMPETITORS }, (_, index) => (
            <div key={index} className="grid gap-2">
              <Label htmlFor={`competitor-${index}`}>Mitbewerber {index + 1}</Label>
              <Input
                id={`competitor-${index}`}
                value={record.competitors[index] ?? ""}
                onChange={(e) => {
                  const next = [...record.competitors];
                  next[index] = e.target.value;
                  patch("competitors", next);
                }}
                disabled={disabled}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">5. E-Mail für die Buchhaltung</CardTitle>
          <CardDescription>
            E-Mail-Adresse für Rechnungsthemen, um die Kommunikation mit der Buchhaltung zu
            vereinfachen.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid max-w-lg gap-2">
            <Label htmlFor="billing-email">E-Mail</Label>
            <Input
              id="billing-email"
              type="email"
              value={record.billingEmail}
              onChange={(e) => patch("billingEmail", e.target.value)}
              disabled={disabled}
              autoComplete="off"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">6. Direkte Ansprechpartner im Projekt</CardTitle>
          <CardDescription>
            Kontakte auf Kundenseite für das Projekt: Name, Funktion, E-Mail und Telefon.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {Array.from({ length: DT_ONBOARDING_MAX_CUSTOMER_CONTACTS }, (_, index) => {
            const contact = record.customerContacts[index] ?? {
              name: "",
              role: "",
              email: "",
              phone: "",
            };
            return (
              <div
                key={index}
                className="grid gap-3 rounded-xl border border-sbkm-navy/10 p-3 dark:border-white/10 sm:grid-cols-2"
              >
                <p className="text-xs font-semibold text-secondary sm:col-span-2">
                  Ansprechpartner {index + 1}
                </p>
                <div className="grid gap-2">
                  <Label htmlFor={`contact-name-${index}`}>Name</Label>
                  <Input
                    id={`contact-name-${index}`}
                    value={contact.name}
                    onChange={(e) => patchContact(index, "name", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={`contact-role-${index}`}>Funktion</Label>
                  <Input
                    id={`contact-role-${index}`}
                    value={contact.role}
                    onChange={(e) => patchContact(index, "role", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                    placeholder="z. B. Geschäftsführung"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={`contact-email-${index}`}>E-Mail</Label>
                  <Input
                    id={`contact-email-${index}`}
                    type="email"
                    value={contact.email}
                    onChange={(e) => patchContact(index, "email", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={`contact-phone-${index}`}>Telefon</Label>
                  <Input
                    id={`contact-phone-${index}`}
                    value={contact.phone}
                    onChange={(e) => patchContact(index, "phone", e.target.value)}
                    disabled={disabled}
                    autoComplete="off"
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">7. Weitere Informationen</CardTitle>
          <CardDescription>
            Optionale Hinweise, Zugänge oder Wünsche.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2">
            <Label htmlFor="additional-info">Weitere Informationen</Label>
            <Textarea
              id="additional-info"
              value={record.additionalInfo}
              onChange={(e) => patch("additionalInfo", e.target.value)}
              disabled={disabled}
              rows={6}
              maxLength={DT_ONBOARDING_ADDITIONAL_INFO_MAX}
              placeholder="Optional"
            />
          </div>
        </CardContent>
      </Card>

      {error ? (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}
      {status ? <p className="text-sm text-secondary">{status}</p> : null}

      <div className="flex flex-wrap items-center gap-2 pb-8">
        <Button
          type="button"
          disabled={isPending || loading || !organisationId}
          onClick={() => persist()}
        >
          {isPending ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Speichere…
            </>
          ) : (
            "Onboarding speichern"
          )}
        </Button>
      </div>
    </div>
  );
}
