"use client";

/**
 * A Visão geral para quem pode vê-la; Operações para quem não pode.
 *
 * O login já manda quem não tem `dashboard.read` para Operações, mas o
 * endereço `/dashboard` continua chegando por outros caminhos — favorito,
 * link antigo, "Voltar ao início". Sem isto, o painel montava e cada widget
 * recebia 403: a pessoa abria o sistema numa tela de erro. Aqui ele nem monta.
 */
import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { entryWithoutDashboard } from "@/lib/routes";
import { useSession } from "@/providers/session-provider";

export function DashboardEntry({ children }: { children: ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pode = session.hasPermission("dashboard.read");
  const decidido = session.isAuthenticated && !session.isLoading;

  useEffect(() => {
    if (decidido && !pode)
      router.replace(entryWithoutDashboard(session.permissions));
  }, [decidido, pode, router, session.permissions]);

  if (!decidido || !pode) return null;
  return children;
}
