import { signIn } from "@/auth";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; registrado?: string }>;
}) {
  const sp = await searchParams;
  async function entrar(formData: FormData) {
    "use server";
    try {
      await signIn("credentials", {
        email: formData.get("email"),
        password: formData.get("password"),
        redirectTo: "/dashboard",
      });
    } catch (e) {
      if (e instanceof AuthError) redirect("/login?error=1");
      throw e;
    }
  }
  return (
    <div className="auth">
    <form action={entrar}>
      <span className="logo">Captia<span>.</span></span>
      <h1>Hola de nuevo</h1>
      <p>Entra para ver qué están haciendo tus competidores.</p>
      {sp.registrado && <p>Cuenta creada. Ya puedes entrar.</p>}
      {sp.error && <p className="error-msg">Email o contraseña incorrectos.</p>}
      <input name="email" type="email" placeholder="Email" required autoComplete="email" />
      <input name="password" type="password" placeholder="Contraseña" required autoComplete="current-password" />
      <button type="submit" className="primario">Entrar</button>
      <a href="/registro">Crear cuenta</a>
    </form>
    </div>
  );
}
