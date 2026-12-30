// Aviso por email de los cambios detectados. Opcional: sin SMTP_HOST no se envía nada.
import nodemailer from "nodemailer";
import { pool } from "../src/lib/db";
import { cfg } from "./config";

export type Aviso = { competidorId: string; descripcion: string };

export async function avisarPorEmail(orgId: string, avisos: Aviso[], nombres: Map<string, string>) {
  const s = cfg.smtp;
  if (!s.host || !avisos.length) return;
  const { rows } = await pool.query("SELECT email FROM saas_usuarios WHERE organizacion_id = $1", [orgId]);
  if (!rows.length) return;

  const lineas = avisos.map((a) => `• ${nombres.get(a.competidorId) ?? "Competidor"}: ${a.descripcion}`);
  const url = process.env.AUTH_URL;
  const transporte = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465,
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
  });
  // Un correo por persona: no se exponen las direcciones del resto del equipo
  for (const { email } of rows) {
    try {
      await transporte.sendMail({
        from: s.from || s.user,
        to: email,
        subject: avisos.length === 1 ? "Captia: un cambio en tus competidores" : `Captia: ${avisos.length} cambios en tus competidores`,
        text: `Esto ha cambiado desde la última revisión:\n\n${lineas.join("\n")}\n${url ? `\nMíralo en Captia: ${url.replace(/\/$/, "")}/dashboard\n` : ""}`,
      });
    } catch (e) {
      // Un fallo de correo no debe parar el scraper: la alerta ya está guardada en el dashboard
      console.error("[worker] no se pudo enviar el aviso por email:", (e as Error).message);
    }
  }
}
