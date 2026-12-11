"use client";

/**
 * Agenda em duas abas.
 *
 * - **Agenda** — a principal: período (padrão, a semana atual), calendário ou
 *   lista, filtros e, sob demanda, a coluna de análise.
 * - **Lembretes** — configuração de rotinas que precisam voltar à agenda.
 *
 * Havia uma terceira aba, "Calendário", que era a mesma grade da "Visão
 * geral" sem a coluna de análise. As duas viraram uma só: a análise agora
 * abre por um botão, e a grade se adapta ao período escolhido.
 *
 * A aba escolhida não vai para a URL. `EventQueryDto` não tem nada a ver com
 * isso, e a única razão para colocá-la lá seria compartilhar link — o que
 * também exigiria carregar período e filtros, que hoje são estado local do
 * workspace. Fica registrado como possível evolução.
 */
import { useState } from "react";

import { ContentContainer } from "@/components/layout/page-primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReminderCenter } from "./reminders/reminder-center";
import { SchedulingWorkspace } from "./scheduling-workspace";

const TABS = {
  agenda: "agenda",
  reminders: "reminders",
} as const;

type SchedulingTab = (typeof TABS)[keyof typeof TABS];

export function SchedulingTabs() {
  const [tab, setTab] = useState<SchedulingTab>(TABS.agenda);

  return (
    /**
     * Um contêiner para a página inteira.
     *
     * Havia três — um à volta da lista de abas e um dentro de cada painel — e
     * cada um trazia o seu `py-6`. Somados ao espaçamento das abas, a Agenda
     * abria com 72px entre a aba e o primeiro conteúdo, contra 28px das
     * restantes páginas. A gutter da página é uma decisão só, e é esta.
     */
    <ContentContainer size="wide">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as SchedulingTab)}
      >
        <TabsList>
          <TabsTrigger value={TABS.agenda}>Agenda</TabsTrigger>
          <TabsTrigger value={TABS.reminders}>Lembretes</TabsTrigger>
        </TabsList>

      {/*
       * Cada aba monta e desmonta o seu conteúdo.
       *
       * Manter as duas montadas deixaria dois conjuntos de consultas em
       * polling ao mesmo tempo — a agenda recarrega a cada dois minutos.
       */}
        <TabsContent value={TABS.agenda}>
          {tab === TABS.agenda ? <SchedulingWorkspace /> : null}
        </TabsContent>

        <TabsContent value={TABS.reminders}>
          {tab === TABS.reminders ? <ReminderCenter /> : null}
        </TabsContent>
      </Tabs>
    </ContentContainer>
  );
}
