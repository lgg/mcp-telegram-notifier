// Fixture-only accounting. Never retain or print request/result content, tokens,
// provider credentials or Redis records. Bytes are UTF-8 JSON, not model tokens.
export function createFixtureMetrics(clock=()=>performance.now()){
  const samples=new Map(),evaluations=new Set();
  let active=0,overlapEpoch=0,providerCalls=0;
  const provider=()=>{providerCalls++;};
  function begin(name,requestBytes){
    if(active>0)overlapEpoch++;
    active++;
    const epoch=overlapEpoch,concurrent=active>1,start=clock(),before=providerCalls;
    let ended=false;
    return (responseBytes,outcome)=>{
      if(ended)throw Error("Metric already completed.");
      ended=true;active--;
      const data={requestBytes,responseBytes,ms:Math.max(0,clock()-start),outcome,providerCalls:concurrent||epoch!==overlapEpoch?null:providerCalls-before};
      if(!samples.has(name))samples.set(name,[]);
      samples.get(name).push(data);
    };
  }
  function evaluation(name){
    if(evaluations.has(name))throw Error("Duplicate evaluation: "+name);
    evaluations.add(name);
  }
  function report(){
    const percentile=(a,p)=>{const sorted=[...a].sort((x,y)=>x-y);return sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];};
    return {encoding:"UTF-8 JSON bytes; not client-visible tokens",providerAttribution:"serial call window only; maintenance may contribute",providerCalls,evaluations:[...evaluations],tools:Object.fromEntries([...samples].map(([name,rows])=>[name,{
      calls:rows.length,request_bytes:rows.reduce((n,x)=>n+x.requestBytes,0),response_bytes:rows.reduce((n,x)=>n+x.responseBytes,0),
      latency_p50_ms:percentile(rows.map(x=>x.ms),0.5),latency_p95_ms:percentile(rows.map(x=>x.ms),0.95),
      tool_errors:rows.filter(x=>x.outcome==="tool_error").length,transport_errors:rows.filter(x=>x.outcome==="transport_error").length,
      provider_calls_serial_windows:rows.reduce((n,x)=>n+(x.providerCalls??0),0),provider_windows_unattributed:rows.filter(x=>x.providerCalls===null).length
    }]))};
  }
  return {begin,provider,evaluation,report};
}
