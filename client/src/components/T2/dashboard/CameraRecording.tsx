import React, { useEffect, useState } from 'react';
type Camera = { name: string; available: boolean; recording: boolean | null; recordSeconds: number | null; battery: number | null; error: string; command: { id: string; action: string; status: string; error: string } | null };
export default function CameraRecording({ live, unlocked }: { live: boolean; unlocked: boolean }): JSX.Element {
  const [cameras,setCameras] = useState<Camera[]>([]);
  const [online,setOnline] = useState(false);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    let stopped=false; let running=false; let controller: AbortController | null=null;
    const refresh=async () => {
      if(running) return; running=true; controller=new AbortController();
      const timer=setTimeout(()=>controller?.abort(),3500);
      try { const res=await fetch('/api/pit/cameras',{cache:'no-store',signal:controller.signal}); if(!res.ok) throw Error(); const value=await res.json(); if(!stopped){setCameras(value.cameras);setOnline(true);} }
      catch { if(!stopped)setOnline(false); } finally { clearTimeout(timer);running=false; }
    };
    refresh(); const timer=setInterval(refresh,1000);
    return ()=>{stopped=true;clearInterval(timer);controller?.abort();};
  },[]);
  const send=async(camera:Camera,action:string)=>{
    setBusy(camera.name);setError(''); const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),4500);
    try {const res=await fetch('/api/pit/cameras/command',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({id:`${Date.now()}-${Math.random().toString(36).slice(2)}`,camera:camera.name,action})});const value=await res.json();if(!res.ok)throw Error(value.error||'Command failed');setCameras(value.cameras);}
    catch(e){setError(e instanceof Error?e.message:'Connection lost; check camera status before retrying');}finally{clearTimeout(timer);setBusy('');}
  };
  return <div aria-label="Camera recording" style={{borderTop:'1px solid #dfe8dd',marginTop:18,paddingTop:16}}>
    <h3 style={{fontSize:16,margin:'0 0 8px'}}>Camera recording</h3>
    <p style={{fontSize:12,color:'#68736b',margin:'0 0 12px'}}>Records on each camera. Live video continues. {!unlocked?'Unlock crew controls above to record.':''}</p>
    <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>{cameras.map(camera=>{
      const available=online&&camera.available;
      const pending=camera.command?.status==='pending';
      const disabled=!live||!unlocked||!available||pending||busy===camera.name||camera.recording===null;
      return <div key={camera.name} style={{flex:'1 1 240px',padding:14,border:'1px solid #dfe8dd',borderRadius:10}}>
        <strong style={{textTransform:'capitalize'}}>{camera.name} camera</strong>
        <div role="status" style={{margin:'8px 0',color:available&&camera.recording?'#b33d30':'#385839'}}>{!available?'Control offline':camera.recording?`● Recording · ${camera.recordSeconds||0}s`:'Ready · recording stopped'}{available&&camera.battery!==null?` · ${camera.battery}%`:''}</div>
        <button type="button" disabled={disabled||camera.recording===true} onClick={()=>send(camera,'start')} style={{padding:'9px 14px',marginRight:8}}>Start recording</button>
        <button type="button" disabled={disabled||camera.recording===false} onClick={()=>send(camera,'stop')} style={{padding:'9px 14px'}}>Stop recording</button>
        {pending&&<p role="status">Waiting for camera confirmation…</p>}
        {camera.command&&['failed','expired'].includes(camera.command.status)&&<p role="alert" style={{color:'#b33d30'}}>{camera.command.error||'Command expired. Check the camera status before trying again.'}</p>}
        {!available&&<p style={{fontSize:12,color:'#68736b',marginBottom:0}}>{camera.error||'Waiting for Pi connection'}</p>}
      </div>;
    })}</div>
    {error&&<p role="alert" style={{color:'#b33d30'}}>{error}</p>}
  </div>;
}
