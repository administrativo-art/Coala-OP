import { BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cards, formats } from './arena';

export function ArenaGuide() {
  return <Dialog>
    <DialogTrigger asChild><Button variant="ds-secondary"><BookOpen size={16} /> Guia do jogo</Button></DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Guia do Quiz do Shake</DialogTitle>
        <DialogDescription>Uma máquina, cinco rodadas e uma missão: somar pontos com o que você sabe sobre os milkshakes.</DialogDescription>
      </DialogHeader>
      <article className="grid gap-5 text-sm leading-relaxed text-ds-ink [&_h3]:font-bold [&_h3]:text-base [&_li]:mt-1">
        <section><h3>Como começar</h3><p>Na tela inicial, clique em Criar sessão. Selecione os jogadores cadastrados ou adicione convidados pelo nome. Dá para treinar sozinho ou disputar com a turma. Todos usam a mesma tela, uma pessoa por vez.</p></section>
        <section><h3>O que fazer na sua vez</h3><p>Quando seu nome aparecer, toque na roleta. Ela escolhe o tipo de desafio, destaca o resultado e abre uma pergunta. Selecione sua resposta e confirme. Veja o resultado e o placar antes de passar a vez.</p>
          <ul className="list-disc pl-5">{Object.entries(formats).map(([key, format]) => <li key={key}><strong>{format.title} · {format.points} {format.points === 1 ? 'ponto' : 'pontos'}. </strong>
            {key === 'quick' ? 'Marque a alternativa correta sobre a receita.' : key === 'mistake' ? 'Identifique a opção que diverge da montagem.' : 'Toque nas etapas na ordem em que você montaria o milkshake.'}</li>)}</ul>
          <p>Os três tipos aparecem em todas as rodadas e podem sair mais de uma vez. Na quinta rodada, um acerto vale o dobro do desafio sorteado.</p></section>
        <section><h3>Quando a roleta para em Carta surpresa</h3><p>Entre a segunda e a quarta rodada, cada jogador tem uma oportunidade de escolher entre duas cartas. A vez continua com ele. Depois da escolha, ele gira novamente para receber uma pergunta. Nesse giro só aparecem desafios.</p>
          <p><strong>Exemplo.</strong> Ana escolhe Tire 2 pontos e toca no nome de Bia, que tem 5. Bia passa para 3, o placar aparece e Ana gira de novo. Se Bia tivesse apenas 1 ponto, ficaria com zero.</p>
          <details className="mt-2"><summary className="cursor-pointer font-bold">O que faz cada carta?</summary><ul>{Object.entries(cards).map(([id, [name, effect]]) => <li key={id}><strong>{name}.</strong> {effect}</li>)}</ul></details>
          <p>Se sua carta ficar na mão, toque nela na tela da pergunta. Leia as instruções e escolha quem participa ou confirme o uso da carta, conforme o efeito.</p></section>
        <section><h3>Quem vence?</h3><p>Depois das cinco rodadas, vence quem somou mais pontos. Se houver empate na liderança, cada finalista gira e responde uma vez, sem cartas. O jogo espera todos responderem. Se todos acertarem ou todos errarem, os mesmos jogadores giram de novo. Se só parte do grupo acertar, quem acertou continua até sobrar um campeão.</p>
          <p><strong>Exemplo.</strong> Ana e Bia chegam com 10 pontos. As duas acertam e giram de novo. Desta vez Ana erra e Bia acerta. Bia vence o desempate.</p></section>
        <section><h3>Som e retomada</h3><p>Use o botão de som na barra superior para ligar ou desligar o áudio. A partida salva cada jogada. Para continuar depois, abra o quiz com a mesma conta no mesmo navegador e toque em Retomar jogo. Para encerrar, toque em Cancelar partida e confirme. A sessão fica disponível por duas horas a partir da criação.</p></section>
      </article>
    </DialogContent>
  </Dialog>;
}
