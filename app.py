import os, json, math, secrets
from itertools import accumulate
from urllib.parse import urlencode
from urllib.request import urlopen, Request
from urllib.error import HTTPError
from time import sleep
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from django.core.cache import cache
from hashlib import sha256
from pathlib import Path
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.http import JsonResponse, FileResponse
from django.urls import path

settings.configure(ROOT_URLCONF=__name__, SECRET_KEY=secrets.token_hex(),
                   CACHES={"default":{"BACKEND":"django.core.cache.backends.locmem.LocMemCache","OPTIONS":{"MAX_ENTRIES":24}}},
                   ALLOWED_HOSTS=os.getenv("HOSTS","localhost,127.0.0.1,testserver").split(",")
                   + [os.getenv("RENDER_EXTERNAL_HOSTNAME","localhost")])
application = get_wsgi_application()
root = Path(__file__).parent

def risk(w,r,s,lb):
    wind = 4 if w>=55 or (w>=45 and lb>30000) else 3 if w>=45 or (w>=35 and lb>40000) else 2 if w>=35 else int(w>=25)
    return max(wind, sum([r>=.1,r>=.25,r>=.5,r>1]), sum([s>=.5,s>=1,s>=2,s>3]))

class ProviderError(OSError):
    pass

def api(url,**params):
    stage = "Routing" if "/route/" in url else "Weather" if "/forecast" in url else "City search"
    req=Request(url+"?"+urlencode(params),headers={
        "User-Agent":"Routecast/1.0 (+https://github.com/R0CKKING2004/routecast)",
        "Accept":"application/json"})
    for attempt in range(2):
        try:
            with urlopen(req,timeout=18) as f:
                return json.load(f)
        except HTTPError as exc:
            if exc.code==429:
                raise ProviderError(f"{stage} service rate limit reached (429). Try again later or use Sample trip for simulated data.") from exc
            if exc.code<500 or attempt:
                raise ProviderError(f"{stage} service returned HTTP {exc.code}. Try again later.") from exc
        except (OSError,json.JSONDecodeError) as exc:
            if attempt:
                raise ProviderError(f"{stage} service did not respond correctly. Please retry.") from exc
        sleep(1.1)

def city(name):
    matches=api("https://geocoding-api.open-meteo.com/v1/search",name=name,count=1).get("results")
    if not matches:
        raise ValueError("City not found. Enter a city name only.")
    m=matches[0]
    return [m["latitude"],m["longitude"]],", ".join(filter(None,[m["name"],m.get("admin1"),m.get("country_code")]))

def samples(line,miles,step,legs=None):
    lengths=[0]
    for (a,b),(c,d) in zip(line,line[1:]):
        lengths.append(lengths[-1]+math.hypot(c-a,(d-b)*math.cos(math.radians((a+c)/2))))
    times=None
    if legs:
        def cumulative(field):
            return list(accumulate((v for leg in legs for v in leg['annotation'][field]),initial=0))
        road=cumulative('distance')
        times=cumulative('duration')
        if len(road)!=len(line) or len(times)!=len(line) or not road[-1] or not times[-1]:
            raise ValueError("Incomplete route timing data.")
        lengths=road
    j=1
    for mile in [*range(0,math.ceil(miles),step),miles]:
        target=mile/miles*lengths[-1]
        while j<len(line)-1 and lengths[j]<target:
            j+=1
        t=(target-lengths[j-1])/(lengths[j]-lengths[j-1] or 1)
        if mile==miles:
            j,t=len(line)-1,1
        fraction=(times[j-1]+t*(times[j]-times[j-1]))/times[-1] if times else mile/miles
        yield dict(mi=mile,fraction=fraction,pos=[round(x+t*(y-x),5) for x,y in zip(line[j-1],line[j])])

def met_hours(pos):
    lat,lon=[round(v,3) for v in pos]
    key=f"met:{lat}:{lon}"
    saved=cache.get(key)
    if saved is not None:
        return saved
    feed=api("https://api.met.no/weatherapi/locationforecast/2.0/compact",lat=lat,lon=lon)
    hours={}
    for row in feed["properties"]["timeseries"]:
        block=row["data"]
        hour=block.get("next_1_hours")
        if not hour:
            continue
        speed=block["instant"]["details"]["wind_speed"]
        amount=hour["details"]["precipitation_amount"]/25.4
        symbol=hour["summary"]["symbol_code"]
        snow="snow" in symbol or "sleet" in symbol
        if amount and not snow and "rain" not in symbol:
            continue
        rain=0 if "snow" in symbol else amount
        hours[int(datetime.fromisoformat(row["time"]).timestamp())]=[
            round(speed*2.236936,4),round(rain,6),round(amount*10,6) if snow else 0]
    if hours:
        cache.set(key,hours,1800)
    return hours

def fallback(points,start):
    groups={}
    for p in points:
        groups.setdefault(tuple(p["pos"]),[]).append(p)
    def fill(pos):
        hours=met_hours(pos)
        def at(offset):
            t=round(start/3600+offset)*3600
            if t not in hours:
                raise ValueError("Backup hourly data unavailable for this time. Try a departure within the next few hours.")
            return hours[t]
        preview=[at(i) for i in range(49)]
        for p in groups[pos]:
            p.update(weather=at(p["eta"]),hours=preview)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(fill,groups))

def forecasts(points,start):
    groups={}
    for p in points:
        groups.setdefault(tuple(p["pos"]),[]).append(p)
    unique=[items[0] for items in groups.values()]
    for k in range(0,len(unique),20):
        group=unique[k:k+20]
        coords=lambda i: ",".join(str(p["pos"][i]) for p in group)
        key="forecast:"+sha256((coords(0)+"|"+coords(1)).encode()).hexdigest()
        data=cache.get(key)
        if data is None:
            data=api("https://api.open-meteo.com/v1/forecast", latitude=coords(0),longitude=coords(1),
                     hourly="wind_speed_10m,rain,snowfall",wind_speed_unit="mph",precipitation_unit="inch",
                     forecast_days=10,timeformat="unixtime")
            cache.set(key,data,600)
        results=data if isinstance(data,list) else [data]
        if len(results)!=len(group):
            raise ValueError("Missing checkpoint forecasts.")
        for p,item in zip(group,results):
            h=item["hourly"]
            def at(hr):
                idx=round((start+3600*hr-h["time"][0])/3600)
                if not 0<=idx<len(h["time"]):
                    raise ValueError("Outside forecast window. Choose an earlier trip.")
                vals=[h[key][idx] for key in ("wind_speed_10m","rain","snowfall")]
                if None in vals:
                    raise ValueError("Incomplete forecast. Try another trip.")
                return vals
            for point in groups[tuple(p["pos"])]:
                point["weather"]=at(point["eta"])
                point["hours"]=[at(i) for i in range(49)]

def score(route,lb):
    totals=[0]*5
    prev=0
    for p in route["points"]:
        p["risk"]=risk(*p["weather"],lb)
        p["heat"]=[risk(*v,lb) for v in p.pop("hours")]
        totals[max(prev,p["risk"])]+=p["mi"]-sum(totals)
        prev=p["risk"]
    route["miles"]=totals
    route["peak"]=max(p["risk"] for p in route["points"])
    route["average"]=sum(i*x for i,x in enumerate(totals))/sum(totals)
    return (route["peak"]==4, totals[4],totals[3],totals[2],route["average"],route["duration"])

def resolve(q,key):
    if not q.get(key+'Pos'):
        return city(q[key][:90])
    lat,lon=map(float,q[key+'Pos'].split(','))
    if not (-90<=lat<=90 and -180<=lon<=180):
        raise ValueError("Invalid location")
    return [lat,lon],q[key][:150]

def plan(q):
    step=int(q["step"])
    lb=float(q["load"])
    start=int(q["start"])
    if step not in (10,25,50) or not 0<=lb<=200000:
        raise ValueError("Check weight and spacing.")
    demo=q.get("demo")=="1"
    if demo:
        a,b=[41.88,-87.63],[42.33,-83.05]
        names=["Chicago, IL","Detroit, MI"]
        routes=[dict(line=[a,[41.6,-87.3],via,[42.25,-83.7],b],distance=d,duration=d/55)
                for via,d in [([42.29,-85.58],283),([41.68,-85.6],305),([41.13,-85.14],337)]]
    else:
        a,x=resolve(q,"origin")
        b,y=resolve(q,"destination")
        names=[x,y]
        if a==b:
            raise ValueError("Choose different cities.")
        def drive(nodes,alternatives):
            places=";".join(f"{lon},{lat}" for lat,lon in nodes)
            options=dict(alternatives=alternatives,overview="full",annotations="distance,duration",geometries="geojson")
            for host in ("router.project-osrm.org","routing.openstreetmap.de/routed-car"):
                try:
                    result=api("https://"+host+"/route/v1/driving/"+places,**options)
                    if result.get("routes"):
                        return result["routes"]
                except ProviderError:
                    if host!="router.project-osrm.org":
                        raise
            raise ProviderError("Routing service found no road connection. Check both endpoints.")
        raw=drive([a,b],3)
        for sign in (1,-1,2,-2):
            if len(raw)>=3: break
            mid=[(a[0]+b[0])/2+sign*(b[1]-a[1])*.08,(a[1]+b[1])/2-sign*(b[0]-a[0])*.08]
            try:
                alt=drive([a,mid,b],"false")[0]
            except (OSError,KeyError,IndexError):
                continue
            if all(abs(alt["distance"]-r["distance"])>250 for r in raw):
                raw.append(alt)
        if len(raw)<3:
            raise ValueError("Three distinct options unavailable. Try another city pair.")
        routes=[dict(line=[p[::-1] for p in r["geometry"]["coordinates"]],legs=r["legs"],distance=r["distance"]/1609.344,
                     duration=r["duration"]/3600) for r in raw[:3]]
    points=[]
    for i,r in enumerate(routes):
        if not 0<r["distance"]<=step*120:
            raise ValueError("Trip too long for this spacing. Increase the interval or shorten trip.")
        r["id"]=i
        r["points"]=list(samples(r["line"],r["distance"],step,r.pop("legs",None)))
        for p in r["points"]:
            p["eta"]=p.pop("fraction")*r["duration"]
            points.append(p)
            if demo:
                def mock(t):
                    f=math.exp(-((p["mi"]-145-70*math.sin(t/5))/55)**2)
                    return [round(12+[37,16,25][i]*f,1),round(f*[.64,.15,.32][i],2),0]
                p.update(weather=mock(p["eta"]),hours=[mock(h) for h in range(49)])
    backup=False
    if not demo:
        try:
            if cache.get("weather-cooldown"):
                raise ProviderError("429")
            forecasts(points,start)
        except ProviderError as exc:
            if "429" in str(exc):
                cache.set("weather-cooldown",True,900)
            backup=True
            try:
                fallback(points,start)
            except (OSError,KeyError,TypeError) as err:
                raise ProviderError("Both weather sources unavailable. Please retry later.") from err
    routes.sort(key=lambda r:score(r,lb))
    return dict(routes=routes,names=names,start=start,demo=demo,backup=backup)

def endpoint(request):
    try:
        return JsonResponse(plan(request.POST if request.method=="POST" else request.GET))
    except ProviderError as e:
        return JsonResponse({"error":str(e)},status=502)
    except ValueError as e:
        return JsonResponse({"error":str(e)},status=400)
    except (OSError,KeyError,IndexError,TypeError,OverflowError):
        return JsonResponse({"error":"Route or forecast unavailable. Retry or use the sample trip."},status=502)

def asset(request,name="index.html"):
    return FileResponse(open(root/name,"rb"))

urlpatterns=[path("",asset),path("plan",endpoint),*[path(n,asset,{"name":n}) for n in ["bundle.js","bundle.css"]]]
if __name__=="__main__":
    from wsgiref.simple_server import make_server
    make_server("127.0.0.1",8000,application).serve_forever()
