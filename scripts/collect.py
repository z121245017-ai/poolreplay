"""Capture immutable GeckoTerminal response bytes. Run discovery, then capture by address."""
import argparse
import datetime as dt
import hashlib
import json
import base64
import fcntl
import os
import tempfile
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw"
MANIFEST = ROOT / "data/requests.json"
BASE = "https://api.geckoterminal.com/api/v2"
SOL = "So11111111111111111111111111111111111111112"
JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"

def atomic_write(path, body):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp=Path(f.name)
        try:
            f.write(body)
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    os.replace(tmp,path)
    directory=os.open(path.parent,os.O_RDONLY)
    try:os.fsync(directory)
    finally:os.close(directory)

def get(name, path, **params):
    url=BASE+path+("?" + urlencode(params) if params else "")
    target=RAW/(name+".json")
    state=ROOT/".work"/"capture"
    state.mkdir(parents=True,exist_ok=True)
    with (state/"requests.lock").open("a+b") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        records=json.loads(MANIFEST.read_bytes()) if MANIFEST.exists() else {}
        old=records.get(name)
        journal=state/(name+".pending.json")
        if old is not None:
            if old["url"]!=url: raise ValueError("Immutable capture name already bound to another URL")
            body=target.read_bytes()
            if len(body)!=old["bytes"] or hashlib.sha256(body).hexdigest()!=old["sha256"]: raise ValueError("Captured bytes changed")
            journal.unlink(missing_ok=True)
            return json.loads(body)["data"]
        if journal.exists():
            pending=json.loads(journal.read_bytes())
            rec=pending["receipt"];body=base64.b64decode(pending["body"],validate=True)
            if (rec["url"]!=url or rec["file"]!=str(target.relative_to(ROOT)) or rec["httpStatus"]!=200 or
                    rec["bytes"]!=len(body) or hashlib.sha256(body).hexdigest()!=rec["sha256"] or "data" not in json.loads(body)):
                raise ValueError("Pending capture mismatch")
            dt.datetime.fromisoformat(rec["capturedUTC"].replace("Z","+00:00"))
        else:
            if target.exists(): raise ValueError("Unbound body has no acquisition receipt")
            time.sleep(12)
            response=subprocess.check_output(["curl","--fail","--silent","--show-error","--retry","2","--retry-delay","40",
                "--max-time","35","--proto","=https","--write-out","\\n%{http_code}",url])
            body,status=response.rsplit(b"\n",1)
            if status!=b"200" or "data" not in json.loads(body): raise ValueError("Expected a complete HTTP 200 data response")
            rec=dict(url=url,file=str(target.relative_to(ROOT)),sha256=hashlib.sha256(body).hexdigest(),bytes=len(body),
                httpStatus=int(status),capturedUTC=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
            atomic_write(journal,json.dumps({"receipt":rec,"body":base64.b64encode(body).decode("ascii")}).encode())
        if target.exists() and target.read_bytes()!=body: raise ValueError("Existing body conflicts with pending capture")
        atomic_write(target,body)
        records[name]=rec
        atomic_write(MANIFEST,(json.dumps(records,indent=2,sort_keys=True)+"\n").encode())
        journal.unlink()
        return json.loads(body)["data"]

def discover():
    pools = get("discovery-sol","/networks/solana/tokens/"+SOL+"/pools",page=1)
    pools += get("discovery-jup","/networks/solana/tokens/"+JUP+"/pools",page=1)
    for term in ["LIBRA","MELANIA","HAWK","PNUT"]:
        pools += get("search-"+term, "/search/pools", query=term, network="solana", page=1)
    for p in pools:
        a, rel = p["attributes"], p["relationships"]
        print(a["name"], rel["dex"]["data"]["id"], a["address"],
              a["reserve_in_usd"], a.get("pool_created_at"), flush=True)

def capture():
    selection = json.loads((ROOT/"data/selection.json").read_text())
    for row in selection["pools"]:
        addr = row["address"]
        path = "/networks/solana/pools/"+addr
        candidates = json.loads((RAW / (row["metadata"]+".json")).read_bytes())["data"]
        meta = next(p for p in candidates if p["attributes"]["address"]==addr)
        data = get("day-"+addr, path+"/ohlcv/day", limit=selection["days"],
                   before_timestamp=selection["endExclusive"]-1, currency="usd", token="base",
                   include_empty_intervals="false")
        candles = sorted(b for b in data["attributes"]["ohlcv_list"] if selection["start"]<=b[0]<selection["endExclusive"])
        peak, dd = 0, 0
        for ts, op, hi, lo, close, volume in candles:
            peak = max(peak, close)
            if peak: dd = max(dd, 1-close/peak)
        print(meta["attributes"]["name"], addr, len(candles), round(dd*100,2), flush=True)

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("stage", choices=["discover","capture"])
    args=parser.parse_args()
    RAW.mkdir(exist_ok=True, parents=True)
    (discover if args.stage=="discover" else capture)()
