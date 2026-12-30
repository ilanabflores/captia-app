"use client";
import { useState } from "react";

export default function Registro() {
  const [error, setError] = useState("");
  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const f = new FormData(e.currentTarget);
    const res = await fetch("/api/registro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(f)),
    });
    if (res.ok) window.location.href = "/login?registrado=1";
    else setError((await res.json()).error ?? "Error");
  }
  return (
    <div className="auth">
    <form onSubmit={enviar}>
      <span className="logo">Captia<span>.</span></span>
      <h1>Crea tu cuenta</h1>
      <p>Gratis para empezar a vigilar a tus competidores.</p>
      {error && <p className="error-msg">{error}</p>}
      <input name="organizacion" placeholder="Nombre de tu agencia" required />
      <input name="nombre" placeholder="Tu nombre" required />
      <input name="email" type="email" placeholder="Email" required autoComplete="email" />
      <input name="password" type="password" placeholder="Contraseña (mín. 10 caracteres)" required minLength={10} autoComplete="new-password" />
      <button type="submit" className="primario">Crear cuenta</button>
      <a href="/login">Ya tengo cuenta</a>
    </form>
    </div>
  );
}
