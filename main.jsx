import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './style.css'
const colors=['#008565','#b58200','#de650a','#d52d45','#74186b']
const levels=['Low','Moderate','High','Severe','No travel']
const clock=t=>new Date(t*1000).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const time=h=>Math.floor(Math.round(h*60)/60)+'h '+Math.round(h*60)%60+'m'
const truckIcon=L.divIcon({className:'truck-pin',iconSize:[44,44],iconAnchor:[22,22],
 html:'<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20" fill="#154de0" stroke="white" stroke-width="3"/><path fill="white" d="M9 14h15v12H9zm17 4h5l5 6v3H26z"/><path fill="#154de0" d="M28 20h2l3 3h-5z"/><g fill="#102344" stroke="white" stroke-width="2"><circle cx="15" cy="28" r="3"/><circle cx="30" cy="28" r="3"/></g></svg>'})
function Chart({data,id,hour}){
 const box=useRef(), map=useRef()
 const [tracking,track]=useState(false),[fix,update]=useState(null),[notice,report]=useState('')
 const follow=useRef(false)
 useEffect(()=>{
  const m=map.current=L.map(box.current,{zoomSnap:.25,zoomControl:false,scrollWheelZoom:false})
  L.control.zoom({position:'topright'}).addTo(m)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:18}).addTo(m)
  const bounds=L.latLngBounds(data.routes.flatMap(r=>r.line))
  const fit=()=>{follow.current=false;m.stop();m.invalidateSize({pan:false});m.fitBounds(bounds,{paddingTopLeft:[42,58],paddingBottomRight:[56,40],animate:false})}
  m.on('dragstart',()=>{follow.current=false})
  const control=new L.Control({position:'topleft'})
  control.onAdd=()=>{
   const btn=L.DomUtil.create('button','leaflet-bar')
   btn.type='button'
   btn.textContent='Fit trip'
   L.DomEvent.disableClickPropagation(btn)
   btn.onclick=fit
   return btn
  }
  control.addTo(m)
  fit()
  const observer=new ResizeObserver(()=>follow.current?m.invalidateSize():fit())
  observer.observe(box.current)
  return ()=>{observer.disconnect();m.remove()}
 },[data])
 useEffect(()=>{
  if(!tracking)return
  let active=true
  function stop(message){
   follow.current=false;track(false);update(null);report(message)
  }
  if(!navigator.geolocation){stop('Location unavailable in this browser.');return}
  const watch=navigator.geolocation.watchPosition(({coords,timestamp})=>{
   if(!active)return
   const pos=[coords.latitude,coords.longitude]
   update({pos,accuracy:Math.ceil(coords.accuracy),time:new Date(timestamp).toLocaleTimeString()})
   report('')
   if(follow.current){
    const m=map.current
    m.setView(pos,Math.max(14,m.getZoom()),{animate:false})
   }
  },e=>{
   if(!active)return
   if(e.code===1)stop('Location blocked. Allow access to track.')
   else {update(null);report('Waiting for a location fix…')}
  },{enableHighAccuracy:true,maximumAge:5000,timeout:20000})
  return ()=>{active=false;navigator.geolocation.clearWatch(watch)}
 },[tracking])
 useEffect(()=>{
  if(!fix)return
  const marker=L.marker(fix.pos,{icon:truckIcon,zIndexOffset:1500,title:'Your truck'})
   .bindTooltip('Your location · ±'+fix.accuracy+' m',{direction:'top',offset:[0,-22]}).addTo(map.current)
  return ()=>marker.remove()
 },[fix,data])
 useEffect(()=>{
  const group=L.layerGroup().addTo(map.current)
  for(const r of [...data.routes].sort((a,b)=>Number(a.id===id)-Number(b.id===id))){
   const active=id===r.id
   L.polyline(r.line,{color:'white',weight:active?9:6}).addTo(group)
   L.polyline(r.line,{color:active?'#174dda':'#536782',weight:active?5:3,dashArray:active?null:'6 5'}).bindTooltip('Route '+(r.id+1)+' · '+Math.round(r.distance)+' mi · '+time(r.duration)+' · '+levels[r.peak]+'<br>ETA '+clock(data.start+r.duration*3600)).addTo(group)
   for(const p of r.points){
    L.circleMarker(p.pos,{radius:active?6:4,color:'white',weight:2,fillColor:colors[p.risk],fillOpacity:1})
    .bindPopup('<b>Route '+(r.id+1)+' · Mile '+Math.round(p.mi)+' · '+levels[p.risk]+'</b><br>ETA '+clock(data.start+p.eta*3600)+'<br>Wind '+p.weather[0]+' mph<br>Rain '+p.weather[1]+' in/h · Snow '+p.weather[2]+' in/h').addTo(group)
   }
  }
  const line=data.routes[0].line
  for(const [pos,label] of [[line[0],data.gps?'GPS origin':'Start'],[line.at(-1),'End']]){
   L.tooltip({permanent:true,direction:'top',offset:[0,-8],opacity:1}).setLatLng(pos).setContent(label).addTo(group)
  }
  return ()=>group.remove()
 },[data,id])
 useEffect(()=>{
  const m=map.current
  const canvas=L.DomUtil.create('canvas','leaflet-zoom-hide',m.getPane('overlayPane'))
  Object.assign(canvas.style,{position:'absolute',pointerEvents:'none',zIndex:'1'})
  function draw(){
   const size=m.getSize()
   canvas.width=size.x
   canvas.height=size.y
   L.DomUtil.setPosition(canvas,m.containerPointToLayerPoint([0,0]))
   const ctx=canvas.getContext('2d')
   // Keep the worst category per pixel. Duplicate routes cannot increase risk.
   const cells=new Map()
   for(const route of data.routes)for(const p of route.points){
    const {x,y}=m.latLngToContainerPoint(p.pos),key=x+','+y
    const level=p.heat[hour]
    if(!cells.has(key)||cells.get(key).level<level)cells.set(key,{x,y,level})
   }
   for(const {x,y,level} of [...cells.values()].sort((a,b)=>a.level-b.level)){
    const g=ctx.createRadialGradient(x,y,0,x,y,38)
    g.addColorStop(0,colors[level]+'be')
    g.addColorStop(1,colors[level]+'00')
    ctx.fillStyle=g
    ctx.fillRect(x-38,y-38,76,76)
   }
  }
  draw()
  m.on('moveend resize zoomend',draw)
  return ()=>{m.off('moveend resize zoomend',draw);canvas.remove()}
 },[data,hour])
 return <><div ref={box} className="map"/>
 <div className="tracker">
 <button aria-pressed={tracking} onClick={()=>{
  follow.current=!tracking;update(null);report('');track(!tracking)
 }}>{tracking?'Stop tracking':'Track my truck'}</button>
 {fix&&<button onClick={()=>{follow.current=true;map.current.setView(fix.pos,Math.max(14,map.current.getZoom()))}}>Recenter</button>}
 <span role="status">{notice||(fix?'±'+fix.accuracy+' m · Updated '+fix.time:tracking?'Locating…':'Show your device on the map')}</span>
 </div></>
}
function City({name,title,initial}){
 const [value,setValue]=useState(initial),[pos,setPos]=useState(''),[items,list]=useState([]),[note,msg]=useState('')
 const [editing,edit]=useState(false),[locating,locate]=useState(false)
 useEffect(()=>{
  if(!editing||value.trim().length<2)return
  const c=new AbortController()
  const timer=setTimeout(async()=>{
   try{
    const res=await fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name='+encodeURIComponent(value.trim()),{signal:c.signal})
    if(!res.ok)throw Error()
    const found=(await res.json()).results||[]
    if(!c.signal.aborted){list(found);msg(found.length?'':'No cities found')}
   }catch(e){if(!c.signal.aborted)msg('Suggestions unavailable. Type the city manually.')}
  },300)
  return ()=>{clearTimeout(timer);c.abort()}
 },[editing,value])
 function choose(label,coords){
  setValue(label);setPos(coords);list([]);edit(false);msg('')
 }
 function gps(){
  const failed=text=>{locate(false);msg(text)}
  if(!window.isSecureContext)return failed('Open the HTTPS site to use location.')
  if(!navigator.geolocation)return failed('This browser has no location service. Enter your city.')
  choose('','')
  locate(true);msg('Finding location…')
  function success({coords}){
   locate(false);choose('Current location',[coords.latitude.toFixed(4),coords.longitude.toFixed(4)].join(','))
   msg('Estimated accuracy ±'+Math.ceil(coords.accuracy)+' m. Check the start point before using the route.')
  }
  function request(precise){
   navigator.geolocation.getCurrentPosition(success,error=>{
    if(error.code===1)return failed('Location access blocked. Open the site directly in a browser and check site permissions.')
    if(precise){
     msg('Trying standard accuracy…')
     return request(false)
    }
    failed(error.code===3?'Location timed out. Retry or enter your city.':'Device could not determine your position. Try Wi-Fi or enter your city.')
   },{timeout:precise?8000:15000,enableHighAccuracy:precise,maximumAge:0})
  }
  request(true)
 }
 return <div className="city" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){edit(false);list([])}}}>
 <label>{title}<input autoComplete="off" name={name} value={value} readOnly={locating} required
 onFocus={e=>e.target.select()} onKeyDown={e=>{if(e.key==='Escape'){list([]);edit(false)}}}
 onChange={e=>{setValue(e.target.value);setPos('');edit(true);list([]);msg('')}}/></label>
 <input type="hidden" name={name+'Pos'} value={pos}/>
 {name==='origin'&&<button type="button" className="gps" disabled={locating} onClick={gps}>◎ Use my location</button>}
 {items.length>0&&<div className="choices">{items.map(m=>{
  const label=[m.name,m.admin1,m.country].filter(Boolean).join(', ')
  return <button type="button" key={m.id} onClick={()=>choose(label,[m.latitude,m.longitude].join(','))}>{label}</button>
 })}</div>}
 <div role="status">{note}</div></div>
}
const metrics=[
 {name:'Severe miles',value:r=>r.miles[3],unit:'mi',color:'#d94157'},
 {name:'High-risk miles',value:r=>r.miles[2],unit:'mi',color:'#e47726'},
 {name:'Average risk',value:r=>r.average,unit:'/ 4',color:'#9873de'},
 {name:'Travel time',value:r=>r.duration,unit:'h',color:'#4379ec'},
 {name:'Distance',value:r=>r.distance,unit:'mi',color:'#148c99'},
 {name:'No Travel miles',value:r=>r.miles[4],unit:'mi',color:'#ad4a96'}
]
function display(metric,r){
 const v=metric.value(r)
 return metric.unit==='h'?time(v):v.toFixed(metric.unit==='mi'?1:2)+' '+metric.unit
}
function explain(best,other){
 if(other.peak===4)return 'Route '+(other.id+1)+' is excluded because it has a No Travel checkpoint.'
 const priority=metrics.slice(0,4).find(m=>m.value(best)!==m.value(other))
 if(!priority)return 'Route '+(other.id+1)+' ties on all four criteria. The first returned route wins the tie.'
 const readable=display(priority,best)!==display(priority,other)
 const detail=readable?display(priority,best)+' vs '+display(priority,other):'difference below display precision'
 return 'Compared with Route '+(other.id+1)+', '+['fewer severe miles','fewer high-risk miles','lower average risk','shorter travel time'][metrics.indexOf(priority)]+' decided the ranking ('+detail+').'
}
function Insights({routes,id,select}){
 const [index,change]=useState(3)
 const metric=metrics[index],best=routes[0]
 const max=Math.max(...routes.map(metric.value))
 return <div className="insights">
 <article><div className="metric-head"><h3>Route comparison</h3>
 <select aria-label="Comparison metric" value={index} onChange={e=>change(Number(e.target.value))}>
 {metrics.map((m,i)=><option value={i} key={m.name}>{m.name}</option>)}</select></div>
 {routes.map(route=><button key={route.id} className="compare-row" aria-pressed={route.id===id} onClick={()=>select(route.id)}>
 <b>Route {route.id+1}</b><span aria-hidden="true"><i style={{background:metric.color,width:(max?100*metric.value(route)/max:0)+'%'}}/></span>
 <span>{display(metric,route)}</span></button>)}
 <p>{max===0?'All routes have zero for this metric.':'Bars start at zero. Select a row to inspect its checkpoints.'}</p></article>
 <article className="reason">{best.peak===4?<><h3>No route recommended</h3><p>All three routes include No Travel conditions. Try another departure time.</p></>:<>
 <h3>Why Route {best.id+1} is recommended</h3>
 {routes.slice(1).map(other=><p key={other.id}>{explain(best,other)}</p>)}
 <p>Priority order · Severe miles → High-risk miles → Average risk → Time</p></>}</article></div>
}
function Warnings({data,r}){
 const worst=r.points.find(p=>p.risk===r.peak)
 const blocked=data.routes.filter(x=>x.id!==r.id&&x.peak===4).map(x=>'Route '+(x.id+1))
 return <div role="status" aria-live="polite" className={'weather-note tier'+r.peak}>
 <b>{data.demo?'Sample · ':''}Route {r.id+1} · {levels[r.peak]}{r.peak>=2?' weather warning':' risk'}</b>
 {r.peak===0?<p>All arrival checkpoints are rated Low.</p>:<p>
 {r.peak===4?'Route blocked. ':''}First {levels[r.peak]} checkpoint at mile {worst.mi.toFixed(1)} · {clock(data.start+worst.eta*3600)}.
 {' '}Wind {worst.weather[0]} mph · Rain {worst.weather[1]} in/h · Snow {worst.weather[2]} in/h.</p>}
 {blocked.length>0&&<p className="blocked">No Travel on {blocked.join(' and ')}.</p>}
 </div>
}
function App(){
 const [dark,toggle]=useState(()=>{
  try{return (localStorage.getItem('routecast-theme')|| (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))==='dark'}catch{return false}
 })
 useEffect(()=>{
  const theme=dark?'dark':'light'
  document.documentElement.dataset.theme=theme
  try{localStorage.setItem('routecast-theme',theme)}catch{}
 },[dark])
 const [data,set]=useState(),[id,select]=useState(0),[hour,slide]=useState(0),[error,fail]=useState(''),[busy,wait]=useState(false)
 const form=useRef()
 async function run(demo){
  const q=new URLSearchParams(new FormData(form.current))
  q.set('start',Math.floor(new Date(q.get('start')).getTime()/1000))
  q.set('demo',demo?1:0)
  wait(true);fail('')
  try{
   const d=await (await fetch('/plan',{method:'POST',body:q})).json()
   if(!demo&&q.get('origin')==='Current location'&&q.get('originPos'))d.gps=q.get('originPos').split(',').map(Number)
   if(d.error)throw Error(d.error)
   set({...d,load:q.get("load"),step:q.get("step")});select(d.routes[0].id);slide(0)
  }catch(e){fail(e.message+' No new trip was calculated.');set(null)}
  finally{wait(false)}
 }
 useEffect(()=>{run(true)},[])
 const r=data?.routes.find(x=>x.id===id)
 return <><header><div className="nav"><svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="12" fill="#3264ef"/><g fill="none" stroke="white" strokeWidth="2" strokeLinejoin="round"><path d="M8 24V13H23V24H16M23 17H28L32 22V25H30M23 24H25"/><circle cx="13" cy="25" r="3"/><circle cx="27" cy="25" r="3"/></g></svg><strong>Routecast</strong><small>Dispatch planner</small>
 <button className="theme" aria-label="Dark mode" aria-pressed={dark} onClick={()=>toggle(!dark)}><span>☀ Light</span><span>☾ Dark</span></button></div></header>
 <main><form ref={form} onSubmit={e=>{e.preventDefault();run(false)}}>
 <h3>Plan your trip</h3>
 <City title="Origin" name="origin" initial="Chicago"/>
 <City title="Destination" name="destination" initial="Detroit"/>
 <label>Departure · local<input type="datetime-local" name="start" required defaultValue={new Date(Date.now()+3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)}/></label>
 <label>Load · lb<input name="load" type="number" min="0" max="200000" required defaultValue="32000"/></label>
 <label>Spacing<select name="step" defaultValue="25">{[10,25,50].map(x=><option key={x} value={x}>{x} mi</option>)}</select></label>
 <button disabled={busy}>{busy?'Planning…':'Plan live trip →'}</button><button className="light" disabled={busy} type="button" onClick={()=>run(true)}>Sample trip</button></form>
 {busy&&<div role="status" className="loading">Calculating routes and weather…</div>}
 {error&&<p role="alert">{error}</p>}
 {data&&<><div className="summary"><div className="source">{data.demo?'Sample trip':data.backup?'Live · Backup':'Live forecast'}</div><h2>{data.names.join(' → ')}</h2>
 <p>{data.demo?'SAMPLE • Simulated routes and weather':data.backup?'OSRM • Backup forecast':'OSRM driving routes • Open-Meteo forecasts'} · {clock(data.start)} · {data.load} lb · {data.step} mi spacing</p>
 {data.backup&&<p>Weather data © <a href="https://api.met.no/">MET Norway</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Precipitation type inferred from weather symbols. Snow depth estimated at 10:1. Sleet counts toward both risks.</p>}
 </div><section><aside><h3>{data.routes[0].peak===4?'No viable route':'Compare routes'}</h3>
 {data.routes.map((x,i)=><button key={x.id} className={'card '+(x.id===id?'active':'')} onClick={()=>select(x.id)}>
 <b>Route {x.id+1}</b><strong style={{color:colors[x.peak]}}>{levels[x.peak]}</strong>
 <div>{time(x.duration)} · {Math.round(x.distance)} mi</div>
 {i===0&&x.peak<4&&<em>✓ Recommended</em>}
 <p>ETA {clock(data.start+x.duration*3600)}<br/>{x.miles[3].toFixed(1)} severe mi · {x.miles[2].toFixed(1)} high mi<br/>Average risk {x.average.toFixed(2)} / 4 {x.peak===4&&' · Blocked'}</p>
 <div className="bar">{x.miles.map((v,j)=><span key={j} style={{width:v/x.distance*100+'%',background:colors[j]}}/>)}</div></button>)}
 </aside>
 <article><Chart data={data} id={id} hour={hour}/>
 <Warnings data={data} r={r}/>
 <footer><b>Forecast heatmap</b> <output>+{hour}h</output> {clock(data.start+hour*3600)}
 <input aria-label="Forecast hours" type="range" min="0" max="48" value={hour} onChange={e=>slide(+e.target.value)}/>
 <div className="ticks">{[0,12,24,36,48].map(h=><button key={h} onClick={()=>slide(h)}>+{h}h</button>)}</div>
 {levels.map((l,i)=><span key={l}><b style={{color:colors[i]}}>● </b>{l}　</span>)}
 <p>Dots and table show risk at arrival. Shading shows forecast risk at the selected hour across all routes.</p></footer></article></section>
 <Insights routes={data.routes} id={id} select={select}/>
 <h3>Route {id+1} · {r.points.length} checkpoints</h3><article className="scroll"><table><thead><tr>{['Mile','Local ETA','≋ Wind mph','☂ Rain in/h','❄ Snow in/h','Risk'].map(t=><th key={t}>{t}</th>)}</tr></thead>
 <tbody>{r.points.map(p=><tr key={p.mi}><td>{Math.round(p.mi)}</td><td>{clock(data.start+p.eta*3600)}</td>{p.weather.map((x,i)=><td key={i}>{x}</td>)}<td style={{color:colors[p.risk]}}>{levels[p.risk]}</td></tr>)}</tbody></table></article></>}
 <p>Planning prototype only. Driving routes do not check truck restrictions, closures or legal rest periods.</p></main></>
}
createRoot(document.getElementById('root')).render(<App/>)
