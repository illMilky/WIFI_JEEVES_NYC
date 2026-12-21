"""Create an offline, versioned atlas and public Wi-Fi snapshot. No runtime APIs."""
import argparse, datetime as dt, gzip, hashlib, io, json, math, shutil, struct, time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT=Path(__file__).resolve().parent
BASE="https://data.cityofnewyork.us"
SOURCES={"npnk-wrj8":"Open space Wi-Fi", "yjub-udmw":"NYC Wi-Fi hotspots", "s4kf-3yrf":"LinkNYC kiosks"}
MINIMUM={"npnk-wrj8":400,"yjub-udmw":2000,"s4kf-3yrf":1500}
COUNTIES=("36005","36047","36061","36081","36085")
SHORE="https://raw.githubusercontent.com/dwillis/nyc-maps/598f08a18c0764110846bf069a11249f1bfd09da/boroughs.geojson"
YEAR=2024

def download(url):
    for attempt in range(3):
        try:
            with urlopen(Request(url,headers={"User-Agent":"WIFI-JEEVES-NYC/1.0 (public-data static map)"}),timeout=120) as r:
                return r.read()
        except (OSError,TimeoutError) as e:
            if attempt==2: raise
            print(f"Retry {url}: {e}",flush=True); time.sleep(2**attempt)
def fetch(url): return json.loads(download(url))
def cached(cache,name,url):
    p=cache/name
    if not p.exists():
        data=download(url); p.write_bytes(data)
    return p.read_bytes()
def compact(value): return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode()
def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True); tmp=path.with_suffix(path.suffix+".tmp"); tmp.write_bytes(data); tmp.replace(path)
def rows(dataset,limit=1000):
    offset=0
    result=[]
    while True:
        url=f"{BASE}/resource/{dataset}.json?"+urlencode({"$limit":limit,"$offset":offset,"$order":":id"})
        page=fetch(url)
        if not isinstance(page,list): raise ValueError(f"Invalid rows: {dataset}")
        result.extend(page)
        if len(page)<limit: break
        offset+=limit
    return result
def clean(value): return str(value or "").strip()
def pick(row,*keys): return next((clean(row.get(k)) for k in keys if clean(row.get(k))),"")
def provider_key(s):
    s=clean(s).lower()
    if "linknyc" in s or "citybridge" in s or "city bridge" in s: return "linknyc"
    if "spectrum" in s or "time warner" in s: return "spectrum"
    if "altice" in s or "cablevision" in s or "optimum" in s: return "altice"
    return "".join(c for c in s if c.isalnum())
def coords(row):
    try:
        lat,lon=float(row["latitude"]),float(row["longitude"])
        if 40.49<=lat<=40.925 and -74.27<=lon<=-73.69 and math.isfinite(lat+lon): return round(lon,6),round(lat,6)
    except (ValueError,TypeError,KeyError): pass
    return None
def normalize(dataset,row,source_date):
    pt=coords(row)
    if not pt: return None
    if dataset=="s4kf-3yrf":
        if clean(row.get("link_installation_status")).lower()!="live" or "payphone" in clean(row.get("planned_kiosk_type")).lower(): return None
        name=pick(row,"street_address","link_site_id") or "LinkNYC kiosk"
        return dict(lon=pt[0],lat=pt[1],name=name,provider="LinkNYC",ssid="",access="Free",address=pick(row,"street_address"),source=dataset,date=source_date,legacy=False,id="link:"+pick(row,"link_site_id"))
    provider=pick(row,"provider")
    # A new, dedicated kiosk dataset replaces stale LinkNYC/CityBridge records.
    if provider_key(provider)=="linknyc": return None
    name=pick(row,"public_space_open_space_name","name","location") or provider or "Public Wi-Fi"
    return dict(lon=pt[0],lat=pt[1],name=name,provider=provider,ssid=pick(row,"ssid"),access=pick(row,"type","wifi_type"),address=pick(row,"location","public_space_open_space"),source=dataset,date=source_date,legacy=True,id=dataset+":"+pick(row,"objectid","oid","hotspot_dataset_object_id"))
def merge_records(records):
    result=[]; keys={}; ids=set()
    # Citywide data is first; enrich it with the overlapping open-space SSID.
    for item in records:
        if not item: continue
        if item["id"] in ids and item["id"].split(":")[-1]: continue
        ids.add(item["id"])
        key=(round(item["lon"],5),round(item["lat"],5),provider_key(item["provider"]))
        other=keys.get(key)
        if other and not (not item["legacy"] and item["id"]!=other["id"]):
            for k in ("ssid","access","address"):
                if not other[k] and item[k]: other[k]=item[k]
            if item["source"] not in other["sources"]: other["sources"].append(item["source"])
            continue
        item["sources"]=[item["source"]]
        result.append(item); keys[key]=item
    return sorted(result,key=lambda x:(x["lon"],x["lat"],x["id"]))
def source_date(meta):
    timestamp=meta.get("rowsUpdatedAt")
    return dt.datetime.fromtimestamp(timestamp,dt.timezone.utc).date().isoformat() if timestamp else "Unknown"
def snapshot(previous=None):
    records=[]; metadata={}
    for dataset in ("s4kf-3yrf","yjub-udmw","npnk-wrj8"):
        meta=fetch(f"{BASE}/api/views/{dataset}")
        data=rows(dataset)
        last=(previous or {}).get("sources",{}).get(dataset,{}).get("rows",0)
        if len(data)<max(MINIMUM[dataset],last*.8): raise ValueError(f"Unexpectedly low row count for {dataset}: {len(data)}")
        invalid=sum(coords(r) is None for r in data)
        if invalid>len(data)*.05: raise ValueError(f"Invalid coordinates for {dataset}: {invalid}")
        updated=source_date(meta)
        selected=[r for row in data if (r:=normalize(dataset,row,updated))]
        if dataset=="s4kf-3yrf" and len(selected)<1000: raise ValueError("LinkNYC live kiosk count unexpectedly low")
        metadata[dataset]={"name":SOURCES[dataset],"rows":len(data),"valid":len(selected),"data_updated":updated}
        records.extend(selected); print(dataset,len(data),"rows;",len(selected),"eligible",flush=True)
    pins=merge_records(records)
    if len(pins)<1500: raise ValueError("Insufficient merged hotspot records")
    return {"checked":dt.datetime.now(dt.timezone.utc).date().isoformat(),"sources":metadata,"hotspots":pins}

def simplify(points,tolerance):
    if len(points)<3:return points
    keep={0,len(points)-1}; stack=[(0,len(points)-1)]
    while stack:
        first,last=stack.pop();x,y=points[first];dx,dy=points[last][0]-x,points[last][1]-y
        denom=dx*dx+dy*dy;largest,pivot=tolerance*tolerance,None
        for i in range(first+1,last):
            px,py=points[i][0]-x,points[i][1]-y
            t=max(0,min(1,(px*dx+py*dy)/denom)) if denom else 0
            error=(px-t*dx)**2+(py-t*dy)**2
            if error>largest: largest,pivot=error,i
        if pivot is not None:
            keep.add(pivot);stack.extend(((first,pivot),(pivot,last)))
    return [points[i] for i in sorted(keep)]
def encode(points,tolerance):
    grid=[(round((p[0]+74.26)*100000),round((p[1]-40.49)*100000)) for p in points]
    return [v for p in simplify(grid,tolerance) for v in p]
def shapes(geometry,tolerance):
    if not geometry or geometry["type"] not in ("Polygon","MultiPolygon"):return []
    polys=geometry["coordinates"] if geometry["type"]=="MultiPolygon" else [geometry["coordinates"]]
    return [rings for poly in polys if (rings:=[r for ring in poly if len(r:=encode(ring,tolerance))>=8])]
def street_lines(data):
    with ZipFile(io.BytesIO(data)) as archive:
        shp=archive.read(next(n for n in archive.namelist() if n.endswith(".shp")))
        dbf=archive.read(next(n for n in archive.namelist() if n.endswith(".dbf")))
    count,header,width=struct.unpack_from("<IHH",dbf,4)
    fields={};off=1
    for field in range(32,header-1,32):
        name=dbf[field:field+11].split(b"\0")[0].decode("ascii")
        length=dbf[field+16];fields[name]=(off,length);off+=length
    if "MTFCC" not in fields or "FULLNAME" not in fields: raise ValueError("Missing TIGER fields")
    pos=100
    for i in range(count):
        size=struct.unpack_from(">I",shp,pos+4)[0]*2;start=pos+8;pos=start+size
        if struct.unpack_from("<I",shp,start)[0]!=3: continue
        base=header+i*width
        def value(k):
            offset,n=fields[k];return dbf[base+offset:base+offset+n].decode("latin-1").strip()
        major=int(value("MTFCC") in ("S1100","S1200"))
        name=value("FULLNAME")
        parts,vertices=struct.unpack_from("<II",shp,start+36)
        cuts=list(struct.unpack_from(f"<{parts}I",shp,start+44))+[vertices]
        co=start+44+4*parts
        for a,b in zip(cuts,cuts[1:]):
            pts=list(struct.iter_unpack("<dd",shp[co+16*a:co+16*b]))
            if len(pts)>1: yield [major,encode(pts,3),name]
def park_shapes():
    parks=[]; offset=0; limit=100
    while True:
        url=f"{BASE}/resource/xhvt-s4va.geojson?"+urlencode({"$limit":limit,"$offset":offset,"$order":":id","$select":"gispropnum,propertyname,multipolygon"})
        payload=fetch(url); features=payload.get("features")
        if not isinstance(features,list): raise ValueError("Park layer invalid")
        for feature in features:
            name=clean(feature.get("properties",{}).get("propertyname"))
            n=name.lower()
            if "community garden" in n or ("park avenue" in n and "mall" in n): continue
            parks.extend(shapes(feature.get("geometry"),3))
        if len(features)<limit:break
        offset+=limit
    if len(parks)<100: raise ValueError("Park layer incomplete")
    return parks
def atlas(cache):
    coast=json.loads(cached(cache,"boroughs.geojson",SHORE))
    land=[poly for f in coast["features"] for poly in shapes(f["geometry"],4)]
    roads=[]
    for county in COUNTIES:
        name=f"tl_{YEAR}_{county}_roads.zip"
        lines=list(street_lines(cached(cache,name,f"https://www2.census.gov/geo/tiger/TIGER{YEAR}/ROADS/{name}")))
        if len(lines)<100: raise ValueError(f"Missing roads for {county}")
        roads.extend(lines)
    parks=park_shapes()
    print(f"Atlas: {len(land)} land shapes, {len(roads)} street segments, {len(parks)} park shapes",flush=True)
    return gzip.compress(compact({"land":land,"roads":roads,"parks":parks}),mtime=0)
def build(cache,out,generated):
    previous_path=generated/"hotspots.json"
    previous=json.loads(previous_path.read_bytes()) if previous_path.exists() else None
    # Complete all network work before touching the prior snapshot.
    a=atlas(cache); s=compact(snapshot(previous))
    generated.mkdir(parents=True,exist_ok=True)
    write(generated/"atlas.json.gz",a);write(previous_path,s)
    if out.exists(): shutil.rmtree(out)
    shutil.copytree(ROOT/"app",out)
    shutil.copy2(ROOT/"assets/logo.png",out/"logo.png")
    shutil.copy2(generated/"atlas.json.gz",out/"atlas.json.gz")
    shutil.copy2(previous_path,out/"hotspots.json")
    files=[p for p in sorted(out.iterdir()) if p.is_file() and p.name!="sw.js"]
    version=hashlib.sha256(b"".join(p.read_bytes() for p in files)+(out/"sw.js").read_bytes()).hexdigest()[:16]
    worker=(out/"sw.js").read_text().replace("__VERSION__",version)
    (out/"sw.js").write_text(worker)
    print("Snapshot successfully built:",version,flush=True)
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--cache",type=Path,default=ROOT/".cache"); parser.add_argument("--out",type=Path,default=ROOT/"dist")
    parser.add_argument("--generated",type=Path,default=ROOT/"data")
    args=parser.parse_args();args.cache.mkdir(parents=True,exist_ok=True);build(args.cache,args.out,args.generated)
