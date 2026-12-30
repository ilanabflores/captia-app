import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Captia · Inteligencia competitiva" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
