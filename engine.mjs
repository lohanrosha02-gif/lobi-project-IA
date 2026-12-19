import { MODELS } from './core.mjs';
import { createLlamaEngine } from './llama.mjs';
// Modelos abertos executados no navegador. Nenhuma API de inferência remota.
const CDN = ['https://esm.run/@mlc-ai/web-llm@0.2.89','https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm'];
let modulePromise;
async function importWebLLM(){
  if(!modulePromise)modulePromise=(async()=>{let error;for(const path of CDN){try{return await import(path)}catch(e){error=e}}throw error||new Error('Não foi possível carregar o motor de IA.')})().catch(e=>{modulePromise=undefined;throw e});
  return modulePromise;
}
export async function createCpuEngine(onProgress,WorkerClass=globalThis.Worker){
  if(!WorkerClass)throw new Error('Este navegador não suporta Web Workers.');
  return new Promise((resolve,reject)=>{
    const worker=new WorkerClass(new URL('./cpu-worker.mjs',import.meta.url),{type:'module'});
    let current=null,ready=false,timer;
    const release=()=>{clearTimeout(timer);worker.terminate();};
    const timeout=()=>{clearTimeout(timer);timer=setTimeout(()=>{release();reject(new Error('O download do modelo CPU não respondeu. Tente uma conexão mais estável.'));},180000);}
    const engine={
      generate(messages,onChunk){
        if(current)return Promise.reject(new Error('O modelo já está respondendo.'));
        return new Promise((res,rej)=>{current={res,rej,onChunk};worker.postMessage({type:'generate',messages});});
      },
      interruptGenerate(){worker.postMessage({type:'interrupt'});},
      unload(){if(current){current.rej(new Error('Modelo desativado.'));current=null;}release();}
    };
    worker.onmessage=({data})=>{
      if(data.type==='progress'&&!ready){onProgress(data);timeout();}
      else if(data.type==='ready'){clearTimeout(timer);ready=true;onProgress({progress:1,text:'Modelo CPU pronto.'});resolve({engine,id:'Qwen2.5-0.5B-Instruct-ONNX-CPU'});}
      else if(data.type==='chunk'&&current)current.onChunk(data.text);
      else if(data.type==='done'&&current){const call=current;current=null;call.res(data.text);}
      else if(data.type==='error'){
        if(!ready){release();reject(new Error(data.message));}
        else if(current){const call=current;current=null;call.rej(new Error(data.message));}
      }
    };
    worker.onerror=e=>{release();const error=new Error(e.message||'Falha ao iniciar o Web Worker do modelo CPU.');if(!ready)reject(error);else if(current){const call=current;current=null;call.rej(error);}};
    timeout();worker.postMessage({type:'load'});
  });
}
export async function createLocalEngine(key,onProgress,deps={}) {
  if(key==='llama'||key==='llamaCompact')return (deps.createLlamaEngine??createLlamaEngine)(key,onProgress,deps);
  const createCPU=deps.createCpuEngine??createCpuEngine;
  if(key==='cpu')return createCPU(onProgress);
  const gpu=deps.gpu??globalThis.navigator?.gpu;
  let adapter=null;
  try{adapter=await gpu?.requestAdapter?.();}catch{}
  if(!adapter){onProgress({progress:.01,text:'GPU indisponível: usando o modelo leve no processador.'});return createCPU(onProgress);}
  onProgress({progress:0.01,text:'Carregando o motor WebLLM…'});
  const lib=await (deps.loadModule??importWebLLM)();
  const configs=lib.prebuiltAppConfig?.model_list||[];
  const preferred=MODELS[key]||MODELS.standard;
  const supported=preferred.ids.filter(id=>configs.some(c=>c.model_id===id));
  if(key==='coder' && !supported.length)return createLocalEngine('standard',onProgress,deps);
  const f16=adapter.features?.has?.('shader-f16');
  const id=supported.find(s=>f16?s.includes('q4f16'):s.includes('q4f32'))||supported.find(s=>!s.includes('q4f16')||f16);
  if(!id){onProgress({progress:.01,text:'Modelo GPU incompatível: usando o modelo CPU.'});return createCPU(onProgress);}
  const engine=await lib.CreateMLCEngine(id,{initProgressCallback:onProgress},{context_window_size:4096});
  return {engine,id};
}
export async function streamAnswer(engine,messages,onChunk,shouldStop=()=>false) {
  if(engine.generate)return String(await engine.generate(messages,text=>{if(!shouldStop())onChunk(text)})).trim();
  const chunks=await engine.chat.completions.create({messages,stream:true,max_tokens:650,temperature:0.65,top_p:0.9});
  let full='';
  for await(const chunk of chunks){
    if(shouldStop()){ engine.interruptGenerate?.(); break; }
    const delta=chunk.choices?.[0]?.delta?.content;
    if(typeof delta==='string'&&delta){full+=delta;onChunk(full);}
  }
  return full.trim();
}
