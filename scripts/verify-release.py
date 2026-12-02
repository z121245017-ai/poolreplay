"""Unpack into a new empty directory, scan contents, rebuild offline and query npm advisories."""
if not __debug__:
    raise RuntimeError("Verification requires Python assertions enabled")
import argparse
import base64
import csv
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile
import stat
import unicodedata

ROOT=Path(__file__).resolve().parents[1]
def digest(data):return hashlib.sha256(data).hexdigest()
def run(args,cwd,env=None):
    out=subprocess.run(args,cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    if out.returncode:raise RuntimeError("Command failed: "+" ".join(args[:3])+"\n"+out.stdout[-2500:])
    return out.stdout
def validate(archive,write,save,browser=False):
    work=ROOT/".work";work.mkdir(exist_ok=True)
    job=Path(tempfile.mkdtemp(prefix="unpack-",dir=work));tree=job/"product";tree.mkdir()
    with zipfile.ZipFile(archive) as z:
        names=z.namelist()
        members=set(names)
        assert "SHA256SUMS" in members and len(names)==len({unicodedata.normalize("NFC",n).casefold() for n in names})
        for entry in z.infolist():
            rel=entry.filename
            assert rel and not rel.startswith("/") and "\\" not in rel and ":" not in rel
            assert not any(part in ("",".","..") for part in rel.split("/"))
            assert not stat.S_ISLNK(entry.external_attr >> 16),rel
        hashes={}
        for line in z.read("SHA256SUMS").decode("utf-8").splitlines():
            h,rel=line.split("  ",1)
            assert re.fullmatch("[0-9a-f]{64}",h) and rel in members and rel!="SHA256SUMS" and rel not in hashes
            hashes[rel]=h
        assert set(hashes)==members-{"SHA256SUMS"}
        for rel,h in hashes.items():
            assert digest(z.read(rel))==h,rel
        z.extractall(tree)
    evidence={"docs/qa/privacy.json","docs/qa/unpacked.json"}
    product=digest("".join(hashes[k]+"  "+k+"\n" for k in sorted(hashes) if k not in evidence).encode())
    assert ".env.example" in names and not any(Path(k).name==".env" or any(x in Path(k).parts for x in [".git","node_modules","_logs",".work"]) for k in names)
    assert (tree/".npmrc").read_text()=="registry=https://registry.npmjs.org/\nfund=false\n"
    patterns=[re.compile(rb"CG-[A-Za-z0-9_-]{20,}"),re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9/+]{16,}")]
    home=os.path.expanduser("~").encode()
    lock=json.loads((tree/"package-lock.json").read_bytes())
    allowed={p.get("integrity") for p in lock["packages"].values()}
    cache_archives=0;text_files=0
    for k in hashes:
        data=(tree/k).read_bytes()
        if b"\x00" not in data[:16384]:
            assert home not in data,k
            assert not any(p.search(data) for p in patterns),k
            text_files+=1
        if k.startswith("vendor/npm-cache/_cacache/content-v2/") and data.startswith(b"\x1f\x8b"):
            assert "sha512-"+base64.b64encode(hashlib.sha512(data).digest()).decode() in allowed,k
            cache_archives+=1
    assert cache_archives>20
    report=job/"leaks.json"
    result=subprocess.run(["gitleaks","dir",str(tree),"--no-banner","--redact","--max-archive-depth","2","--report-format","json","--report-path",str(report)],capture_output=True,text=True)
    findings=json.loads(report.read_bytes()) if report.exists() else None
    if result.returncode or findings!=[]:
        raise ValueError("Gitleaks status "+str(result.returncode)+"; redacted rules/paths "+str([(x.get("RuleID"),x.get("File","").replace(str(tree),"")) for x in (findings or [])][:20]))
    privacy=dict(checkedUTC=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),productSHA256=product,
        gitleaksFindings=0,archiveTraversalDepth=2,originalTextFilesChecked=text_files,privateHomePathMatches=0,
        coinGeckoKeyMatches=0,privateKeyMaterialMatches=0,realEnvFiles=0,offlineNpmTarballsMatchedToLockIntegrity=cache_archives,
        scope="Extracted package, original responses, statements, bundled HTML, sources and local npm cache. Public Solana addresses are pool/token identifiers.")
    def dist_files():return {f.relative_to(tree).as_posix():digest(f.read_bytes()) for f in (tree/"dist").rglob("*") if f.is_file()}
    original_dist=dist_files();prior=original_dist["dist/offline.html"]
    # Use a cache copy to keep the archive verification input immutable.
    cache=job/"npm-cache";shutil.copytree(tree/"vendor/npm-cache/_cacache",cache/"_cacache")
    env=dict(os.environ,npm_config_cache=str(cache),npm_config_registry="https://registry.npmjs.org/",npm_config_update_notifier="false",NO_COLOR="1")
    node=run(["node","--version"],tree,env).strip();assert node.startswith("v24.")
    run(["npm","ci","--offline","--no-audit","--no-fund"],tree,env)
    tests=run(["npm","test"],tree,env);m=re.search(r"Tests\s+(\d+) passed",tests);assert m,tests
    build=run(["npm","run","build"],tree,env)
    assert dist_files()==original_dist,"Rebuild changed binary distribution"
    run(["npm","run","verify:data"],tree,env)
    run(["node","core/cli.ts","export","--out",str(job/"statements")],tree,env)
    for f in (tree/"docs/statements").iterdir():assert f.read_bytes()==(job/"statements"/f.name).read_bytes(),f.name
    rec=json.loads(run(["python3","scripts/reconcile.py",str(job/"statements")],tree,env))
    assert rec==json.loads((tree/"docs/qa/reconciliation.json").read_bytes())
    oracle=job/"review-math.json"
    run(["python3","scripts/review-math.py","--receipt",str(oracle)],tree,env)
    assert json.loads(oracle.read_bytes())==json.loads((tree/"docs/qa/review-math.json").read_bytes())
    oracle_data=json.loads(oracle.read_bytes())
    capture_checks=run(["python3","-m","unittest","discover","-s","tests","-p","test_capture.py"],tree,env)
    assert "OK" in capture_checks
    if browser:run(["npm","run","qa:browser"],tree,env)
    audits={}
    for kind,flags in (("all",[]),("production",["--omit=dev"])):
        audit=json.loads(run(["npm","audit","--json",*flags],tree,env))
        assert audit["metadata"]["vulnerabilities"]["total"]==0;audits[kind]=audit["metadata"]
    deps=lock["packages"];assert not any(k.endswith("/tinypool") for k in deps)
    result=dict(checkedUTC=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),productSHA256=product,node=node,
        npm=run(["npm","--version"],tree,env).strip(),vitest=deps["node_modules/vitest"]["version"],tinypoolPackages=0,
        offlineInstall=True,passedTests=int(m.group(1)),offlineBuildByteIdentical=True,offlineHtmlSHA256=prior,
        allBuiltAssetsByteIdentical=True,replayOracleScenarios=len(oracle_data["replayScenarios"]),lpOracleScenarios=oracle_data["lpVenueScenarios"],captureReceiptTests=True,
        rawSnapshotReconstructed=True,defaultStatementsByteIdentical=True,typedFields=rec["typedFields"],audits=audits)
    if write:
        for path,data in [(ROOT/"docs/qa/privacy.json",privacy),(ROOT/"docs/qa/unpacked.json",result)]:
            path.write_text(json.dumps(data,indent=2)+"\n")
    else:
        for k in evidence:assert json.loads((tree/k).read_bytes())["productSHA256"]==product
    final=dict(zipSHA256=digest(archive.read_bytes()),zipBytes=archive.stat().st_size,verifiedMembers=len(names),privacy=privacy,unpacked=result)
    if browser:final["extractedBrowser"]=json.loads((tree/"docs/qa/chromium.json").read_bytes())
    if save:save.write_text(json.dumps(final,indent=2)+"\n")
    print(json.dumps({k:final[k] for k in ["zipSHA256","zipBytes","verifiedMembers"]}),"tests",m.group(1),"audits",*[v["vulnerabilities"]["total"] for v in audits.values()],"Gitleaks",len(findings))
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("archive",type=Path);p.add_argument("--write-receipts",action="store_true");p.add_argument("--result",type=Path)
    p.add_argument("--browser",action="store_true",help="Exercise Chromium against this extracted and rebuilt package")
    args=p.parse_args();validate(args.archive,args.write_receipts,args.result,args.browser)
