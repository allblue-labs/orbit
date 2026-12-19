# ORB-CI-01.B — falhas do CI Flutter nas capturas do portal

Branch `fix/orb-ci-01b-mobile`, criada a partir de `fix/tk-infra-01-retrieval`
(`5a157ecf`). Arquivo afetado: `mobile/test/screenshots/portal_capture_test.dart`
(execução do GitHub Actions nº 50406022248).

## Antes

`flutter test test/screenshots/portal_capture_test.dart` → `+27 −3`, exatamente
as três falhas do CI:

| Teste | Erro |
|---|---|
| 390 px 1,0× — assinatura de orçamento | `find.text('Revisar e assinar')`: nenhum widget |
| 320 px 1,3× — assinatura de orçamento | idem |
| 320 px 1,3× — ficha do atendimento | `find.textContaining('Limpeza completa')`: nenhum widget |

## Causas

1. **Assinatura (teste).** O botão foi renomeado para "Revisar proposta" em
   `fb7b589f` ("fix(quotes): corrige aceite e seleção de itens no mobile"), e a
   tela de revisão ganhou "Pedir alterações" e "Recusar". O teste procurava o
   rótulo antigo e rolava uma distância fixa (−620 px), que deixou de levar à
   área de assinatura.
2. **Ficha do atendimento a 320/1,3 (teste).** A página inicial é um
   `ListView`: o que está além da tela e da área de cache não é montado. A
   320 px com texto a 1,3×, o cartão "Limpeza completa…" fica abaixo da dobra.
   Uma pessoa rolaria; o teste não rolava.
3. **Interface: rótulos da barra inferior quebrados no meio da palavra.** O
   problema aparece nas capturas a 320/1,3 ("Chamad/os", "Equipam/entos",
   "Contrato/s", "Documen/tos"; ver `antes_*.png`). O `NavigationBar` dá a cada
   destino 1/5 da largura (64 px a 320 px) e limita a escala do rótulo a 1,3×.
   "Equipamentos" (11 px, peso 600) mede cerca de 77 px a 1,0× e 100 px a 1,3×.
   O rótulo não tem limite de linhas, então o Flutter quebra a palavra.

Itens verificados que **não** são defeitos:

- O "1" das métricas parece cortado, mas é o glifo tabular da Inter, com serifa.
- A faixa cinza dentro do cartão branco é intencional (`OrbitMetricStrip`).
- Ao arrastar pelo centro da tela, o quadro de assinatura recebe o gesto e
  desenha em vez de rolar. Esse é o comportamento esperado do quadro: o
  arrasto do teste passou a partir da margem lateral.

## Correções

- **Interface (`portal_shell_screen.dart`).** `PortalFittedNavigationLabels`
  mede o rótulo mais largo com o mesmo estilo e a mesma escala efetiva da
  barra. Só quando ele não cabe, reduz a fonte dos rótulos o necessário para
  caber em uma linha. Onde cabe, nada muda: a 390/1,0 as capturas com a barra
  são idênticas pixel a pixel às de antes. Os destinos, os ícones, o selo de
  pendências, a semântica e a dica (nome completo) não foram alterados.
- **Teste.**
  - O rótulo correto ("Revisar proposta") é usado.
  - A rolagem fixa foi substituída por `_rolarAte`. A função rola a lista que
    contém a âncora, a partir da margem e fora de campos e do quadro de
    assinatura, até o alvo ser montado. Depois garante que ele esteja visível.
  - A ficha do atendimento rola até o cartão antes de tocá-lo.
  - Novo teste em cada tamanho, "navegação inferior: rótulos inteiros, em uma
    linha": conta as linhas renderizadas de cada rótulo. Sem a correção da
    interface, ele falha a 320/1,3 ("Chamados": esperado 1, obtido 2).

## Depois

| Verificação | Resultado |
|---|---|
| `flutter test test/screenshots/portal_capture_test.dart` | `+32` (30 originais + 2 novos), todos aprovados |
| `flutter test test/features test/widgets test/screenshots` | `+1192 ~1`, todos aprovados |
| `flutter analyze` | sem problemas |
| Capturas 390/1,0 (`ORBIT_CAPTURE=1`) | idênticas às de antes, salvo o fundo atrás da ficha do atendimento (rolagem do teste) |
| Capturas 320/1,3 | diferem só na barra inferior (rótulos inteiros) |

Imagens:

- `antes_320_1.3_inicio.png` e `depois_320_1.3_1_inicio.png`: barra inferior.
- `antes_320_1.3_documentos.png` e `depois_320_1.3_3_documentos.png`: barra
  inferior.
- `depois_320_1.3_3c_aceite_orcamento.png` e
  `depois_390_1.0_3c_aceite_orcamento.png`: área de assinatura alcançada.
- `depois_320_1.3_4_atendimento.png`: ficha do atendimento a 320/1,3.

A 320/1,3, os rótulos ficam menores que o texto do restante da tela (cerca de
9 px efetivos). A alternativa seria omitir rótulos ou trocar a barra, uma
mudança de design system que fica fora do escopo desta correção.
