export const num=(v:number|null|undefined,d=2)=>v==null?'—':
  (Math.abs(v)>=1e12 || (v!==0 && Math.abs(v)<.5*10**-d))?v.toExponential(3):v.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d});
export const pct=(v:number|null|undefined,d=2)=>v==null?'—':num(v*100,d)+'%';
export const signed=(v:number|null|undefined,d=2)=>v==null?'—':(v>0?'+':'')+num(v,d);
export const usd=(v:number|null|undefined,d=2)=>v==null?'—':'$'+num(v,d);
export const compact=(v:number)=>new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(v);
export const day=(n:number)=>new Date(n*1000).toISOString().slice(0,10);
export const stamp=(n:number)=>new Date(n*1000).toISOString().replace('T',' ').slice(0,19);
export const venue=(v:string)=>({orca:'Orca',meteora:'Meteora',raydium:'Raydium','raydium-clmm':'Raydium CLMM'}[v]??v);
export const short=(s:string)=>s.slice(0,5)+'…'+s.slice(-4);
