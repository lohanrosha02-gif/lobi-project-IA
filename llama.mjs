// The exact requested model, quantized for local inference. No remote inference API.
const WLLAMA = 'https://cdn.jsdelivr.net/npm/@wllama/wllama@3.2.3/esm/';
export const LLAMA_REPO = 'QuantFactory/Llama-3.2-3B-Instruct-abliterated-GGUF';
export const LLAMA_FILES = {
  llama: 'Llama-3.2-3B-Instruct-abliterated.Q4_K_M.gguf',
  llamaCompact: 'Llama-3.2-3B-Instruct-abliterated.Q3_K_M.gguf'
};
let modulePromise;
async function loadWllama(){
  if(!modulePromise)modulePromise=import(WLLAMA+'index.js').catch(e=>{modulePromise=undefined;throw e;});
  return modulePromise;
}
export async function createLlamaEngine(key,onProgress,deps={}){
  const file=LLAMA_FILES[key];
  if(!file)throw new Error('Modelo Llama não reconhecido.');
  onProgress({progress:.01,text:'Carregando o motor local Llama…'});
  const {Wllama}=await (deps.loadWllama??loadWllama)();
  let llama=new Wllama({default:WLLAMA+'wasm/wllama.wasm'});
  let gpu=false;
  try{gpu=!!(await (deps.gpu??globalThis.navigator?.gpu)?.requestAdapter?.());}catch{}
  const url='https://huggingface.co/'+LLAMA_REPO+'/resolve/main/'+file;
  const settings={n_ctx:4096,n_gpu_layers:gpu?99:0};
  const progressCallback=({loaded,total})=>{
    const ratio=total>0?Math.min(1,loaded/total):0;
    const detail=total>0?' · '+(loaded/1e9).toFixed(2)+' de '+(total/1e9).toFixed(2)+' GB':'';
    onProgress({progress:.02+.92*ratio,text:ratio>=1?'Inicializando o modelo na memória…':'Baixando Llama'+detail});
  };
  const quotaError=e=>e?.name==='QuotaExceededError'||/quota|disk space|not enough space/i.test(String(e?.message||e));
  let cacheless=false;
  try{
    if(deps.localFile){
      if(deps.localFile.name!==file)throw new Error('Selecione o arquivo '+file+'.');
      onProgress({progress:.94,text:'Inicializando o arquivo GGUF local…'});
      await llama.loadModel([deps.localFile],settings);
      cacheless=true;
    }else{
      onProgress({progress:.02,text:'Baixando ou recuperando o Llama do cache local…'});
      try{await llama.loadModelFromUrl(url,{...settings,progressCallback});}
      catch(e){
        if(!quotaError(e))throw e;
        // Some browsers deny hosted cache storage. Stream the public weights into
        // a temporary Blob instead, without writing to the origin's cache.
        try{await llama.exit();}catch{}
        llama=new Wllama({default:WLLAMA+'wasm/wllama.wasm'});
        cacheless=true;
        onProgress({progress:.03,text:'Limite de cache atingido. Tentando download temporário…'});
        const result=await (deps.fetch??globalThis.fetch)(url);
        if(!result.ok)throw new Error('Download temporário indisponível: HTTP '+result.status);
        const total=Number(result.headers.get('content-length'))||0;
        let received=0;
        const body=result.body?.pipeThrough(new TransformStream({
          transform(chunk,controller){
            received+=chunk.byteLength;
            onProgress({progress:total?.03+.90*Math.min(1,received/total):.03,text:'Download sem cache · '+(received/1e9).toFixed(2)+' GB'});
            controller.enqueue(chunk);
          }
        }));
        const blob=body?await new Response(body).blob():await result.blob();
        if(blob.size<1000000)throw new Error('Os pesos recebidos estão incompletos.');
        onProgress({progress:.94,text:'Inicializando o modelo temporário na memória…'});
        await llama.loadModel([blob],settings);
      }
    }
  }catch(e){
    try{await llama.exit();}catch{}
    if(cacheless||quotaError(e)){
      throw new Error('Armazenamento ou memória do navegador insuficiente. Baixe o GGUF no seu dispositivo e importe o arquivo em Configurações.');
    }
    throw e;
  }
  let controller=null;
  const engine={
    async generate(messages,onChunk){
      if(controller)throw new Error('O modelo já está respondendo.');
      const aborter=new AbortController();controller=aborter;
      let full='';
      try{
        const response=await llama.createChatCompletion({messages,stream:true,max_tokens:650,temperature:.65,top_p:.9,abortSignal:aborter.signal});
        for await(const chunk of response){
          if(aborter.signal.aborted)break;
          const delta=chunk.choices?.[0]?.delta?.content;
          if(typeof delta==='string'&&delta){full+=delta;onChunk(full);}
        }
        return full;
      }catch(e){if(aborter.signal.aborted)return full;throw e;}
      finally{if(controller===aborter)controller=null;}
    },
    interruptGenerate(){controller?.abort();},
    async unload(){controller?.abort();await llama.exit();}
  };
  onProgress({progress:1,text:'Llama 3.2 3B Abliterated pronto.'});
  return {engine,id:file.replace('.gguf','')+(gpu?'-GPU':'-CPU'),cacheless};
}
