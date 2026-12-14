import { z } from 'zod';
import { BarcodeValidator } from '../../src/lib/barcode/barcode-validator';
import { digest, MAX_CATALOG_BODY_BYTES, stableJson } from './payment-cli-catalog-product-contract';
import { openCatalogOperation, type CatalogJournalEntry } from './payment-cli-catalog-product-journal';
import { PaymentCliError, paymentCliFetch } from './payment-cli-transport';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,170}$/);
const name = z.string().min(2).max(180).refine(value=>value===value.trim());
const schema = z.object({ version:z.literal(1),workspaceId:z.literal('coala'),targets:z.array(z.object({
  id,gtin:z.string().refine(value=>/^\d+$/.test(value)&&BarcodeValidator.validate(value).ok),baseProductId:id,
  expectedBrand:name,oldName:name,newName:name,
}).strict()).min(1).max(2) }).strict().refine(value=>new Set(value.targets.map(target=>target.id)).size===value.targets.length
  &&new Set(value.targets.map(target=>target.gtin)).size===value.targets.length);
type Target = z.infer<typeof schema>['targets'][number];
type Options = {mode:'dry-run'|'apply';journalDir:string;getToken:()=>Promise<string>;fetcher?:typeof fetch};

async function json(response:Response) {
  try {
    if(!response.body)throw new Error();const reader=response.body.getReader();const chunks:Uint8Array[]=[];let length=0;
    try {while(true){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>MAX_CATALOG_BODY_BYTES)throw new Error();chunks.push(part.value);}}
    finally {await reader.cancel().catch(()=>undefined);}
    const value=JSON.parse(Buffer.concat(chunks,length).toString('utf8'));
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();return value as Record<string,unknown>;
  }catch{throw new PaymentCliError('Resposta de produto inválida ou acima do limite; conteúdo omitido.');}
}
function otherFieldsHash(value:Record<string,unknown>) {
  return digest(stableJson(Object.fromEntries(Object.entries(value).filter(([key])=>!['baseName','updatedAt','updatedBy'].includes(key)))));
}
async function read(target:Target,workspaceId:string,token:string,fetcher:typeof fetch) {
  const response=await paymentCliFetch(`https://op.coalashakes.com/api/registry/products/${target.id}`,{method:'GET',headers:{Authorization:`Bearer ${token}`}},fetcher);
  if(!response.ok)throw new PaymentCliError('Produto não autorizado/encontrado para renomear; nenhum novo envio permitido.');
  const current=await json(response);
  if(current.id!==target.id||current.workspaceId!==workspaceId||current.gtin!==target.gtin||current.barcode!==target.gtin
    ||current.baseProductId!==target.baseProductId||current.brand!==target.expectedBrand
    ||![target.oldName,target.newName].includes(String(current.baseName)))throw new PaymentCliError('Identidade ou nome anterior do produto diverge do manifesto; ajuste interrompido.');
  return {name:current.baseName as string,otherHash:otherFieldsHash(current)};
}

/** Fixed single-field PATCH only; preserves opaque images/all other fields and never retries an uncertain write. */
export async function catalogProductRename(value:unknown,options:Options) {
  const parsed=schema.safeParse(value);
  if(!parsed.success||!['dry-run','apply'].includes(options.mode))throw new PaymentCliError('Manifesto/modo de renomeação inválido; nenhum produto autenticado ou alterado.');
  const manifest=parsed.data,manifestHash=digest(stableJson({operation:'catalog-product-rename',...manifest}));
  const operation=await openCatalogOperation(options.journalDir,manifestHash);
  try {
    const journal=await operation.load(),token=await options.getToken(),fetcher=options.fetcher??fetch;
    if(Object.keys(journal.entries).some(gtin=>!manifest.targets.some(target=>target.gtin===gtin)))throw new PaymentCliError('Journal contém alvo fora da renomeação.');
    const plans:{target:Target;before:Awaited<ReturnType<typeof read>>;previous:CatalogJournalEntry|undefined}[]=[];
    for(const target of manifest.targets){
      const before=await read(target,manifest.workspaceId,token,fetcher);
      const previous=journal.entries[target.gtin];
      if(previous?.id&&previous.id!==target.id)throw new PaymentCliError('Journal diverge do produto alvo.');
      plans.push({target,before,previous});
    }
    const summarize=()=>plans.map(plan=>({id:plan.target.id,gtin:plan.target.gtin,oldName:plan.before.name,newName:plan.target.newName,
      otherFieldsSha256:plan.before.otherHash,action:plan.before.name===plan.target.newName?'already_verified':'rename'}));
    if(options.mode==='dry-run')return {mode:options.mode,ready:true,targets:summarize()};
    for(const plan of plans)if(plan.previous&&(plan.previous.payloadHash!==plan.before.otherHash||plan.before.name!==plan.target.newName)){
      return {mode:options.mode,status:'review_required',targets:summarize(),entries:journal.entries};
    }
    for(const {target,before} of plans){
      if(before.name===target.newName){journal.entries[target.gtin]={status:'verified',id:target.id,payloadHash:before.otherHash};await operation.save(journal);continue;}
      journal.entries[target.gtin]={status:'posting',id:target.id,payloadHash:before.otherHash};await operation.save(journal);
      try {
        const response=await paymentCliFetch(`https://op.coalashakes.com/api/registry/products/${target.id}`,{method:'PATCH',
          headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({baseName:target.newName})},fetcher);
        if(!response.ok||(await json(response)).ok!==true)throw new Error();
      }catch{
        journal.entries[target.gtin].status='uncertain';await operation.save(journal);
      }
      try {
        const after=await read(target,manifest.workspaceId,token,fetcher);
        if(after.name!==target.newName||after.otherHash!==before.otherHash)throw new Error();
        journal.entries[target.gtin].status='verified';await operation.save(journal);
      }catch{
        journal.entries[target.gtin].status='uncertain';await operation.save(journal);
        return {mode:options.mode,status:'review_required',targets:summarize(),entries:journal.entries};
      }
    }
    return {mode:options.mode,status:'verified',targets:summarize(),entries:journal.entries};
  }catch(error){if(error instanceof PaymentCliError)throw error;throw new PaymentCliError('Renomeação não pôde ser confirmada; confira journal sem reenviar ou desfazer alterações concorrentes.');}
  finally{await operation.close();}
}
