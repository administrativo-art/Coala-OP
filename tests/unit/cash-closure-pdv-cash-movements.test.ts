import assert from "node:assert/strict";
import { PdvSourceStageError } from "../../src/lib/integrations/pdv-source-diagnostics";
import test from "node:test";

import { parsePdvCashMovements, parsePdvWithdrawalReasons } from "../../src/features/financial/cash-closures/pdv-cash-movements";

test("normaliza sangrias e suprimentos, filtra filial e classifica dinheiro pelo catálogo", () => {
  const movements = parsePdvCashMovements({
    date: "2026-08-28",
    filialId: "10",
    paymentMethods: [
      { codigo: 1, nome: "Dinheiro" },
      { codigo: 2, nome: "Cartão" },
    ],
    withdrawals: [
      {
        codigo: 101,
        valor: "21,20",
        data: "28/08/2026 15:00:00",
        codFilial: 10,
        codUsuario: 7,
        codFormaPagamento: 1,
        cancelado: false,
      },
      {
        codigo: 102,
        valor: 10,
        data: "2026-08-28 16:00:00",
        codFilial: 11,
        codUsuario: 7,
        codFormaPagamento: 1,
      },
    ],
    supplies: [
      {
        codigo: 201,
        valor: 40,
        dataMovimento: "2026-08-28 09:00:00",
        codFilial: "10",
        usuario: { codigo: "7" },
        formaPagamento: { codigo: 2, nome: "Cartão" },
      },
    ],
  });

  assert.equal(movements.length, 2);
  assert.deepEqual(movements.map((movement) => movement.id), ["201", "101"]);
  assert.equal(movements[0].kind, "supply");
  assert.equal(movements[0].amountCents, 4_000);
  assert.equal(movements[0].isCash, false);
  assert.equal(movements[1].kind, "withdrawal");
  assert.equal(movements[1].amountCents, 2_120);
  assert.equal(movements[1].operatorId, "7");
  assert.equal(movements[1].isCash, true);
});

test("preserva movimento cancelado para o motor contabilizar a exclusão", () => {
  const [movement] = parsePdvCashMovements({
    date: "2026-08-28",
    filialId: "10",
    paymentMethods: [{ codigo: 1, nome: "Dinheiro" }],
    withdrawals: [{
      codigo: 101,
      valor: 5,
      data: "2026-08-28",
      codFilial: 10,
      codUsuario: 7,
      codFormaPagamento: 1,
      isCancelado: true,
    }],
    supplies: [],
  });

  assert.equal(movement.cancelled, true);
});

test("reconhece os nomes de campo observados no payload real do PDV", () => {
  const movements = parsePdvCashMovements({
    date: "2026-08-07",
    filialId: "17343",
    paymentMethods: [{ codigo: 1, descr: "DINHEIRO" }],
    withdrawals: [{
      codigo: 301,
      codloja: 17343,
      codusuario: 184256,
      codformapgto: 1,
      dtmovimento: "2026-08-07T20:50:39",
      valor: 20,
      isCancelado: false,
    }],
    supplies: [{
      codigo: 302,
      codloja: 17343,
      codusuario: 449572,
      codformapgto: 0,
      dtmovimento: "2026-08-07T15:56:46",
      valor: 40,
      isCancelado: false,
    }],
  });

  assert.deepEqual(movements.map((movement) => ({
    id: movement.id,
    operatorId: movement.operatorId,
    paymentMethodId: movement.paymentMethodId,
    isCash: movement.isCash,
  })), [
    { id: "302", operatorId: "449572", paymentMethodId: "0", isCash: false },
    { id: "301", operatorId: "184256", paymentMethodId: "1", isCash: true },
  ]);
});

test("lê o motivo da sangria quando o PDV envia, por movimento e filial", () => {
  const withdrawals = [
    // Shape of the live PDV row: `codloja`, `dtmovimento` and the reason in `descricao`.
    { codigo: 101, codloja: 10, codusuario: 7, codformapgto: 1, valor: 20, dtmovimento: "2026-08-28T15:00:00", issangria: true, isCancelado: false, descricao: "  COMPRA DE\n LIMÃO  " },
    { codigo: 102, valor: 10, data: "2026-08-28 16:00:00", codFilial: 10, observacao: "   " },
    { codigo: 103, valor: 10, data: "2026-08-28 16:30:00", codFilial: 10 },
    { codigo: 104, valor: 10, data: "2026-08-28 17:00:00", codFilial: 11, motivo: "Outra filial" },
    { valor: 10, data: "2026-08-28 18:00:00", codFilial: 10, motivo: "Sem identificador do PDV" },
    { codigo: 105, valor: 10, data: "2026-08-28 19:00:00", codFilial: 10, observacao: "x".repeat(500) },
    { codigo: 106, valor: 10, data: "2026-08-28 19:30:00", codFilial: 10, motivo: 7 },
  ];
  const reasons = parsePdvWithdrawalReasons({ withdrawals: { data: withdrawals }, filialId: "10" });
  assert.deepEqual([...reasons.keys()], ["101", "105"]);
  assert.equal(reasons.get("101"), "COMPRA DE LIMÃO");
  assert.equal(reasons.get("105")?.length, 200);
  const movement = parsePdvCashMovements({ withdrawals, supplies: [], paymentMethods: [], date: "2026-08-28", filialId: "10" }).find((row) => row.id === "101");
  assert.equal(movement?.amountCents, 2_000);
  assert.equal(movement?.pdvReason, "COMPRA DE LIMÃO");
  assert.equal(parsePdvCashMovements({ withdrawals, supplies: [], paymentMethods: [], date: "2026-08-28", filialId: "10" }).find((row) => row.id === "102")?.pdvReason, null);
});

test("preserva a descrição automática do suprimento para a lista de classificação", () => {
  const [supply] = parsePdvCashMovements({
    date: "2026-11-02",
    filialId: "17343",
    paymentMethods: [],
    withdrawals: [],
    supplies: [{
      codigo: 6569516,
      codloja: 17343,
      codusuario: 674192,
      codformapgto: 0,
      dtmovimento: "2026-11-02T16:02:07",
      valor: 40,
      descricao: "Supr. no.1491",
      isCancelado: false,
    }],
  });
  assert.equal(supply.pdvDescription, "Supr. no.1491");
  assert.equal(supply.pdvReason, undefined);
});

test("review: strict movement and payment catalog envelopes require exact valid numeric totals", () => {
  const base = { date: "2026-11-28", filialId: "101", strict: true, withdrawals: [], supplies: [], paymentMethods: [] };
  for (const source of ["withdrawals", "supplies", "paymentMethods"] as const) {
    for (const count of ["1", "invalid", "", null, -1, 0.5, 1, "9007199254740992"]) {
      for (const field of ["totalCount", "totalRecords"]) {
        assert.throws(() => parsePdvCashMovements({ ...base, [source]: { data: [], [field]: count } }), error => error instanceof PdvSourceStageError && error.reasonCode === "MOVEMENT_ENVELOPE_INCOMPLETE");
      }
    }
    assert.deepEqual(parsePdvCashMovements({ ...base, [source]: { data: [], totalCount: "0", totalRecords: 0 } }), []);
  }
  assert.throws(() => parsePdvCashMovements({ ...base, paymentMethods: { data: [{ codigo: 1, nome: "DINHEIRO" }], totalCount: 0 } }), error => error instanceof PdvSourceStageError && error.reasonCode === "MOVEMENT_ENVELOPE_INCOMPLETE");
  assert.deepEqual(parsePdvCashMovements({ ...base, strict: false, supplies: { data: [], totalCount: "1" } }), []); // existing permissive consumers unchanged
});


test("since-date strict validates and deduplicates the entire scoped batch before selecting13 or14",()=>{
  for(const kind of ["withdrawals","supplies"] as const){
    const row=(codigo:number,day:string)=>({codigo,codloja:101,codusuario:42,codformapgto:kind==="supplies"?0:1,terminal_id:"A",dtmovimento:`2026-12-${day}T15:00:00`,valor:Number(day)});
    const next=row(2,"14"),base={strict:true,date:"2026-12-13",filialId:"101",paymentMethods:[{codigo:1,nome:"DINHEIRO"}],withdrawals:[],supplies:[],[kind]:[row(1,"13"),next,{...next},{codigo:99,codloja:202,dtmovimento:"unknown",valor:"invalid"}]};
    const current=parsePdvCashMovements(base);assert.equal(current.length,1);assert.equal(current[0].id,"1");assert.equal(current[0].date,"2026-12-13");assert.equal(current[0].amountCents,1300);
    const future=parsePdvCashMovements({...base,date:"2026-12-14"});assert.equal(future.length,1);assert.equal(future[0].id,"2");assert.equal(future[0].amountCents,1400);
  }
});

test("since-date strict never discards uninterpretable own data as another day or invalid foreign filial",()=>{
  for(const kind of ["withdrawals","supplies"] as const){
    const row={codigo:1,codloja:101,codusuario:42,codformapgto:kind==="supplies"?0:1,dtmovimento:"2026-12-13T15:00:00",valor:40};
    const base={strict:true,date:"2026-12-13",filialId:"101",paymentMethods:[{codigo:1,nome:"DINHEIRO"}],withdrawals:[],supplies:[]};
    const invalid=[{dtmovimento:"unknown"},{dtmovimento:"2026-12-14Tinvalid"},{dtmovimento:"2026-02-30T15:00:00"},{dtmovimento:undefined,dtabertura:"2026-12-14T15:00:00"},{data:"unknown",dtmovimento:"2026-12-14T15:00:00"},...([null,"",-1,"invalid",Number.MAX_VALUE].map(valor=>({valor}))),{dtmovimento:"2026-12-14T15:00:00",valor:"invalid"}];
    for(const patch of invalid)assert.throws(()=>parsePdvCashMovements({...base,[kind]:[{...row,...patch}]}),error=>error instanceof PdvSourceStageError&&error.reasonCode==="MOVEMENT_COVERAGE_INCOMPLETE");
    assert.equal(parsePdvCashMovements({...base,[kind]:[{...row,dtmovimento:"13/12/2026 15:00:00",valor:"0"}]})[0].amountCents,0);
    for(const codloja of [null,"",-1,"unknown"])assert.throws(()=>parsePdvCashMovements({...base,[kind]:[{...row,codloja}]}),error=>error instanceof PdvSourceStageError&&error.reasonCode==="MOVEMENT_FILIAL_MISSING");
  }
});

test("since-date strict rejects conflicting provider IDs across days and wholly outside the selected day",()=>{
  for(const kind of ["withdrawals","supplies"] as const){
    const row={codigo:1,codloja:101,codusuario:42,codformapgto:kind==="supplies"?0:1,dtmovimento:"2026-12-13T15:00:00",valor:40};
    const base={strict:true,date:"2026-12-13",filialId:"101",paymentMethods:[{codigo:1,nome:"DINHEIRO"}],withdrawals:[],supplies:[]};
    for(const values of [[row,{...row,dtmovimento:"2026-12-14T15:00:00"}],[{...row,dtmovimento:"2026-12-14T15:00:00"},{...row,dtmovimento:"2026-12-14T15:00:00",valor:41}]])
      assert.throws(()=>parsePdvCashMovements({...base,[kind]:values}),error=>error instanceof PdvSourceStageError&&error.reasonCode==="MOVEMENT_IDENTITY_CONFLICT");
  }
});


test("strict monetary syntax is checked before normalization even on a later day, while valid decimals zero and legacy stay compatible",()=>{
  for(const kind of ["withdrawals","supplies"] as const){
    const base={strict:true,date:"2026-12-13",filialId:"101",paymentMethods:[{codigo:1,nome:"DINHEIRO"}],withdrawals:[],supplies:[]};
    const row={codigo:1,codloja:101,codusuario:42,codformapgto:kind==="supplies"?0:1,dtmovimento:"2026-12-13T15:00:00",valor:"40"};
    for(const day of ["13","14"])for(const valor of ["1,2.3","1.2.3","1,2,3","   ","1.23,45","1234.567,89","1.234.56,78","1,234.56","1e3","0x10"])
      assert.throws(()=>parsePdvCashMovements({...base,[kind]:[{...row,valor,dtmovimento:`2026-12-${day}T15:00:00`}]}),error=>error instanceof PdvSourceStageError&&error.reasonCode==="MOVEMENT_COVERAGE_INCOMPLETE");
    for(const[valor,cents]of [[0,0],[40.5,4050],["0",0],["0,00",0],["0.00",0],["40",4000],["40,50",4050],["40.50",4050],[" 40,50 ",4050],["1.234,56",123456],["12.345.678,90",1234567890],["1.234",123]]as const){
      assert.equal(parsePdvCashMovements({...base,[kind]:[{...row,valor}]})[0].amountCents,cents);
      assert.deepEqual(parsePdvCashMovements({...base,[kind]:[{...row,valor,dtmovimento:"2026-12-14T15:00:00"}]}),[]);
    }
    assert.equal(parsePdvCashMovements({...base,strict:false,[kind]:[{...row,valor:"1,2.3"}]})[0].amountCents,123);
  }
});
