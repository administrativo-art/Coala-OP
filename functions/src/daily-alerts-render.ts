type Category = 'Banco Inter' | 'Caixa' | 'Estabilidade' | 'Publicação';
type Policy = { category: Category; description: string; action: string };

export const policies: Record<string, Policy> = {
  '213598315803996706': {
    category: 'Estabilidade',
    description: 'O sistema respondeu com erro a vários acessos em um intervalo curto.',
    action: 'Confira se as páginas principais estão funcionando e investigue os acessos com erro.',
  },
  '213598315803998031': {
    category: 'Estabilidade',
    description: 'Uma falha importante do sistema se repetiu.',
    action: 'Verifique o serviço afetado e acompanhe se a falha volta a ocorrer.',
  },
  '4117311868365525201': {
    category: 'Publicação',
    description: 'Houve falha ao iniciar o sistema, preparar uma versão ou publicá-la.',
    action: 'Confira a última publicação e a disponibilidade do sistema antes de tentar novamente.',
  },
  '1486045578511851733': {
    category: 'Banco Inter',
    description: 'A atualização dos extratos do Banco Inter falhou repetidamente.',
    action: 'Confira se os extratos recentes chegaram e examine a sincronização.',
  },
  '5688903355103410223': {
    category: 'Banco Inter',
    description: 'A conferência das cobranças do Banco Inter falhou repetidamente.',
    action: 'Confira as cobranças pendentes e examine a conciliação.',
  },
  '3925283481025925748': {
    category: 'Caixa',
    description: 'A conferência diária dos depósitos em dinheiro falhou repetidamente.',
    action: 'Confira os depósitos pendentes e examine a conciliação.',
  },
  '5688903355103409401': {
    category: 'Caixa',
    description: 'A atualização diária dos fechamentos de caixa falhou repetidamente.',
    action: 'Confira os fechamentos pendentes e examine a sincronização.',
  },
  '15523120843942580646': {
    category: 'Banco Inter',
    description: 'A conferência dos pagamentos do Banco Inter falhou repetidamente.',
    action: 'Confira os pagamentos pendentes e examine a conciliação.',
  },
};

type Incident = { id: string; policyId: string; openTime: string; closeTime?: string };
const dayMs = 24 * 60 * 60 * 1000;
const categories: Category[] = ['Banco Inter', 'Caixa', 'Estabilidade', 'Publicação'];
const timeFormat = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Belem', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function renderDigest(cutoff: Date, incidents: Incident[]): { subject: string; text: string } {
  const end = cutoff.getTime();
  if (!Number.isFinite(end)) throw new RangeError('Invalid cutoff');
  const start = end - dayMs;
  const unique = new Map<string, Incident>();
  for (const incident of incidents) {
    if (!incident.id || !Object.prototype.hasOwnProperty.call(policies, incident.policyId)) continue;
    const open = Date.parse(incident.openTime);
    const close = incident.closeTime === undefined ? undefined : Date.parse(incident.closeTime);
    if (!Number.isFinite(open) || (close !== undefined && (!Number.isFinite(close) || close < open))) continue;
    const prior = unique.get(incident.id);
    if (!prior || (incident.closeTime && !prior.closeTime)) unique.set(incident.id, incident);
  }
  const selected = [...unique.values()].filter((incident) => {
    const open = Date.parse(incident.openTime);
    const close = incident.closeTime === undefined ? undefined : Date.parse(incident.closeTime);
    return open < end && (close === undefined || close > start);
  });
  selected.sort((a, b) => Date.parse(a.openTime) - Date.parse(b.openTime) ||
    a.policyId.localeCompare(b.policyId));
  const openCount = selected.filter((incident) => !incident.closeTime || Date.parse(incident.closeTime) >= end).length;
  const closedCount = selected.length - openCount;
  const subject = `Resumo diário de alertas — ${timeFormat.format(cutoff)} (Belém) — ${selected.length} incidente${selected.length === 1 ? '' : 's'}`;
  const lines = [
    'Resumo diário de alertas do Coala',
    `Período: ${timeFormat.format(new Date(start))} até ${timeFormat.format(cutoff)} (horário de Belém).`,
    `Total: ${selected.length} incidente${selected.length === 1 ? '' : 's'} (${openCount} aberto${openCount === 1 ? '' : 's'}, ${closedCount} encerrado${closedCount === 1 ? '' : 's'}).`,
  ];
  if (selected.length === 0) {
    lines.push('', 'Nenhum incidente aberto ou encerrado no período.');
  } else {
    for (const category of categories) {
      const group = selected.filter((incident) => policies[incident.policyId].category === category);
      if (!group.length) continue;
      lines.push('', `${category} — ${group.length}`);
      for (const incident of group) {
        const policy = policies[incident.policyId];
        const closed = incident.closeTime && Date.parse(incident.closeTime) < end;
        lines.push(`• ${closed ? 'Início em' : 'Aberto desde'} ${timeFormat.format(new Date(incident.openTime))}${closed ? ` · encerrado em ${timeFormat.format(new Date(incident.closeTime!))}` : ''}.`,
          `  O que aconteceu: ${policy.description}`,
          `  ${closed ? 'Se voltar a acontecer' : 'Próximo passo'} — ${policy.action}`);
      }
    }
  }
  return { subject, text: lines.join('\n') };
}
