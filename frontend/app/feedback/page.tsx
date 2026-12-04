import { FeedbackWorkspace } from "@/components/feedback/feedback-workspace";
import { WorkspacePage } from "@/workspace";

/**
 * Feedback — problemas, sugestões, dúvidas e elogios para o time do Orbit.
 *
 * **Sem capability, permissão nem plano ativo**: todo mundo da organização
 * pode falar com o Orbit, e é justamente quando algo dá errado (inclusive
 * na assinatura) que o canal precisa estar aberto.
 */
export default function FeedbackPage() {
  return (
    <WorkspacePage
      title="Feedback"
      description="Conte o que travou, o que pode melhorar, o que ficou confuso ou o que funcionou bem. Tudo chega ao time do Orbit."
      activeLabel="Feedback"
      subscription={false}
    >
      <FeedbackWorkspace />
    </WorkspacePage>
  );
}
