"use client";
import { useActionState } from "react";
import { nuevoWebhook } from "../acciones";

const EVENTOS = [["RUN.SUCCEEDED", "Terminó bien"], ["RUN.FAILED", "Falló"], ["RUN.ABORTED", "Se detuvo"]];

export function FormWebhook({ actors }: { actors: { slug: string; nombre: string }[] }) {
  const [estado, accion, pendiente] = useActionState(nuevoWebhook, {} as { secreto?: string; error?: string });
  return (
    <form action={accion} style={{ display: "grid", gap: 12, maxWidth: 560 }}>
      <input name="url" type="url" required placeholder="https://tu-servidor.com/captia" />
      <fieldset style={{ border: 0, padding: 0, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {EVENTOS.map(([v, t]) => <label key={v}><input type="checkbox" name="evento" value={v} defaultChecked={v !== "RUN.ABORTED"} /> {t}</label>)}
      </fieldset>
      <select name="actor" defaultValue=""><option value="">Todos los Actors</option>{actors.map((a) => <option key={a.slug} value={a.slug}>{a.nombre}</option>)}</select>
      <div><button className="boton primario" disabled={pendiente}>Crear webhook</button></div>
      {estado.error && <p className="error-msg">{estado.error}</p>}
      {estado.secreto && (
        <div className="tarjeta">
          <p style={{ margin: "0 0 6px" }}><b>Guarda este secreto ahora: no se vuelve a mostrar.</b> Sirve para comprobar la firma de cada envío.</p>
          <code style={{ wordBreak: "break-all" }}>{estado.secreto}</code>
        </div>
      )}
    </form>
  );
}
