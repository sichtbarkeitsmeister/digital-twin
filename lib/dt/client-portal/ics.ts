/**
 * A minimal iCalendar (RFC 5545) file for one appointment, written by hand: "In Kalender
 * eintragen" on the Termine card. Pure, covered by scripts/test-client-portal-events.ts.
 *
 * - CRLF line endings, lines folded at 75 octets (UTF-8 aware, never inside a character).
 * - TEXT values escape backslash, semicolon, comma and line breaks.
 * - All times in UTC ("…Z"), so every calendar app shows them in its own time zone.
 */

export type IcsEvent = {
  /** Globally unique and stable per appointment, e.g. "<uuid>@example.com". */
  uid: string;
  /** When this file was made. */
  dtstamp: Date;
  start: Date;
  end: Date;
  summary: string;
  description?: string | null;
  location?: string | null;
  /** Link back, e.g. to the Kundenbereich. */
  url?: string | null;
};

export const ICS_PRODID = "-//Sichtbarkeitsmeister//Kundenbereich//DE";

const MAX_LINE_OCTETS = 75;

/** Escapes a TEXT value: `\` → `\\`, `;` → `\;`, `,` → `\,`, line breaks → `\n`. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** "20261217T090000Z" */
export function formatIcsUtc(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new Error("Ungültige Zeit für die Kalenderdatei.");
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

const encoder = new TextEncoder();

/**
 * Folds one content line: at most 75 octets per physical line; continuation lines start with a
 * space (which counts towards their 75). Splits between characters only, never inside one.
 */
export function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) return line;
  const parts: string[] = [];
  let current = "";
  let currentOctets = 0;
  let limit = MAX_LINE_OCTETS;
  for (const char of line) {
    const octets = encoder.encode(char).length;
    if (currentOctets + octets > limit) {
      parts.push(current);
      current = "";
      currentOctets = 0;
      limit = MAX_LINE_OCTETS - 1;
    }
    current += char;
    currentOctets += octets;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** Reverses the folding (for tests and debugging). */
export function unfoldIcs(text: string): string {
  return text.replace(/\r\n[ \t]/g, "");
}

/** The whole file: VCALENDAR with one VEVENT, CRLF line endings, ending with CRLF. */
export function buildIcsCalendar(event: IcsEvent): string {
  if (event.end.getTime() <= event.start.getTime()) {
    throw new Error("Das Ende des Termins muss nach dem Beginn liegen.");
  }
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${ICS_PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(event.uid)}`,
    `DTSTAMP:${formatIcsUtc(event.dtstamp)}`,
    `DTSTART:${formatIcsUtc(event.start)}`,
    `DTEND:${formatIcsUtc(event.end)}`,
    `SUMMARY:${escapeIcsText(event.summary.trim())}`,
  ];
  const description = event.description?.trim();
  if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  const location = event.location?.trim();
  if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
  // URI value: no TEXT escaping; line breaks would end the property, so they are dropped.
  const url = event.url?.replace(/[\r\n]/g, "").trim();
  if (url) lines.push(`URL:${url}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/** "termin-2026-12-17.ics" for the local day "2026-12-17"; "termin.ics" without a valid day. */
export function icsFileName(day: string | null | undefined, prefix = "termin"): string {
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${prefix}-${day}.ics` : `${prefix}.ics`;
}
