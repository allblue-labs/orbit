import { ConnectWorkspace } from "@/components/connect/connect-workspace";
import { WorkspacePage } from "@/workspace";

/**
 * Orbit Connect — presença comercial da empresa (CN-02).
 *
 * Guardada por permissão (`connect.profile.read`) e sem exigir plano ativo:
 * uma empresa que perdeu a elegibilidade continua vendo o próprio perfil,
 * o histórico e o motivo — só não aparece no mapa até regularizar.
 */
export default function ConnectPage() {
  return (
    <WorkspacePage
      title="Orbit Connect"
      description="Monte o perfil comercial da empresa, revise a pré-visualização e decida quando aparecer no mapa do Orbit Connect."
      activeLabel="Orbit Connect"
      permission="connect.profile.read"
      subscription={false}
    >
      <ConnectWorkspace />
    </WorkspacePage>
  );
}
