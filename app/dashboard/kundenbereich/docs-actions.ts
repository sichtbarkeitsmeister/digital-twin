"use server";

/**
 * Kundenbereich › Unterlagen und Zugänge. Saving the form itself goes through the Onboarding
 * page's `saveOnboardingAction` (same encryption, same storage); this file only adds the task
 * handover: opened from an access task (`?tab=docs&task=`), a successful save reports that task
 * like "Als erledigt melden" (`reportClientTask`, e-mail to the project lead). Uploads report
 * upload tasks in /api/dt/onboarding/files.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { CLIENT_TASK_ADMIN_REPORT_MESSAGE, reportClientTask } from "@/lib/dt/client-portal/tasks-store";
import { requireAuthUser } from "@/lib/dt/db";

export type DocsTaskReportResult = { reported: true; title: string } | { reported: false; message: string | null };

const uuid = z.string().uuid();

/** Never throws: the save already succeeded, a failed report must not look like a failed save. */
export async function reportDocsAccessTaskAction(input: {
  organisationId: string;
  taskId: string;
}): Promise<DocsTaskReportResult> {
  const organisationId = uuid.safeParse(input.organisationId);
  const taskId = uuid.safeParse(input.taskId);
  if (!organisationId.success || !taskId.success) return { reported: false, message: null };

  try {
    const auth = await requireAuthUser();
    if (!auth.ok || !auth.userId) return { reported: false, message: null };
    const access = await requireClientPortalAccess(auth.supabase, auth.userId, organisationId.data);
    if (!access.ok) return { reported: false, message: null };
    // Admins only preview; reporting would mail the project lead as if the client acted.
    if (access.isPlatformAdmin) return { reported: false, message: CLIENT_TASK_ADMIN_REPORT_MESSAGE };

    const result = await reportClientTask(auth.supabase, {
      userId: auth.userId,
      organisationId: organisationId.data,
      taskId: taskId.data,
      via: "access",
      requireKind: "access",
    });
    if (!result.ok) return { reported: false, message: null };
    revalidatePath(CLIENT_PORTAL_PATH);
    return result.changed ? { reported: true, title: result.title } : { reported: false, message: null };
  } catch (err) {
    console.warn("[client-portal] docs task report failed:", err instanceof Error ? err.message : err);
    return { reported: false, message: null };
  }
}
