import Link from "next/link";
import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { fecha } from "@/components/ui";
import { marcarVista, marcarTodasVistas } from "./acciones";

export default async function Notificaciones() {
  const org = await orgActual();
  if (!org) redirect("/login");

  const filas = await withOrg(
    org,
    (c) =>
      c.query(
        `SELECT a.id, a.descripcion, a.revisada, a.creada_en, k.id AS competidor_id, k.nombre AS empresa
         FROM saas_alertas a
         JOIN saas_fuentes f ON f.id = a.fuente_id
         JOIN saas_competidores k ON k.id = f.competidor_id
         ORDER BY a.creada_en DESC
         LIMIT 200`
      )
  ).then((r) => r.rows as { id: string; descripcion: string; revisada: boolean; creada_en: Date; competidor_id: string; empresa: string }[]);

  const sinVer = filas.filter((a) => !a.revisada).length;

  return (
    <>
      <div className="cabecera-lista">
        <h2 className="titulo-seccion" style={{ margin: 0 }}>
          Notificaciones <span className="tenue pequeno">· {sinVer ? `${sinVer} sin ver` : "al día"}</span>
        </h2>
        {sinVer > 0 && (
          <form action={marcarTodasVistas}>
            <button className="boton">Marcar todas como vistas</button>
          </form>
        )}
      </div>

      {filas.length === 0 ? (
        <div className="tarjeta vacio">
          Aún no hay avisos. En cuanto Captia detecte un cambio en alguna empresa que sigues, aparecerá aquí.
        </div>
      ) : (
        <ul className="actividad" style={{ display: "grid", gap: 0 }}>
          {filas.map((a) => (
            <li key={a.id} style={{ opacity: a.revisada ? 0.6 : 1 }}>
              {!a.revisada && <span className="chip cambio" style={{ marginRight: 8 }}>● nuevo</span>}
              <Link href={`/dashboard/${a.competidor_id}`}><b>{a.empresa}</b></Link>
              <span>{a.descripcion}</span>
              <small className="tenue">{fecha(a.creada_en)}</small>
              {!a.revisada && (
                <form action={marcarVista} style={{ display: "inline" }}>
                  <input type="hidden" name="alerta" value={a.id} />
                  <button className="ver" style={{ background: "none", border: "none", cursor: "pointer" }}>Marcar como vista</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
