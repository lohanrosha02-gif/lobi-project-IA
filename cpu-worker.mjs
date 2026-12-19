// Worker local: não envia mensagens para APIs de inferência.
const CDN='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MODEL='onnx-community/Qwen2.5-0.5B-Instruct';
let lib,pipe,stopping,interrupted=false,running=false;
const respond=(type,extra={})=>self.postMessage({type,...extra});
self.onmessage=async({data})=>{
  if(data.type==='interrupt'){interrupted=true;stopping?.interrupt?.();return;}
  if(data.type==='load'){
    try{
      respond('progress',{progress:.02,text:'Preparando modo CPU (mais lento, sem GPU)…'});
      lib=await import(CDN);
      lib.env.allowLocalModels=false;lib.env.useBrowserCache=true;
      if(lib.env.backends?.onnx?.wasm){lib.env.backends.onnx.wasm.numThreads=1;lib.env.backends.onnx.wasm.proxy=false;}
      pipe=await lib.pipeline('text-generation',MODEL,{
        device:'wasm',dtype:'q8',
        progress_callback:p=>{
          const file=String(p.file||'');const weight=/\.onnx(?:_data)?$/.test(file);
          const pct=weight&&Number.isFinite(p.progress)?Math.min(.95,.05+.9*p.progress/100):.04;
          if(p.status==='progress'||p.status==='download'||p.status==='initiate')respond('progress',{progress:pct,text:(weight?'Baixando modelo CPU: ':'Preparando: ')+file+(weight&&Number.isFinite(p.progress)?' · '+Math.round(p.progress)+'%':'')});
          if(p.status==='done'&&weight)respond('progress',{progress:.96,text:'Preparando o modelo no processador…'});
        }
      });
      respond('ready');
    }catch(e){respond('error',{stage:'load',message:String(e?.message||e)});}
    return;
  }
  if(data.type==='generate'){
    if(!pipe||running){respond('error',{stage:'generate',message:'Modelo ainda não está disponível.'});return;}
    running=true;interrupted=false;let full='';
    try{
      stopping=lib.InterruptableStoppingCriteria?new lib.InterruptableStoppingCriteria():undefined;
      const streamer=new lib.TextStreamer(pipe.tokenizer,{skip_prompt:true,skip_special_tokens:true,callback_function:chunk=>{
        if(!interrupted){full+=chunk;respond('chunk',{text:full});}
      }});
      const opts={max_new_tokens:384,do_sample:false,repetition_penalty:1.08,return_full_text:false,streamer};
      if(stopping)opts.stopping_criteria=stopping;
      const result=await pipe(data.messages,opts);
      if(!full&&!interrupted){
        const generated=result?.[0]?.generated_text;
        if(typeof generated==='string')full=generated;
        else if(Array.isArray(generated))full=generated.filter(m=>m.role==='assistant').at(-1)?.content||'';
      }
      respond('done',{text:full.trim(),interrupted});
    }catch(e){respond('error',{stage:'generate',message:String(e?.message||e)});}
    finally{running=false;stopping=undefined;}
  }
};
