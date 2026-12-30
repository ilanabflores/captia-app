import { promises as dns } from "node:dns";
import net from "node:net";

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:");
}

/**
 * Valida una URL antes de guardarla o scrapearla (protección SSRF):
 * solo http/https y nunca hacia redes internas o localhost.
 * Devuelve la URL normalizada o lanza un Error.
 */
export async function validarUrlPublica(
  entrada: string,
  opciones: { permitirPrivados?: boolean } = {}
): Promise<string> {
  let url: URL;
  try {
    url = new URL(entrada.trim());
  } catch {
    throw new Error("URL no válida");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Solo se permiten URLs http o https");
  }
  if (url.username || url.password) throw new Error("La URL no puede incluir credenciales");
  // Solo para pruebas automáticas del worker en local. La app web nunca lo activa.
  if (opciones.permitirPrivados) return url.toString();
  const host = url.hostname;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Host no permitido");
  }
  const direcciones = net.isIP(host)
    ? [{ address: host }]
    : await dns.lookup(host, { all: true });
  if (direcciones.length === 0 || direcciones.some((d) => isPrivateIp(d.address))) {
    throw new Error("Host no permitido");
  }
  return url.toString();
}
