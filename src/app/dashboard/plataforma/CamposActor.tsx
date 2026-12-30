import type { Actor } from "../../../../worker/actors";

type Campo = Actor["campos"][number];

function Control({ c, valor, grande }: { c: Campo; valor?: string; grande?: boolean }) {
  if (c.tipo === "opcion") {
    return (
      <select name={c.nombre} defaultValue={valor ?? String(c.defecto ?? "")} required={c.obligatorio}>
        {!c.defecto && <option value="">Elige…</option>}
        {c.opciones?.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
      </select>
    );
  }
  if (c.tipo === "casilla") return <input type="checkbox" name={c.nombre} defaultChecked={valor != null ? valor === "on" : !!c.defecto} style={{ width: 18, height: 18 }} />;
  if (c.tipo === "lista") return <textarea name={c.nombre} rows={grande ? 4 : 3} className={grande ? "grande" : undefined} defaultValue={valor ?? String(c.defecto ?? "")} placeholder={grande ? c.ayuda : undefined} style={grande ? { width: "100%", border: 0, resize: "vertical" } : undefined} />;
  return <input name={c.nombre} type={c.tipo === "numero" ? "number" : "text"} className={grande ? "grande" : undefined} defaultValue={valor ?? (c.defecto as string | number | undefined)} required={c.obligatorio} autoComplete="off" placeholder={grande ? c.etiqueta : undefined} />;
}

/**
 * Campos de entrada de un Actor (los mismos para lanzarlo y para programarlo).
 * Con estilo «playground» el campo principal va grande, arriba, y el resto en «Opciones».
 */
export function CamposActor({ actor, valores = {}, estilo }: { actor: Actor; valores?: Record<string, string>; estilo?: "playground" }) {
  if (estilo !== "playground") {
    return (
      <>
        {actor.campos.map((c) => (
          <label key={c.nombre} style={{ display: "grid", gap: 4 }}>
            <span><b>{c.etiqueta}</b>{c.obligatorio && " *"}</span>
            <Control c={c} valor={valores[c.nombre]} />
            {c.ayuda && <small className="tenue">{c.ayuda}</small>}
          </label>
        ))}
      </>
    );
  }
  const principal = actor.campos.find((c) => c.obligatorio && (c.tipo === "texto" || c.tipo === "lista")) ?? actor.campos.find((c) => c.tipo === "texto");
  const resto = actor.campos.filter((c) => c !== principal);
  return (
    <>
      {principal && <div className="cuerpo"><Control c={principal} valor={valores[principal.nombre]} grande /></div>}
      {resto.length > 0 && (
        <details className="opciones" open={!principal}>
          <summary>Opciones</summary>
          {resto.map((c) => (
            <label key={c.nombre} style={c.tipo === "casilla" ? { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" } : undefined}>
              <span><b>{c.etiqueta}</b>{c.obligatorio && " *"}</span>
              <Control c={c} valor={valores[c.nombre]} />
              {c.ayuda && <small className="tenue" style={c.tipo === "casilla" ? { flexBasis: "100%" } : undefined}>{c.ayuda}</small>}
            </label>
          ))}
        </details>
      )}
    </>
  );
}
