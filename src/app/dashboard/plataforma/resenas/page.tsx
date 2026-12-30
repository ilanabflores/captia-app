import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { Cabecera } from "../Cabecera";
import { FormResenas } from "./FormResenas";

export const dynamic = "force-dynamic";

export default async function Resenas() {
  if (!(await orgActual())) redirect("/login");
  const configurada = !!process.env.GOOGLE_PLACES_API_KEY;
  return (
    <>
      <Cabecera migas={[{ texto: "Reseñas de Google" }]} />
      <section className="hero compacto">
        <h1>Reseñas de Google</h1>
        <p>Valoración y reseñas de cualquier negocio, con la API oficial de Google Places.</p>
      </section>
      {!configurada && <p className="error-msg">El servidor no tiene configurada la clave de Google (<code>GOOGLE_PLACES_API_KEY</code>), así que las consultas no funcionarán hasta que se añada.</p>}
      <section className="tarjeta">
        <FormResenas />
      </section>
      <section className="tarjeta" style={{ marginTop: 16 }}>
        <h2>Qué tener en cuenta</h2>
        <ul className="tenue pequeno" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
          <li>Google devuelve como máximo <b>5 reseñas por negocio</b> (las más relevantes). Su valoración y el total sí son los reales.</li>
          <li>Las condiciones de Google no permiten guardar sus reseñas: se muestran en vivo y no se almacenan. Descarga el CSV mientras lo ves.</li>
          <li>Cada consulta cuesta dinero en tu cuenta de Google Cloud (las reseñas están en un nivel de precio alto). Límite: 30 consultas por hora y organización.</li>
          <li>Por API: <code>POST /api/v1/resenas</code> con <code>{`{"consulta":"Hola Coffee Madrid"}`}</code> o <code>{`{"placeId":"ChIJ…"}`}</code>.</li>
        </ul>
      </section>
    </>
  );
}
