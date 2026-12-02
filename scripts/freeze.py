"""Reconstruct the normalized snapshot from verified original HTTP bodies (stdlib only)."""
if not __debug__:
    raise RuntimeError("Verification requires Python assertions enabled")
import argparse
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
TARGET=ROOT/"data/solana_pools_snapshot_20261202.json"
def read(path):
    return json.loads((ROOT/path).read_bytes())
def freeze():
    selection,manifest=read("data/selection.json"),read("data/requests.json")
    for key,rec in manifest.items():
        assert key and all(c.isascii() and (c.isalnum() or c=="-") for c in key)
        assert rec["file"]=="data/raw/"+key+".json" and rec["httpStatus"]==200
        assert rec["url"].startswith("https://api.geckoterminal.com/api/v2/")
        raw=(ROOT/rec["file"]).read_bytes()
        assert len(raw)==rec["bytes"] and hashlib.sha256(raw).hexdigest()==rec["sha256"],rec["file"]
    pools=[]
    for row in selection["pools"]:
        addr=row["address"]
        src=[manifest[row["metadata"]],manifest["day-"+addr]]
        meta=next(p for p in read(src[0]["file"])["data"] if p["attributes"]["address"]==addr)
        assert src[1]["url"].split("?")[0].endswith("/networks/solana/pools/"+addr+"/ohlcv/day")
        doc=read(src[1]["file"])
        bars=doc["data"]["attributes"]["ohlcv_list"]
        if len(bars)>1 and bars[0][0]>bars[-1][0]:
            bars=bars[::-1]
        assert all(a[0]<b[0] for a,b in zip(bars,bars[1:])),addr
        bars=[b for b in bars if selection["start"]<=b[0]<selection["endExclusive"]]
        a,rel=meta["attributes"],meta["relationships"]
        base,quote=tuple(rel[k]["data"]["id"].removeprefix("solana_") for k in ["base_token","quote_token"])
        assert (base,quote)==tuple(doc["meta"][k]["address"] for k in ["base","quote"])
        pools.append(dict(address=addr,name=a["name"],dex=rel["dex"]["data"]["id"],base=base,quote=quote,
            reserveUsd=float(a["reserve_in_usd"]),createdUTC=a["pool_created_at"],candles=bars,sources=src))
        if len(bars)<2:
            pools[-1]["historyWindow"]=dict(start=selection["start"],endExclusive=selection["endExclusive"],observed=len(bars),sha256=src[1]["sha256"])
    return dict(title="Solana stress cohort",source="frozen",capturedUTC=max(r["capturedUTC"] for p in pools for r in p["sources"]),
        intervalSeconds=86400,start=selection["start"],endExclusive=selection["endExclusive"],pools=pools,
        attribution="Data provided by CoinGecko",attributionUrl="https://www.coingecko.com/",
        onchainUrl="https://www.geckoterminal.com/")
if __name__=="__main__":
    arg=argparse.ArgumentParser()
    arg.add_argument("--verify",action="store_true")
    ds=freeze()
    contents=json.dumps(ds,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n"
    if arg.parse_args().verify:
        if TARGET.read_bytes()!=contents.encode(): raise SystemExit("Snapshot differs from its receipts")
    else:
        TARGET.write_text(contents)
    print(len(ds["pools"]),"pools;",sum(len(p["candles"]) for p in ds["pools"]),"real candles;",ds["capturedUTC"])
