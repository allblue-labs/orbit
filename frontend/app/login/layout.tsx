import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageOpenGraph } from "@/lib/seo";

const title = "Entrar no Orbit — gestão de refrigeração e climatização";
const description =
  "Acesse o Orbit para acompanhar ordens de serviço, PMOC, agenda e equipe de campo da sua empresa de refrigeração e climatização.";

/** A página de login é de cliente; os metadados moram aqui. */
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/login" },
  openGraph: pageOpenGraph("/login", title, description),
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
