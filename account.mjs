import {loadState,saveState} from './core.mjs'
const authURL='https://ep-billowing-bird-bngamle4.neonauth.c-10.us-east-2.aws.neon.tech/neondb/auth', endpoint='https://ep-billowing-bird-bngamle4.apirest.c-10.us-east-2.aws.neon.tech/neondb/rest/v1/lobi_sync'
const el=id=>document.getElementById(id)
export function accounts({storage,read,apply,busy,notify}){
 let auth,user,revision=0,dirty=false,saving=false,timer,paused=false
 const say=s=>{el('syncText').textContent=s}
 const badge=s=>el('account').textContent=s
 const login=async()=>{
   if(!auth){
     const {createAuthClient}=await import('https://esm.sh/@neon/auth?bundle')
     auth=createAuthClient(authURL)
   }
   return auth
 }
 async function query(method='GET',body){
   const {data,error}=await auth.token()
   if(error||!data?.token)throw Error('Entre novamente para sincronizar.')
   const path=endpoint+(method==='PATCH'?'?revision=eq.'+revision:'')
   const r=await fetch(path,{method,headers:{Authorization:'Bearer '+data.token,'Content-Type':'application/json',Prefer:'return=representation'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)})
   if(!r.ok)throw Error(r.status===409?'Já existe uma cópia. Reabra a conta.':'Neon indisponível ou limite atingido. Seus dados locais foram mantidos.')
   return r.json()
 }
 async function flush(){
  if(!user||!dirty||paused||saving)return
  saving=true;dirty=false
  try{
   const payload=JSON.parse(JSON.stringify(read(),(k,v)=>k==='image'?undefined:v))
   if(new Blob([JSON.stringify(payload)]).size>1800000)throw Error('Limite de sincronização atingido. Exporte uma cópia local.')
   const rows=await query(revision?'PATCH':'POST',revision?{payload,revision:revision+1}:{payload})
   if(!rows.length)throw Error('Outro dispositivo alterou a conta. Exporte seus dados antes de reabrir a cópia online.')
   revision=rows[0].revision;badge('Conta · Sincronizada');say('Conversas e memórias salvas no Neon.')
  }catch(e){paused=true;dirty=true;badge('Conta · Pendente');say(e.message);notify(e.message,'error',0)}
  finally{saving=false;if(dirty&&!paused)schedule()}
 }
 function schedule(){
   if(!user||paused)return
   dirty=true;badge('Conta · Salvando…');clearTimeout(timer);timer=setTimeout(flush,800)
 }
 async function openAccount(){
   const session=await auth.getSession()
   if(!session.data?.user)throw Error('Confirme seu e-mail ou entre novamente.')
   const rows=await query()
   if(busy())throw Error('Aguarde o fim da resposta e tente novamente.')
   const row=rows[0]
   const next=row?loadState({getItem:()=>JSON.stringify(row.payload)}):null
   if(!row&&!confirm('Salvar a cópia atual deste navegador na sua conta Neon? Inclui conversas e memórias, sem arquivos originais.')){await auth.signOut();return say('Cópia cancelada.')}
   user=session.data.user;revision=row?.revision||0;paused=false;dirty=false
   if(next)apply(next)
   el('loginPanel').hidden=true;el('logged').hidden=false;el('who').textContent=user.email;el('password').value=''
   badge('Conta · Sincronizada');say('Conta aberta. A cópia local anterior voltará ao sair.')
   if(!row){dirty=true;await flush()}
 }
 el('account').onclick=()=>{if(!busy())el('syncDialog').showModal();else notify('Aguarde o fim da resposta.')}
 el('credentials').onsubmit=async e=>{
  e.preventDefault()
  const mode=e.submitter.value,email=el('email').value.trim(),password=el('password').value
  const panel=el('loginPanel');panel.disabled=true;say('Conectando…')
  try{
   await login()
   const res=mode==='register'?await auth.signUp.email({email,password,name:email.split('@')[0]}):mode==='verify'?await auth.emailOtp.verifyEmail({email,otp:el('pin').value.trim()}):await auth.signIn.email({email,password})
   if(res.error)throw Error(res.error.message||'Verifique os dados e tente novamente.')
   if(mode==='register'&&!res.data?.token)return say('Confira o e-mail e insira o código recebido. Depois clique em Confirmar código.')
   if(mode==='verify')return say('E-mail confirmado. Clique em Entrar.')
   await openAccount()
  }catch(e){say(e.message||'Não foi possível entrar.')}finally{panel.disabled=false}
 }
 el('refresh').onclick=async()=>{
   if(saving||busy())return say('Aguarde o término da operação.')
   if(dirty&&!confirm('Descartar alterações ainda não sincronizadas e abrir a versão do Neon?'))return
   clearTimeout(timer);try{await openAccount()}catch(e){say(e.message)}
 }
 el('logout').onclick=async()=>{
   if(saving||busy())return say('Aguarde o término da operação.')
   if(dirty&&!confirm('Há alterações não salvas. Sair sem sincronizar?'))return
   clearTimeout(timer)
   try{const r=await auth.signOut();if(r?.error)throw Error()}catch{return say('Não foi possível encerrar a sessão. Tente novamente.')}
   user=null;dirty=false;paused=false;apply(loadState(storage));badge('Conta e sincronização');el('logged').hidden=true;el('loginPanel').hidden=false;el('credentials').reset();say('Sessão encerrada.')
 }
 return ()=>{if(user)schedule();else saveState(storage,read())}
}
