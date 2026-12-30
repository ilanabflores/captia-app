import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "@/lib/db";
import { limitar } from "@/lib/rate-limit";

const credencialesSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 7 },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      async authorize(raw) {
        const parsed = credencialesSchema.safeParse(raw);
        if (!parsed.success) return null;
        const email = parsed.data.email.toLowerCase();
        if (!limitar(`login:${email}`, 10)) return null;

        const { rows } = await pool.query(
          "SELECT id, organizacion_id, email, nombre, password_hash FROM saas_usuarios WHERE email = $1",
          [email]
        );
        const u = rows[0];
        // Comparación siempre, para no revelar si el email existe por el tiempo de respuesta
        const hash = u?.password_hash ?? "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin";
        const ok = await bcrypt.compare(parsed.data.password, hash);
        if (!u || !ok) return null;
        return { id: u.id, email: u.email, name: u.nombre, orgId: u.organizacion_id } as never;
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.orgId = (user as unknown as { orgId: string }).orgId;
      }
      return token;
    },
    session({ session, token }) {
      (session as unknown as { orgId: string }).orgId = token.orgId as string;
      return session;
    },
  },
});

/** Devuelve el orgId de la sesión actual o null si no hay sesión. */
export async function orgActual(): Promise<string | null> {
  const s = await auth();
  return (s as unknown as { orgId?: string } | null)?.orgId ?? null;
}
