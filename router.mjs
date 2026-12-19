export function route(prompt,file,previous=''){
 const s=prompt.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
 if(file?.type.startsWith('audio/'))return 'Áudio'
 if(file?.type.startsWith('image/'))return 'Visão'
 if(file)return 'Documento'
 if(/\b(desenhe|desenha|ilustre)\b|\b(crie|cria|criar|gere|gera|gerar|produza|faca|faz|quero|monte)\b.{0,35}\b(imagem|foto|logo|logotipo|logomarca|desenho|arte|ilustracao|poster|banner|wallpaper|avatar)\b/.test(s)&&!/\b(prompt|codigo|legenda|como|tutorial)\b/.test(s))return 'Imagem'
 if(/\b(pesquis\w*|busque|procure|internet|noticias?|hoje|agora no mundo|atualizado\w*|atuais|atual|cotacao|previsao do tempo|ultimas|fontes recentes)\b|https?:\/\//.test(s)&&!/(sem (pesquisar|internet)|nao pesquise)/.test(s))return 'Pesquisa'
 if(/\x60{3}|\b(program\w*|codigo|bug|debug|script|python|javascript|html|css|sql|react|api|site|app|typescript|funcao|algoritmo)\b/.test(s))return 'Código'
 if(s.length>420||/\b(raciocin\w*|resolva|equacao|passo a passo|compare|analise|calcule|demonstre|estrategia|matematica|logica)\b/.test(s))return 'Análise'
 if(/^(continue|refaca|corrija|melhore|mais uma|outra versao|e se)\b/.test(s)&&['Código','Análise','Pesquisa','Imagem'].includes(previous))return previous
 return 'Conversa'
}
export function calculate(input){
 const p=input.trim().toLowerCase().match(/^(?:(?:quanto (?:é|da|dá)|calcule|calcula)\s+)?(-?\d+(?:[.,]\d+)?)\s*(% de|\+|-|x|×|\*|÷|\/)\s*(-?\d+(?:[.,]\d+)?)[?=]?$/)
 if(!p)return
 const a=Number(p[1].replace(',','.')),b=Number(p[3].replace(',','.'))
 const v={'+':a+b,'-':a-b,x:a*b,'×':a*b,'*':a*b,'÷':a/b,'/':a/b,'% de':a*b/100}[p[2]]
 if(!Number.isFinite(v))return b===0?'Não é possível dividir por zero.':undefined
 return new Intl.NumberFormat('pt-BR',{maximumSignificantDigits:14}).format(v)
}
export function localKeys(kind,low){
 if(low)return ['lite','cpu']
 return kind==='Conversa'?['lite','cpu']:kind==='Código'?['coder','standard','cpu']:['llamaCompact','standard','cpu']
}
export const online=['Pesquisa','Imagem']
export async function documentText(file){
 if(!/\.pdf$/i.test(file.name))return (await file.text()).trim()
 const base='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/'
 const pdf=await import(base+'pdf.min.mjs')
 pdf.GlobalWorkerOptions.workerSrc=base+'pdf.worker.min.mjs'
 const doc=await pdf.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise
 let text=''
 try{for(let i=1;i<=doc.numPages&&text.length<40000;i++){
 const page=await doc.getPage(i);text+=(await page.getTextContent()).items.map(x=>x.str).join(' ')+'\n'
 }}finally{await doc.destroy()}
 return text.trim()
}
export async function plan(kind,low){
 try{
  const url=new URL('/api/route','https://nova-ai-flloro.plumpmint4.chatgpt.site')
  url.searchParams.set('kind',kind);url.searchParams.set('low',low?'1':'0')
  const r=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(2300)})
  if(r.ok){
   const p=await r.json()
   if(Array.isArray(p.keys)&&p.keys.length&&p.keys.every(k=>['cpu','lite','standard','coder','llamaCompact'].includes(k)))return p
  }
 }catch{}
 return {keys:localKeys(kind,low),tool:({Imagem:'flux',Pesquisa:'wiki',Áudio:'whisper',Visão:'vit'})[kind]||'chat'}
}
export async function freeTool(tool,prompt,file,status){
 if(tool==='flux'){
  status('FLUX · Aguardando GPU compartilhada')
  const base='https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer'
  const response=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:[prompt,42,true,768,768,4]}),credentials:'omit',signal:AbortSignal.timeout(30000)})
  if(!response.ok)throw Error()
  const {event_id}=await response.json()
  if(!event_id)throw Error()
  const image=await new Promise((resolve,reject)=>{
    const events=new EventSource(base+'/'+encodeURIComponent(event_id))
    const close=()=>{clearTimeout(timer);events.close()}
    const fail=()=>{close();reject(Error('Fila indisponível'))}
    const timer=setTimeout(fail,150000)
    events.addEventListener('error',fail)
    events.addEventListener('complete',e=>{
      close()
      try{resolve(JSON.parse(e.data)[0].url)}catch{reject(Error('Formato inválido'))}
    })
  })
  if(typeof image!=='string'||!/^https:\/\/[^/]+\.hf\.space\//.test(image))throw Error()
  return {image,id:'FLUX.1 Schnell',answer:'Imagem gerada. Baixe para guardar uma cópia.'}
 }
 if(tool==='wiki'){
  const q=prompt.replace(/^(pesquise|busque|procure|pesquisa)\s+(sobre\s+)?/i,'').replace(/[?!.]+$/,'')
  const url=new URL('https://pt.wikipedia.org/w/api.php')
  url.search=new URLSearchParams({action:'query',list:'search',srsearch:q,srlimit:4,origin:'*',format:'json'})
  const r=await fetch(url,{signal:AbortSignal.timeout(12000)})
  const rows=(await r.json()).query.search
  return {id:'Wikipédia',answer:(rows.length?rows.map(x=>'**'+x.title+'**\n'+x.snippet.replace(/<[^>]+>/g,'')+'\nhttps://pt.wikipedia.org/?curid='+x.pageid).join('\n\n'):'Sem resultados na Wikipédia.')+'\n\nAbrir busca geral: https://www.google.com/search?q='+encodeURIComponent(q)}
 }
 const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1')
 env.allowLocalModels=false
 const audio=tool==='whisper'
 const pipe=await pipeline(audio?'automatic-speech-recognition':'image-to-text',audio?'onnx-community/whisper-tiny':'Xenova/vit-gpt2-image-captioning',{device:'wasm',dtype:'q8'})
 const src=URL.createObjectURL(file)
 try{
  const out=await pipe(src,audio?{language:'portuguese',task:'transcribe',chunk_length_s:30,stride_length_s:5}:{})
  const answer=audio?out.text:out[0]?.generated_text
  if(!answer)throw Error()
  return {answer,id:audio?'Whisper':'ViT-GPT2'}
 }finally{URL.revokeObjectURL(src);await pipe.dispose()}
}
