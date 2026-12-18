import { ConnectWorkspace } from "@/components/connect/connect-workspace";
import { WorkspacePage } from "@/workspace";

/**
 * Orbit Connect — presença comercial da empresa (CN-02).
 *
 * Guardada por permissão — `connect.profile.read` **ou**
 * `connect.request.read` — e sem exigir plano ativo: uma empresa que perdeu
 * a elegibilidade continua vendo o próprio perfil, o histórico e o motivo —
 * só não aparece no mapa até regularizar. Quem só atende oportunidades vê
 * apenas a caixa de oportunidades.
 *
 * `?oportunidade=<id>` abre a oportunidade direto (link de notificação). A
 * página não confia no parâmetro: o detalhe vem da API, que recusa o que
 * não for da organização.
 */
export default function ConnectPage() {
  return (
    <WorkspacePage
      title="Orbit Connect"
      description="Oportunidades recebidas pelo Orbit Connect e o perfil comercial que a empresa publica no mapa do app."
      activeLabel="Orbit Connect"
      anyPermission={["connect.profile.read", "connect.request.read"]}
      subscription={false}
    >
      <ConnectWorkspace />
    </WorkspacePage>
  );
}
