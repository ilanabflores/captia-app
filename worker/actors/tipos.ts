// Contrato de un Actor (como en Apify): una función con entrada validada que escribe resultados en un dataset.
import type { ZodTypeAny } from "zod";

export type Campo = {
  nombre: string;
  etiqueta: string;
  tipo: "texto" | "numero" | "opcion" | "casilla" | "lista"; // lista = una por línea
  defecto?: string | number | boolean;
  opciones?: { valor: string; etiqueta: string }[];
  ayuda?: string;
  obligatorio?: boolean;
};

/** Lo que un Actor puede hacer durante su ejecución. La implementa el motor (base de datos) o la memoria (llamadas síncronas). */
export type Contexto<I> = {
  input: I;
  log(mensaje: string): Promise<void>;
  /** Guarda un resultado en el dataset del run. */
  push(item: Record<string, unknown>): Promise<void>;
  /** Igual que push pero en bloque (mucho más rápido para miles de resultados). */
  pushMany(items: Record<string, unknown>[]): Promise<void>;
  /** Añade una URL a la cola del run. false si ya estaba. */
  encolar(url: string, profundidad: number): Promise<boolean>;
  siguiente(): Promise<{ url: string; profundidad: number } | null>;
  terminada(url: string, ok: boolean): Promise<void>;
  /** true si alguien pidió parar el run: el Actor debe salir cuanto antes. */
  abortado(): Promise<boolean>;
  kvSet(clave: string, valor: unknown, tipo?: string): Promise<void>;
};

export type Actor<I = any> = {
  slug: string;
  nombre: string;
  descripcion: string;
  categoria: "web" | "empresas" | "redes";
  esquema: ZodTypeAny;
  campos: Campo[];
  /** Ejemplo de entrada para la documentación de la API. */
  ejemplo: Record<string, unknown>;
  run(ctx: Contexto<I>): Promise<void>;
};
