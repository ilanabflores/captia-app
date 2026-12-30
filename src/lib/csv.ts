// CSV que Excel abre bien (UTF-8 con BOM, separador «;» como en España) y a prueba de «inyección de fórmulas».
type Celda = string | number | null | undefined;

function celda(v: Celda): string {
  let t = v == null ? "" : String(v);
  // Una celda que empieza por = + - @ puede ejecutarse como fórmula en Excel. Los teléfonos (+34 …) son seguros.
  if (/^[=+\-@\t\r]/.test(t) && !/^\+?[\d\s]+$/.test(t)) t = `'${t}`;
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function aCsv(filas: Celda[][]): string {
  return "﻿" + filas.map((f) => f.map(celda).join(";")).join("\r\n") + "\r\n";
}

export function respuestaCsv(nombre: string, filas: Celda[][]): Response {
  return new Response(aCsv(filas), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
}
