"use client";
import { useState } from "react";

const layouts = ["Quadrantes", "Avaliação guiada", "Abas com resumo", "Comparação", "Ficha detalhada"];
const sections = ["Viabilidade", "Aderência e competências", "Histórico profissional", "Interações"];
const maximum = [25,20,15,10,10];
const skills = ["Atendimento ao público", "Vendas", "Servir sorvete soft", "Abastecer a máquina", "Limpar a máquina"];
const samplePeople = [
  {name:"Marina Exemplo",origin:"Vaga aberta",stage:"Entrevista",units:"Todos os quiosques",shift:"Disponível entre 9h e 22h",fit:"Explicou como atende o cliente e sugere acompanhamentos.",marks:[25,10,15,5,5],durationPoints:16,jobs:["Sorveteria Exemplo · Atendente","Padaria Exemplo · Balconista"],proof:"Venda de soft confirmada por referência da sorveteria.",events:["04 dez · Entrevista realizada","03 dez · Referência profissional confirmada","01 dez · Candidatura recebida"]},
  {name:"Caio Exemplo",origin:"Banco de talentos",stage:"Triagem",units:"Mix Mateus do João Paulo",shift:"Fechamento a confirmar",fit:"Aguardando conversa sobre atendimento no balcão.",marks:[25,10,0,0,0],durationPoints:12,jobs:["Mercado Exemplo · Operador de caixa"],proof:"Sem venda de soft informada.",events:["04 dez · Perfil vinculado à vaga","02 dez · Inscrição no banco"]},
  {name:"Lia Exemplo",origin:"Vaga aberta",stage:"Inscrito",units:"Mix Mateus do Tirirical",shift:"Disponível para abertura",fit:"Relatou experiência com atendimento em horários de pico.",marks:[12.5,10,7.5,5,5],durationPoints:6,jobs:["Cafeteria Exemplo · Atendente"],proof:"Venda de soft declarada. Comprovação pendente.",events:["04 dez · Candidatura recebida"]}
];
const box="rounded-xl border border-slate-200 bg-white p-4";
const muted="text-xs text-slate-500";
const pill=(on:boolean)=>"rounded-lg border px-3 py-2 text-sm font-semibold "+(on?"border-indigo-700 bg-indigo-700 text-white":"border-slate-200 bg-white text-slate-700 hover:bg-slate-50");
const score=(p:typeof samplePeople[number])=>p.marks.reduce((a,b)=>a+b,p.durationPoints);
const roles=[
  {name:"Atendente de quiosque",opening:"São Luís/MA · 3 vagas · 8h diárias · Escala 5×2",people:samplePeople},
  {name:"Gerente de unidade",opening:"Banco de talentos · Sem vaga aberta nesta prévia",people:[]}
];
export function RecruitmentDesignPreview(){
  const [active,setActive]=useState<number|null>(null);
  return <>
    {active===null&&<section className={box}><p className={muted}>RH · Prévia com dados fictícios</p><h1 className="text-2xl font-bold">Recrutamento por cargo</h1><div className="mt-4 grid gap-3 md:grid-cols-2">{roles.map((role,index)=><article key={role.name} className={box}><h2 className="text-lg font-bold">{role.name}</h2><p className="mb-3">{role.opening}</p><a className="font-semibold text-indigo-700 underline" href={"#banco-"+index} onClick={e=>{e.preventDefault();setActive(index)}}>Banco de talentos de {role.name.toLowerCase()} →</a></article>)}</div></section>}
    {roles.map((role,i)=><div key={role.name} hidden={active!==i}><RoleBank role={role} onBack={()=>setActive(null)}/></div>)}
  </>;
}
function RoleBank({role,onBack}:{role:typeof roles[number];onBack:()=>void}){
  const [layout,L]=useState(0),[who,W]=useState(0),[tab,T]=useState(0),[detail,D]=useState<number|null>(null);
  const groups=["A avaliar","Com aderência","Em dúvida","Banco de talentos","Descartados"];
  const archived=4;
  const [statuses,setStatuses]=useState(role.people.map((_,i)=>[1,0,2][i]));
  const [history,setHistory]=useState<string[][]>(()=>role.people.map(()=>[]));
  const [attempts,setAttempts]=useState(role.people.map(()=>1));
  const [archiveOpen,setArchiveOpen]=useState(false);
  const [pending,setPending]=useState<number|null>(null);
  const [reason,setReason]=useState("");
  const [dragged,setDragged]=useState<number|null>(null);
  const colors=["#64748b","#158466","#b47817","#566baa","#a45b6d"];
  const people=role.people.map((person,index)=>({
    ...person,
    ...(attempts[index]>1?{origin:"Vaga aberta",stage:"Inscrito",fit:"Nova candidatura aguardando avaliação."}:{}),
    events:[...history[index],...person.events],
  }));
  function record(index:number, text:string){
    const date=new Date().toLocaleString("pt-BR");
    setHistory(current=>current.map((entries,i)=>i===index?[date+" · "+text,...entries]:entries));
  }
  function assign(index:number, group:number){
    setStatuses(current=>current.map((status,i)=>i===index?group:status));
  }
  function moveCandidate(index:number, group:number){
    if(statuses[index]===group)return;
    if(group===archived){setPending(index);setReason("");return}
    record(index,"Inscrição "+attempts[index]+" · "+groups[group]);
    assign(index,group);
  }
  function discard(index:number){
    record(index,"Inscrição "+attempts[index]+" · Descartada para Atendente de quiosque · "+(reason.trim()||"Motivo não informado"));
    assign(index,archived);
    setSelected(current=>current.filter(i=>i!==index));
    setQueue(current=>current.filter(i=>i!==index));
    setPending(null);
  }
  function reapply(index:number){
    const next=attempts[index]+1;
    setAttempts(current=>current.map((n,i)=>i===index?next:n));
    record(index,"Inscrição "+next+" recebida para Atendente de quiosque");
    assign(index,0);
    setArchiveOpen(false);
  }
  const [selected,setSelected]=useState<number[]>([]);
  const [review,setReview]=useState(false);
  const [queue,setQueue]=useState<number[]>([]);
  const cohort=queue.map(i=>people[i]);
  const p=people[who]??samplePeople[0];
  const content=[
    <dl key="v"><dt className={muted}>Unidades disponíveis</dt><dd>{p.units}</dd><dt className={muted+" mt-3"}>Disponibilidade de horário</dt><dd>{p.shift}</dd></dl>,
    <div key="f"><p className="mb-3">{p.fit}</p>{skills.map((s,i)=><div key={s} className="flex justify-between border-t py-1"><span>{s}</span><b>{p.marks[i]}/{maximum[i]}</b></div>)}</div>,
    <div key="h">{p.jobs.map((j,i)=><details key={j} open={i===0} className="mb-2 rounded-lg bg-slate-50 p-2"><summary className="cursor-pointer font-medium">{j}</summary><p className="mt-2">{i===0?p.proof:"Atendimento ao público no balcão."}</p></details>)}</div>,
    <ol key="i">{p.events.map(e=><li className="border-l-2 border-indigo-200 py-1 pl-3" key={e}>{e}</li>)}</ol>
  ];
  const card=(i:number)=><section key={i} className={box}><h3 className="mb-3 font-bold">{sections[i]}</h3>{content[i]}{layout===4&&<button className="mt-3 text-indigo-700 underline" onClick={()=>D(i)}>Ver detalhes</button>}</section>;
  const nav=sections.map((s,i)=><button key={s} aria-pressed={tab===i} className={pill(tab===i)} onClick={()=>T(i)}>{layout===1?(i+1)+". ":""}{s}</button>);
  const rows:[string,(q:typeof p)=>string][]=[["Origem",q=>q.origin],["Etapa",q=>q.stage],["Unidade",q=>q.units],["Horários",q=>q.shift],...skills.map((s,i):[string,(q:typeof p)=>string]=>[s,q=>q.marks[i]+"/"+maximum[i]]),["Duração relevante",q=>q.durationPoints+"/20"],["Venda de soft",q=>q.proof],["Parecer do RH",q=>q.fit],["Última interação",q=>q.events[0]],["Nota técnica ilustrativa",q=>score(q)+"/100"]];
  return <div className="space-y-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-900"><div className={box}><div className={muted}>Banco de talentos · Prévia com dados fictícios</div><h1 className="text-2xl font-bold">{role.name}</h1><p>{role.opening}</p><button className="mt-2 text-indigo-700 underline" onClick={onBack}>← Cargos</button></div>
    {!review ? <section className={box}>
      <h2 className="text-lg font-bold">Triagem de candidatos</h2>
      <button className={pill(archiveOpen)+" mt-3"} onClick={()=>setArchiveOpen(!archiveOpen)}>{archiveOpen?"Voltar aos grupos":"Ver descartados ("+statuses.filter(s=>s===archived).length+")"}</button>
      {pending!==null&&<section className={box+" mt-3"} aria-label="Confirmar descarte"><h3 className="font-bold">Descartar a candidatura de {people[pending].name}?</h3><label>Motivo para o histórico (opcional)<textarea className="block w-full rounded-lg border p-2" value={reason} onChange={e=>setReason(e.target.value)}/></label><button className={pill(false)} onClick={()=>setPending(null)}>Cancelar</button> <button className={pill(true)} onClick={()=>discard(pending)}>Confirmar descarte</button></section>}
      <div className="mt-4 overflow-x-auto">
        <div style={{display:"grid",gridTemplateColumns:archiveOpen?"1fr":"repeat(4,minmax(225px,1fr))",gap:12}}>
          {groups.map((group,column)=>{
            if((column===archived)!==archiveOpen)return null;
            const members=people.map((person,index)=>({person,index})).filter(({index})=>statuses[index]===column);
            return <section key={group} aria-label={group} className="rounded-xl bg-slate-50 p-3" style={{borderTop:"3px solid "+colors[column],minHeight:240}}
              onDragOver={e=>{if(dragged!==null)e.preventDefault()}}
              onDrop={e=>{e.preventDefault();if(dragged!==null)moveCandidate(dragged,column);setDragged(null)}}>
              <h3 className="mb-3 flex justify-between font-bold">{group}<span className={muted}>{members.length}</span></h3>
              {members.map(({person,index})=><article key={person.name} draggable onDragStart={e=>{e.dataTransfer.setData("text/plain",person.name);e.dataTransfer.effectAllowed="move";setDragged(index)}} onDragEnd={()=>setDragged(null)}
                className="mb-2 space-y-3 rounded-lg border border-slate-200 bg-white p-3 shadow-xs">
                <label className="flex items-center gap-2 font-bold">{column!==archived&&<input type="checkbox" disabled={queue.includes(index)} checked={selected.includes(index)} aria-label={"Selecionar "+person.name} onChange={e=>setSelected(e.target.checked?[...selected,index]:selected.filter(i=>i!==index))}/>} {person.name}</label>
                <p className={muted}>{person.origin} · {queue.includes(index)?"Em avaliação":person.stage}</p>
                <p><b>{score(person)}/100</b> · Nota técnica</p>
                <p>{person.shift}</p><p className={muted}>{person.events[0]}</p>
                {history[index].length>0&&<details><summary className="cursor-pointer font-semibold">{attempts[index]>1?"Recandidatura · ":""}Histórico de decisões</summary><ul>{history[index].map((event,i)=><li className="py-1" key={i}>{event}</li>)}</ul></details>}
                {column===archived?<button className={pill(false)} onClick={()=>reapply(index)}>Simular nova candidatura</button>:<label className={muted}>Mover para<select className="block w-full rounded-lg border bg-white p-2" aria-label={"Mover "+person.name+" para"} value={column} onChange={e=>moveCandidate(index,Number(e.target.value))}>{groups.map((g,i)=><option key={g} value={i}>{g}</option>)}</select></label>}
              </article>)}
              {!members.length&&<p className="rounded-lg border border-dashed p-3 text-xs text-slate-500">Nenhum candidato neste grupo.</p>}
            </section>;
          })}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button disabled={!selected.length} className={pill(true)+" disabled:opacity-50"} onClick={()=>{setQueue(current=>Array.from(new Set([...current,...selected])));selected.forEach(i=>record(i,"RH encaminhou para avaliação · "+role.name));setSelected([])}}>Enviar para avaliação ({selected.length})</button>
        <button disabled={!queue.length} className={pill(false)+" disabled:opacity-50"} onClick={()=>{W(queue[0]);L(0);T(0);D(null);setReview(true)}}>Abrir avaliação ({queue.length})</button>
      </div>
    </section> : <><button className={pill(false)} onClick={()=>setReview(false)}>← Voltar ao banco de talentos</button>
    <nav aria-label="Alternativas de layout" className="flex flex-wrap gap-2">{layouts.map((s,i)=><button key={s} className={pill(i===layout)} aria-pressed={i===layout} onClick={()=>{L(i);T(0);D(null)}}>{i+1}. {s}</button>)}</nav>
    {layout!==3&&<div className={box+" flex flex-wrap items-center justify-between gap-3"}><label className="font-bold">Candidato <select className="ml-2 rounded-lg border p-2" value={who} onChange={e=>{W(Number(e.target.value));D(null)}}>{queue.map(i=><option key={i} value={i}>{people[i].name}</option>)}</select></label><p>{p.origin} · {p.stage} · <b>{score(p)}/100</b></p></div>}
    {layout===0&&<div className="grid gap-3 md:grid-cols-2">{sections.map((_,i)=>card(i))}</div>}
    {layout===1&&<div className="grid gap-3 md:grid-cols-[240px_1fr]"><nav className="flex flex-col items-stretch gap-2">{nav}</nav><div>{card(tab)}{tab<3&&<button className={pill(true)+" mt-3"} onClick={()=>T(tab+1)}>Próxima etapa →</button>}</div></div>}
    {layout===2&&<><nav className="flex flex-wrap gap-2">{nav}</nav><div className="grid items-start gap-3 md:grid-cols-[1fr_230px]">{card(tab)}<aside className={box+" sticky top-4"}><h3 className="font-bold">Resumo da avaliação</h3><b className="text-3xl">{score(p)}/100</b><p>{p.proof}</p></aside></div></>}
    {layout===3&&<div className={box+" overflow-auto"}><table className="w-full min-w-[680px] text-left"><caption className="pb-3 text-left text-lg font-bold">Comparar candidatos da vaga</caption><thead><tr><th scope="col">Critério</th>{cohort.map(q=><th scope="col" className="bg-indigo-50 p-3" key={q.name}>{q.name}</th>)}</tr></thead><tbody>{rows.map(([label,get])=><tr key={label} className="border-t"><th scope="row" className="p-2">{label}</th>{cohort.map(q=><td key={q.name} className="p-2">{get(q)}</td>)}</tr>)}</tbody></table></div>}
    {layout===4&&<div className="grid items-start gap-3 md:grid-cols-[1fr_270px]"><div className="space-y-3">{sections.map((_,i)=>card(i))}</div><aside className={box+" sticky top-4"}>{detail===null?<><h3 className="mb-3 font-bold">Consultar detalhes</h3>{sections.map((s,i)=><button key={s} className="block py-1 text-indigo-700" onClick={()=>D(i)}>{s} →</button>)}</>:<><button className="float-right" aria-label="Fechar detalhes" onClick={()=>D(null)}>×</button><h3 className="mb-3 font-bold">{sections[detail]}</h3><p>{[p.shift+" · Jornada prevista de 8h, escala 5×2.",p.fit+" A escala ilustrativa vai de 0 a 5 por competência.",p.jobs[0]+" · "+p.proof,p.events.join(" • ")][detail]}</p></>}</aside></div>}
  </>}</div>;
}
