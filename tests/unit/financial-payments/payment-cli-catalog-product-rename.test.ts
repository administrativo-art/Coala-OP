import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BarcodeValidator } from '../../../src/lib/barcode/barcode-validator';
import { catalogProductRename } from '../../../scripts/financial/payment-cli-catalog-product-rename';

const validGtin=(prefix:string)=>Array.from({length:10},(_,i)=>`${prefix}${i}`).find(code=>BarcodeValidator.validate(code).ok)!;
function setup(scenario:'success'|'identity'|'timeout-saved'|'timeout-unsaved'|'concurrent') {
  const input={version:1,workspaceId:'coala',targets:[0,1].map(index=>({id:`synthetic_${index}`,gtin:validGtin(`78912345678${index}`),
    baseProductId:`base_${index}`,expectedBrand:'SYNTHETIC',oldName:`OLD ${index}`,newName:`New ${index} | Synthetic`}))};
  const docs=new Map(input.targets.map(target=>[target.id,{id:target.id,workspaceId:'coala',gtin:target.gtin,barcode:target.gtin,
    baseProductId:target.baseProductId,brand:target.expectedBrand,baseName:target.oldName,unit:'l',packageSize:5,
    imageUrl:'data:image/png;base64,OPAQUE_IMAGE',ncm:'00000000',cest:'0000000',cost:123,updatedAt:'before',updatedBy:'previous'}]));
  const before=structuredClone([...docs.values()]);let patches=0;const preflight=new Set<string>();
  if(scenario==='identity')docs.get(input.targets[1].id)!.baseProductId='another_base';
  const fetcher:typeof fetch=async(url,request)=>{
    const target=input.targets.find(row=>String(url)===`https://op.coalashakes.com/api/registry/products/${row.id}`);assert.ok(target);
    assert.equal((request?.headers as Record<string,string>).Authorization,'Bearer SYNTHETIC_TOKEN');assert.equal(request?.redirect,'error');
    const doc=docs.get(target.id)!;
    if(request?.method==='GET'){if(!patches)preflight.add(target.id);return Response.json(doc);}
    assert.equal(request?.method,'PATCH');assert.equal(preflight.size,2,'both targets must be checked before any PATCH');patches++;
    assert.ok(request.body);assert.deepEqual(JSON.parse(String(request.body)),{baseName:target.newName});
    if(scenario==='timeout-unsaved')throw new Error('SECRET_TRANSPORT');
    doc.baseName=target.newName;doc.updatedAt='after';doc.updatedBy='current';
    if(scenario==='concurrent')doc.cost=999;
    if(scenario==='timeout-saved')throw new Error('SECRET_TRANSPORT');
    return Response.json({ok:true});
  };
  return {input,docs,before,fetcher,patches:()=>patches};
}

test('rename checks both identities, PATCHes only baseName, verifies opaque fields and never retries uncertainty or rolls back concurrency',async()=>{
  for(const scenario of ['success','identity','timeout-saved','timeout-unsaved','concurrent'] as const){
    const dir=await mkdtemp(join(tmpdir(),'coala-catalog-rename-')),f=setup(scenario);
    const options={mode:'apply' as const,journalDir:dir,getToken:async()=>'SYNTHETIC_TOKEN',fetcher:f.fetcher};
    try{
      if(scenario==='identity'){
        await assert.rejects(catalogProductRename(f.input,options),error=>!String(error).includes('SECRET'));
        assert.equal(f.patches(),0);assert.equal(f.docs.get(f.input.targets[0].id)!.baseName,f.input.targets[0].oldName);continue;
      }
      const dry=await catalogProductRename(f.input,{...options,mode:'dry-run'});assert.equal('ready'in dry&&dry.ready,true);assert.equal(f.patches(),0);
      const result=await catalogProductRename(f.input,options);const verified=scenario==='success'||scenario==='timeout-saved';
      assert.equal('status'in result&&result.status,verified?'verified':'review_required');assert.equal(f.patches(),verified?2:1);
      assert.doesNotMatch(JSON.stringify(result),/OPAQUE_IMAGE|SECRET|SYNTHETIC_TOKEN|data:image/);
      const paths=await readdir(dir);assert.equal(paths.length,1);const journalPath=join(dir,paths[0]);assert.equal((await stat(journalPath)).mode&0o777,0o600);
      assert.doesNotMatch(await readFile(journalPath,'utf8'),/OPAQUE_IMAGE|SECRET|SYNTHETIC_TOKEN|data:image/);
      if(verified){for(const original of f.before){const after=f.docs.get(original.id)!;assert.equal(after.baseName,f.input.targets.find(row=>row.id===original.id)!.newName);
        assert.deepEqual({...after,baseName:original.baseName,updatedAt:original.updatedAt,updatedBy:original.updatedBy},original);}}
      if(scenario==='concurrent')assert.equal(f.docs.get(f.input.targets[0].id)!.cost,999,'do not undo concurrent changes');
      const again=await catalogProductRename(f.input,options);assert.equal('status'in again&&again.status,verified?'verified':'review_required');assert.equal(f.patches(),verified?2:1);
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});
