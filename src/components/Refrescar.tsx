"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Mientras haya fuentes sin leer, vuelve a pedir los datos para que el resultado aparezca solo. */
export function Refrescar({ activo }: { activo: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!activo) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [activo, router]);
  return null;
}
