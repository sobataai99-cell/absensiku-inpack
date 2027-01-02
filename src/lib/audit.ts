import { db } from "@/db";
import { auditLogs } from "@/db/schema";

export type Actor = { id: string; name: string; role: string };

/** Audit log (Standar Pembalikan): siapa, kapan, alasan, nilai lama → baru. */
export async function logAudit(
  actor: Actor,
  e: {
    action: string;
    entity: string;
    entityId?: string | null;
    employeeId?: string | null;
    date?: string | null;
    reason: string;
    beforeText: string;
    afterText: string;
  },
): Promise<void> {
  if (!db) return;
  await db.insert(auditLogs).values({
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    employeeId: e.employeeId ?? null,
    date: e.date ?? null,
    reason: e.reason,
    beforeText: e.beforeText,
    afterText: e.afterText,
  });
}
