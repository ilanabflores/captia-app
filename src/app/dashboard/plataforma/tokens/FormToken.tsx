"use client";
import { useActionState } from "react";
import { nuevoToken } from "../acciones";

export function FormToken() {
  const [estado, accion, pendiente] = useActionState(nuevoToken, {} as { token?: string });
  return (
    <form action={accion} style={{ display: "grid", gap: 10, maxWidth: 460 }}>
      <input name="nombre" placeholder="Nombre (p. ej. n8n, mi script)" required maxLength={60} />
      <div><button className="boton primario" disabled={pendiente}>Crear clave</button></div>
      {estado.token && (
        <div className="tarjeta">
          <p style={{ margin: "0 0 6px" }}><b>Copia la clave ahora: no se volverá a mostrar.</b></p>
          <code style={{ wordBreak: "break-all" }}>{estado.token}</code>
        </div>
      )}
    </form>
  );
}
