import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";

type UserRow = {
  id: string;
  name: string;
  email: string;
  created_at: string | Date;
  documents: number;
  conversations: number;
  last_active: string | Date | null;
  signed_in: boolean;
};

/** Every registered user, with activity and how much data they own. Most recently active first. */
export async function GET() {
  if (!await isAdminRequest()) return adminRequiredResponse();

  const result = await db.execute(sql`
    SELECT u.id, u.name, u.email, u.created_at,
           (SELECT count(*) FROM documents d WHERE d.user_id = u.id)::int AS documents,
           (SELECT count(*) FROM conversations c WHERE c.user_id = u.id)::int AS conversations,
           (SELECT max(s.updated_at) FROM session s WHERE s.user_id = u.id) AS last_active,
           EXISTS (SELECT 1 FROM session s WHERE s.user_id = u.id AND s.expires_at > now()) AS signed_in
    FROM "user" u
    ORDER BY last_active DESC NULLS LAST, u.created_at DESC
  `);

  const users = (result.rows as UserRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: new Date(row.created_at).toISOString(),
    documents: row.documents,
    conversations: row.conversations,
    lastActive: row.last_active ? new Date(row.last_active).toISOString() : null,
    signedIn: row.signed_in,
  }));
  return Response.json({ users }, { headers: { "Cache-Control": "private, no-store" } });
}
