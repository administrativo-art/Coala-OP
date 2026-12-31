/**
 * Junta o rascunho com os dados recém-carregados: o que o RH digitou fica, o resto acompanha o servidor,
 * para não reenviar um valor velho por cima da correção de outra pessoa.
 */
export function keepTypedFields<T extends Record<string, string>>(draft: T, previousSaved: T, saved: T): T {
  return Object.fromEntries(Object.keys(saved).map(key => [key, draft[key] !== previousSaved[key] ? draft[key] : saved[key]])) as T;
}
