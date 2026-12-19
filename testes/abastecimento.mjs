import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import ts from "typescript"
function carregar(arquivo, dependencias={}){
 const src=readFileSync(new URL("../lib/"+arquivo+".ts",import.meta.url),"utf8")
 const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText
 const mod={}
 Function("exports","require",js)(mod,n=>dependencias[n])
 return mod
}
const c=carregar("compras")
const t=carregar("transferencias",{"./compras":c})
const gin={id:"g",name:"Gin London Dry",grp:"bebidas",category:"Gin",min_qty:10,pack:6,active:true,legacy_key:"x"}
const hoje=new Date("2026-12-19T14:00:00-03:00")
test("vazio bloqueia apenas bebidas com mínimo",()=>{
 assert.equal(c.naoContados([gin,{...gin,grp:"copos"},{...gin,min_qty:0}],new Map()).length,1)
 assert.equal(c.calc(gin,{}).falta,0)
 assert.equal(c.calc(gin,{b:0}).falta,10)
 assert.equal(c.calc(gin,{e:0}).crit,true)
})
test("unidades fracionadas, sem arredondar por caixa",()=>{
 assert.equal(c.calc(gin,{e:1.5,b:1.2}).falta,7.3)
 assert.equal(c.calc(gin,{e:11}).falta,0)
 assert.equal(c.calc({...gin,min_qty:0.3},{e:0.1,b:0.2}).falta,0)
})
test("CEASA usa o pedido digitado",()=>assert.equal(c.pedidoLoja([{...gin,grp:"ceasa"}],new Map([["g",{q:3.5}]]))[0].un,3.5))
test("excesso exige os dois limites",()=>{
 assert.equal(c.calc({...gin,min_qty:1},{e:3}).over,false)
 assert.equal(c.calc(gin,{e:30}).over,true)
})
test("idade em São Paulo e aviso no texto",()=>{
 assert.equal(c.avisoContagemVelha("2026-12-17T12:00:00Z",hoje),"")
 const aviso=c.avisoContagemVelha("2026-12-17T01:00:00Z",hoje)
 assert.match(c.listaText("Bar",[],"Manual",hoje,aviso),/3 dias/)
})
test("colagem exige confirmação e identifica repetição",()=>{
 const linhas=c.semPalpite(c.parsePaste([gin],"Gin London Dry\t1,5\t0\nGin London Dry\t2\nGin London Dr\t1"))
 assert.equal(linhas[0].v.e,1.5)
 assert.equal(linhas[2].id,"")
 assert.ok(c.repetidos(linhas).has("g"))
})
test("transferência protege mínimo, atende zerado, exclui Mercearia e contagem velha",()=>{
 const casas=["alma","recreio","giuli","malibu","mercearia"].map((theme,j)=>({theme,id:String(j),countedAt:j===3?"2026-12-15":hoje.toISOString()}))
 const itens=casas.map(({id})=>({...gin,id,unit_id:id,name:"Nome "+id}))
 const saldos=new Map([16,2,0,100,100].map((e,j)=>[String(j),{e}]))
 const calcular=()=>t.sugerirTransferencias(casas,itens,saldos,hoje).sugestoes.map(x=>[x.from,x.to,x.qty])
 assert.deepEqual(calcular(),[["0","2",6]])
 itens[2].legacy_key="outro"
 assert.deepEqual(calcular(),[["0","1",6]])
})
