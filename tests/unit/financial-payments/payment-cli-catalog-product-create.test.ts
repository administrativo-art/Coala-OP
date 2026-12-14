import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BarcodeValidator } from '../../../src/lib/barcode/barcode-validator';
import { catalogProductCreate } from '../../../scripts/financial/payment-cli-catalog-product-create';
import { CATALOG_IMAGE_URLS, digest, MAX_CATALOG_IMAGE_BYTES, type CatalogProductManifest, type CatalogProductInput } from '../../../scripts/financial/payment-cli-catalog-product-contract';
import { openCatalogOperation } from '../../../scripts/financial/payment-cli-catalog-product-journal';
import { mainCatalogReadRequest } from '../../../scripts/financial/payment-cli-catalog-read';

const png = Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]), jpeg = Buffer.from([255,216,255,1,2,3,4]);
const validGtin = (prefix: string) => Array.from({ length:10 },(_,i)=>`${prefix}${i}`).find(code=>BarcodeValidator.validate(code).ok)!;
function manifest(): CatalogProductManifest {
  return { version:1, workspaceId:'coala', products:[png,jpeg].map((bytes,index): CatalogProductInput=>({
    baseName:`SYNTHETIC FLAVOR ${index}`, brand:'SYNTHETIC', barcode:validGtin(`78912345678${index}`), gtin:validGtin(`78912345678${index}`),
    baseProductId:`base_${index}`, operationalCategoryId:'category_test', operationalCategoryName:'Categoria Teste', operationalDestination:'stock',
    category:'Volume', packageType:'Bag', packageSize:5, unit:'l', multiplo_caixa:4, rotulo_caixa:'Caixa', defaultCountingUnit:'package',
    countingInstruction:'Contar bags. Cada caixa contém4bags de5L.', ncm:'00000000', cest:'0000000',
    expectedBase:{name:`BASE ${index}`,category:'Volume',unit:'mL'},
    image:{sourceUrl:CATALOG_IMAGE_URLS[index],sha256:digest(bytes),expectedBytes:bytes.length,mimeType:index===0?'image/png':'image/jpeg'},
  })) };
}
type Product = Record<string, unknown>;
function fake(input = manifest(), options: { throwPost?:number; throwAfterSave?:boolean; tamperReadback?:boolean; badBase?:boolean; badCategory?:boolean; truncated?:boolean; legacyBase?:boolean; baseApiStatus?:number; baseApiMismatch?:boolean; baseApiForeign?:boolean } = {}) {
  const docs = new Map<string,Product>(), events: string[]=[]; let posts=0,auth=0,images=0;
  const catalogRead = async (query: {kind:string;value:string;cursor?:string;projection?:string}) => {
    events.push(query.kind+':'+query.value);
    if (query.kind==='catalog-base-id') {
      assert.equal(query.projection,'create-preflight'); const product=input.products.find(row=>row.baseProductId===query.value)!;
      return {results:[{id:query.value,...(!options.legacyBase?{workspaceId:options.badBase?'foreign':'coala'}:{}),...product.expectedBase}],truncated:false,nextCursor:null};
    }
    if (query.kind==='catalog-category-id') return {results:[{id:query.value,workspaceId:'coala',name:'Categoria Teste',destination:options.badCategory?'other':'stock'}],truncated:false,nextCursor:null};
    assert.equal(query.projection,'create-preflight');
    if (options.truncated) return {results:[],truncated:true,nextCursor:'repeated_cursor'};
    const field:Record<string,string>={'catalog-product-barcode':'barcode','catalog-product-gtin':'gtin','catalog-product-codigo-barras':'codigo_barras'};
    const results=[...docs.values()].filter(doc=>query.kind==='catalog-product-base'?doc.baseProductId===query.value:
      query.kind==='catalog-product-brands'?JSON.parse(query.value).includes(doc.brand):query.kind==='catalog-product-barcodes-array'?Array.isArray(doc.barcodes)&&doc.barcodes.includes(query.value):doc[field[query.kind]]===query.value);
    return {results,truncated:false,nextCursor:null};
  };
  const imageFetcher:typeof fetch=async(url,init)=>{
    images++;assert.equal(init?.headers,undefined);assert.equal(init?.redirect,'error'); events.push('image');
    const index=CATALOG_IMAGE_URLS.indexOf(String(url) as typeof CATALOG_IMAGE_URLS[number]);assert.ok(index>=0);
    return new Response(index===0?png:jpeg,{headers:{'content-type':index===0?'image/png':'image/jpeg'}});
  };
  const fetcher:typeof fetch=async(url,init)=>{
    assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer SYNTHETIC_TOKEN');
    if(init?.method==='POST') {
      assert.equal(url,'https://op.coalashakes.com/api/registry/products');posts++;events.push('post');
      assert.ok(events.includes(`catalog-base-id:${input.products.at(-1)!.baseProductId}`),'both products preflighted before POST');
      if(options.throwPost===posts&&!options.throwAfterSave)throw new Error('SECRET_TRANSPORT');
      const payload=JSON.parse(String(init.body));assert.equal(payload.workspaceId,undefined);assert.equal(payload.id,undefined);assert.equal(payload.expectedBase,undefined);assert.equal(payload.image,undefined);assert.equal(payload.imagem_url,undefined);
      const id=`created_${posts}`;docs.set(id,{...payload,id,workspaceId:'coala'});
      if(options.throwPost===posts)throw new Error('SECRET_AFTER_SAVE');
      return Response.json({id},{status:201});
    }
    assert.equal(init?.method,'GET'); const id=String(url).split('/').at(-1)!;
    if(String(url).includes('/api/registry/base-products/')) {
      events.push('legacy-base-get'); const product=input.products.find(row=>row.baseProductId===id)!;
      if(options.baseApiStatus)return new Response('SECRET_SERVER_BODY',{status:options.baseApiStatus});
      return Response.json({id,...product.expectedBase,...(options.baseApiMismatch?{name:'OTHER BASE'}:{}),...(options.baseApiForeign?{workspaceId:'foreign'}:{}),lastEffectivePrice:{cost:'SECRET_COST'}});
    }
    const doc=docs.get(id);
    return doc?Response.json({...doc,...(options.tamperReadback?{packageSize:2}:{})}):new Response(null,{status:404});
  };
  return {docs,events,catalogRead,imageFetcher,fetcher,posts:()=>posts,images:()=>images,getToken:async()=>{auth++;assert.ok(images>=input.products.length&&images%input.products.length===0);return'SYNTHETIC_TOKEN';},auth:()=>auth};
}
async function directory() {return mkdtemp(join(tmpdir(),'coala-catalog-create-'));}

test('dry-run validates both images before auth, projects summary/conversion and never posts',async()=>{
  const dir=await directory(), input=manifest(), f=fake(input);
  try { const result=await catalogProductCreate(input,{...f,mode:'dry-run',journalDir:dir,projectId:'demo-cli'});
    assert.equal(f.auth(),1);assert.equal(f.posts(),0);assert.equal(result.products[0].baseContent,5000);assert.equal(result.products[0].boxBaseContent,20000);
    assert.doesNotMatch(JSON.stringify(result),/data:image|base64|SYNTHETIC_TOKEN/);assert.deepEqual(await readdir(dir),[]);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('apply sends one POST per product, journals IDs/readback and second apply does not repeat',async()=>{
  const dir=await directory(), input=manifest(), f=fake(input);
  try {const result=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});
    assert.ok('status' in result);assert.equal('status' in result?result.status:undefined,'verified');assert.equal(f.posts(),2);assert.equal(f.docs.size,2);
    const files=await readdir(dir);assert.equal(files.length,1);const path=join(dir,files[0]);assert.equal((await stat(path)).mode&0o777,0o600);
    const journal=JSON.parse(await readFile(path,'utf8'));assert.equal(journal.entries[input.products[0].gtin].id,'created_1');assert.equal(journal.entries[input.products[1].gtin].status,'verified');
    const repeated=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});assert.ok('status' in repeated);assert.equal('status' in repeated?repeated.status:undefined,'verified');assert.equal(f.posts(),2);
    assert.doesNotMatch(await readFile(path,'utf8'),/base64|SYNTHETIC_TOKEN/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('strict manifest/images fail before auth and never emit raw errors or credentials',async()=>{
  const dir=await directory();try{
    for(const changed of [{cost:999},{id:'arbitrary'},{imageUrl:'data:image/png;base64,SECRET'}]) {
      const input=manifest(),f=fake(input);Object.assign(input.products[0],changed);
      await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}),error=>!String(error).includes('SECRET'));
      assert.equal(f.auth(),0);assert.equal(f.images(),0);assert.equal(f.posts(),0);
    }
    const input=manifest(),f=fake(input);input.products[1].image.sha256='f'.repeat(64);
    await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}));assert.equal(f.auth(),0);assert.equal(f.posts(),0);
    const bytes=Buffer.alloc(MAX_CATALOG_IMAGE_BYTES);png.copy(bytes);const large=manifest();large.products=[large.products[0]];large.products[0].image={...large.products[0].image,expectedBytes:bytes.length,sha256:digest(bytes)};
    const big=fake(large);await assert.rejects(catalogProductCreate(large,{...big,imageFetcher:async()=>new Response(bytes,{headers:{'content-type':'image/png'}}),mode:'apply',journalDir:dir,projectId:'demo-cli'}));assert.equal(big.auth(),0);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('incomplete pagination, explicit foreign base workspace and wrong category block both POSTs',async()=>{
  for(const options of [{truncated:true},{badBase:true},{badCategory:true}]) {const dir=await directory(),input=manifest(),f=fake(input,options);
    try {await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}));assert.equal(f.posts(),0);}
    finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('uncertain response reconciles one created product without retry; no visible result remains blocked',async()=>{
  for(const saved of [true,false]){const dir=await directory(),input=manifest(),f=fake(input,{throwPost:1,throwAfterSave:saved});
    try{const result=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});
      assert.ok('status' in result);assert.equal('status' in result?result.status:undefined,saved?'verified':'review_required');assert.equal(f.posts(),saved?2:1);
      if(!saved){const again=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});assert.ok('status' in again);assert.equal('status' in again?again.status:undefined,'review_required');assert.equal(f.posts(),1);}
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('partial success and mismatched readback preserve IDs/documents without rollback or resend',async()=>{
  for(const options of [{throwPost:2},{tamperReadback:true}]){const dir=await directory(),input=manifest(),f=fake(input,options);
    try{const result=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});assert.ok('status' in result);assert.equal('status' in result?result.status:undefined,'review_required');
      assert.equal(f.docs.size,1);const journal=JSON.parse(await readFile(join(dir,(await readdir(dir))[0]),'utf8'));assert.equal(journal.entries[input.products[0].gtin].id,'created_1');
      assert.doesNotMatch(JSON.stringify(result),/SECRET|base64|data:image/);
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('alias conflicts and local operation lock stop creation before mutation',async()=>{
  const dir=await directory(),input=manifest(),f=fake(input);f.docs.set('alias_existing',{id:'alias_existing',barcode:'other',barcodes:[input.products[0].gtin],brand:'other'});
  try{await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}));assert.equal(f.posts(),0);
    const operation=await openCatalogOperation(dir,'a'.repeat(64));try{await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}));}finally{await operation.close();}
    assert.equal(f.posts(),0);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('reader alias filters and preflight projections are server-limited and omit photos/cost fields',()=>{
  for(const[kind,field,op]of[['catalog-product-gtin','gtin','EQUAL'],['catalog-product-codigo-barras','codigo_barras','EQUAL'],['catalog-product-barcodes-array','barcodes','ARRAY_CONTAINS']]){
    const request=mainCatalogReadRequest({projectId:'demo-cli',kind,value:manifest().products[0].gtin,limit:10,projection:'create-preflight'});assert.ok('body'in request);assert.ok(request.body);
    assert.equal(request.body.structuredQuery.limit,11);assert.deepEqual(request.body.structuredQuery.where,{fieldFilter:{field:{fieldPath:field},op,value:{stringValue:manifest().products[0].gtin}}});
    const projection=JSON.stringify(request.body.structuredQuery.select);assert.match(projection,/workspaceId/);assert.doesNotMatch(projection,/imageUrl|cost|ncm|cest/);
  }
  const base=mainCatalogReadRequest({projectId:'demo-cli',kind:'catalog-base-id',value:'base_0',projection:'create-preflight'});assert.ok('body'in base);assert.ok(base.body);assert.match(JSON.stringify(base.body),/workspaceId/);assert.doesNotMatch(JSON.stringify(base.body),/lastEffectivePrice/);
});


test('legacy global base is verified by exact authorized GET without inventing workspace; refusals/mismatch block',async()=>{
  const input=manifest();
  for(const options of [{legacyBase:true},{legacyBase:true,baseApiStatus:403},{legacyBase:true,baseApiStatus:404},{legacyBase:true,baseApiMismatch:true},{legacyBase:true,baseApiForeign:true}]) {
    const dir=await directory(),f=fake(input,options);
    try {
      if(Object.keys(options).length===1) {
        const result=await catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'});
        assert.ok('status'in result);assert.equal('status'in result?result.status:undefined,'verified');assert.equal(f.posts(),2);
        assert.ok(result.products.every(product=>product.baseScopeEvidence==='legacy_global_catalog_authorized'));
        const journal=JSON.parse(await readFile(join(dir,(await readdir(dir))[0]),'utf8'));
        assert.equal(journal.entries[input.products[0].gtin].baseScopeEvidence,'legacy_global_catalog_authorized');
        assert.doesNotMatch(JSON.stringify(result),/SECRET_COST/);
      } else { await assert.rejects(catalogProductCreate(input,{...f,mode:'apply',journalDir:dir,projectId:'demo-cli'}));assert.equal(f.posts(),0); }
      assert.ok(f.events.includes('legacy-base-get'));
    } finally {await rm(dir,{recursive:true,force:true});}
  }
});
