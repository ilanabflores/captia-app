import Link from "next/link";

export const metadata = { title: "Página no encontrada · Captia" };

export default function NoEncontrada() {
  return (
    <div style={{ textAlign: "center", margin: "80px auto" }}>
      <h1>Página no encontrada</h1>
      <p className="tenue">La página no existe o no tienes acceso a ella.</p>
      <p><Link href="/dashboard">Volver al dashboard</Link></p>
    </div>
  );
}
