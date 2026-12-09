"use server";

/**
 * Kundenbereich "Von Ihnen benötigt": the client reports a task; platform admins manage tasks.
 * Every admin action checks `isPlatformAdmin` here on the server (RLS checks it again).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import {
  addTemplatesResultMessage,
  CLIENT_TASKS_TABLE,
  clientTaskErrorMessage,
  clientTaskInputSchema,
  clientTaskReopenPatch,
  clientTaskRowFromInput,
  clientTaskRowFromTemplate,
  isMissingReopenedAtColumn,
  moveClientTask,
  nextClientTaskPosition,
  reopenNoteSchema,
  splitTemplatesToAdd,
  type ClientTaskInput,
} from "@/lib/dt/client-portal/tasks";
import {
  CLIENT_TASK_ADMIN_REPORT_MESSAGE,
  loadClientTasks,
  loadClientTaskTemplates,
  reportClientTask,
} from "@/lib/dt/client-portal/tasks-store";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

export type ClientTaskActionResult = { ok: true; message: string } | { ok: false; message: string };

const uuid = z.string().uuid();

function done(message: string): ClientTaskActionResult {
  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/** "Als erledigt melden" (and the target button of kind "none"). */
export async function reportClientTaskAction(input: {
  organisationId: string;
  taskId: string;
}): Promise<ClientTaskActionResult & { alreadyReported?: boolean }> {
  const organisationId = uuid.safeParse(input.organisationId);
  const taskId = uuid.safeParse(input.taskId);
  if (!organisationId.success || !taskId.success) return { ok: false, message: "Ungültige Aufgabe." };

  const auth = await requireAuthUser();
  if (!auth.ok) return { ok: false, message: "Bitte erneut anmelden." };

  const access = await requireClientPortalAccess(auth.supabase, auth.userId, organisationId.data);
  if (!access.ok) return { ok: false, message: access.message };
  // Admins only preview the Kundenbereich; reporting would mail the project lead.
  if (access.isPlatformAdmin) return { ok: false, message: CLIENT_TASK_ADMIN_REPORT_MESSAGE };

  const result = await reportClientTask(auth.supabase, {
    userId: auth.userId,
    organisationId: organisationId.data,
    taskId: taskId.data,
    via: "button",
  });
  if (!result.ok) return { ok: false, message: result.message };

  revalidatePath(CLIENT_PORTAL_PATH);
  if (!result.changed) {
    return {
      ok: true,
      alreadyReported: true,
      message: result.status === "done" ? "Diese Aufgabe ist schon erledigt." : "Diese Aufgabe ist schon gemeldet.",
    };
  }
  return { ok: true, message: "Gemeldet. Ihr Team prüft es." };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

async function requireAdmin(organisationIdRaw: string) {
  const organisationId = uuid.safeParse(organisationIdRaw);
  if (!organisationId.success) return { ok: false as const, message: "Ungültige Organisation." };
  const auth = await requireAuthUser();
  if (!auth.ok) return { ok: false as const, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false as const, message: "Nur Plattform-Admins dürfen Aufgaben bearbeiten." };
  }
  return { ok: true as const, supabase: auth.supabase, userId: auth.userId, organisationId: organisationId.data };
}

type AdminGate = Extract<Awaited<ReturnType<typeof requireAdmin>>, { ok: true }>;

async function loadOrgTasks(gate: AdminGate) {
  const { tasks, error } = await loadClientTasks(gate.supabase, gate.organisationId);
  if (error) return { ok: false as const, message: error.message };
  return { ok: true as const, tasks };
}

/** Updates one task of this organisation; fails when it does not exist (any more). */
async function updateTask(
  gate: AdminGate,
  taskIdRaw: string,
  patch: Record<string, unknown>,
  options?: { onlyStatus?: readonly string[] },
): Promise<{ ok: true } | { ok: false; message: string; error?: { code?: string; message: string } }> {
  const taskId = uuid.safeParse(taskIdRaw);
  if (!taskId.success) return { ok: false, message: "Ungültige Aufgabe." };
  let query = gate.supabase
    .from(CLIENT_TASKS_TABLE)
    .update(patch)
    .eq("id", taskId.data)
    .eq("organisation_id", gate.organisationId);
  if (options?.onlyStatus) query = query.in("status", [...options.onlyStatus]);
  const { data, error } = await query.select("id");
  if (error) return { ok: false, message: clientTaskErrorMessage(error), error };
  if (!data || data.length === 0) {
    return { ok: false, message: "Die Aufgabe wurde inzwischen geändert oder gelöscht. Bitte neu laden." };
  }
  return { ok: true };
}

/** "Ausgewählte hinzufügen": copies the chosen standard tasks to this organisation. */
export async function addClientTasksFromTemplatesAction(input: {
  organisationId: string;
  templateKeys: string[];
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const keys = z.array(z.string().min(1).max(60)).min(1).max(50).safeParse(input.templateKeys);
  if (!keys.success) return { ok: false, message: "Bitte mindestens eine Aufgabe auswählen." };

  const [templates, existing] = await Promise.all([
    loadClientTaskTemplates(gate.supabase, { activeOnly: true }),
    loadOrgTasks(gate),
  ]);
  if (templates.error) return { ok: false, message: templates.error.message };
  if (!existing.ok) return existing;

  const wanted = new Set(keys.data);
  const chosen = templates.templates.filter((template) => wanted.has(template.key));
  if (chosen.length === 0) return { ok: false, message: "Die gewählten Aufgaben gibt es nicht mehr." };

  // Not twice: keys the organisation already has open or reported are skipped.
  const { add, skipped } = splitTemplatesToAdd(chosen, existing.tasks);
  if (add.length === 0) return { ok: false, message: addTemplatesResultMessage(0, skipped) };

  const start = nextClientTaskPosition(existing.tasks);
  const rows = add.map((template, index) =>
    clientTaskRowFromTemplate(template, {
      organisationId: gate.organisationId,
      position: start + index,
      createdBy: gate.userId,
    }),
  );
  const { error } = await gate.supabase.from(CLIENT_TASKS_TABLE).insert(rows);
  if (error) return { ok: false, message: clientTaskErrorMessage(error) };
  return done(addTemplatesResultMessage(add.length, skipped));
}

/** "Eigene Aufgabe". */
export async function createClientTaskAction(input: {
  organisationId: string;
  task: ClientTaskInput;
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = clientTaskInputSchema.safeParse(input.task);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  const existing = await loadOrgTasks(gate);
  if (!existing.ok) return existing;

  const { error } = await gate.supabase.from(CLIENT_TASKS_TABLE).insert({
    ...clientTaskRowFromInput(parsed.data),
    organisation_id: gate.organisationId,
    position: nextClientTaskPosition(existing.tasks),
    created_by: gate.userId,
  });
  if (error) return { ok: false, message: clientTaskErrorMessage(error) };
  return done("Aufgabe angelegt.");
}

export async function updateClientTaskAction(input: {
  organisationId: string;
  taskId: string;
  task: ClientTaskInput;
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = clientTaskInputSchema.safeParse(input.task);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  const result = await updateTask(gate, input.taskId, clientTaskRowFromInput(parsed.data));
  if (!result.ok) return result;
  return done("Gespeichert.");
}

export async function deleteClientTaskAction(input: {
  organisationId: string;
  taskId: string;
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const taskId = uuid.safeParse(input.taskId);
  if (!taskId.success) return { ok: false, message: "Ungültige Aufgabe." };

  const { error } = await gate.supabase
    .from(CLIENT_TASKS_TABLE)
    .delete()
    .eq("id", taskId.data)
    .eq("organisation_id", gate.organisationId);
  if (error) return { ok: false, message: clientTaskErrorMessage(error) };
  return done("Aufgabe gelöscht.");
}

/** Up/down among the tasks the client sees. */
export async function moveClientTaskAction(input: {
  organisationId: string;
  taskId: string;
  direction: "up" | "down";
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  if (input.direction !== "up" && input.direction !== "down") return { ok: false, message: "Ungültige Richtung." };

  const existing = await loadOrgTasks(gate);
  if (!existing.ok) return existing;

  const updates = moveClientTask(existing.tasks, input.taskId, input.direction);
  if (updates.length === 0) return { ok: true, message: "Reihenfolge unverändert." };

  for (const update of updates) {
    const { error } = await gate.supabase
      .from(CLIENT_TASKS_TABLE)
      .update({ position: update.position })
      .eq("id", update.id)
      .eq("organisation_id", gate.organisationId);
    if (error) return { ok: false, message: clientTaskErrorMessage(error) };
  }
  return done("Reihenfolge gespeichert.");
}

/** "Bestätigen" (reported → done); also "Abhaken" for an open task the team got another way. */
export async function confirmClientTaskAction(input: {
  organisationId: string;
  taskId: string;
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;

  const result = await updateTask(
    gate,
    input.taskId,
    { status: "done", closed_at: new Date().toISOString(), closed_by: gate.userId },
    { onlyStatus: ["open", "reported"] },
  );
  if (!result.ok) return result;
  return done("Abgehakt.");
}

/** "Wieder öffnen" with a note the client sees under the task. */
export async function reopenClientTaskAction(input: {
  organisationId: string;
  taskId: string;
  note: string;
}): Promise<ClientTaskActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const note = reopenNoteSchema.safeParse(input.note);
  if (!note.success) return { ok: false, message: note.error.issues[0]?.message ?? "Ungültiger Hinweis." };

  const onlyStatus = { onlyStatus: ["reported", "done"] } as const;
  let result = await updateTask(gate, input.taskId, clientTaskReopenPatch(note.data), onlyStatus);
  if (!result.ok && isMissingReopenedAtColumn(result.error ?? null)) {
    // Second migration not run yet: reopen anyway; the age then still counts from creation.
    result = await updateTask(gate, input.taskId, clientTaskReopenPatch(note.data, { withReopenedAt: false }), onlyStatus);
  }
  if (!result.ok) return { ok: false, message: result.message };
  return done("Wieder geöffnet. Der Kunde sieht Ihren Hinweis.");
}
