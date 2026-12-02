"""Build a flat, allowlisted release ZIP with a checksum for every member."""
import argparse
import hashlib
import zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
FILES=[".env.example",".gitignore",".npmrc","Gemini交付.md","LICENSE","NOTICE","README.md","index.html","package.json","package-lock.json","tsconfig.json","vite.config.ts"]
DIRS=["LICENSES","core","data","dist","docs","scripts","tests","web","vendor/npm-cache/_cacache"]
def members():
    contents=set(ROOT/k for k in FILES)
    for name in DIRS:
        for f in (ROOT/name).rglob("*"):
            if f.is_file() and not any(p in (".DS_Store","__pycache__") for p in f.parts): contents.add(f)
    for f in contents:
        if f.is_symlink() or ROOT not in f.resolve().parents: raise ValueError("Unexpected link")
    return sorted(contents,key=lambda f:f.relative_to(ROOT).as_posix())
def pack(dest):
    dest.parent.mkdir(parents=True,exist_ok=True)
    files=members()
    sums="".join(hashlib.sha256(f.read_bytes()).hexdigest()+"  "+f.relative_to(ROOT).as_posix()+"\n" for f in files)
    (ROOT/"SHA256SUMS").write_text(sums)
    with zipfile.ZipFile(dest,"x",zipfile.ZIP_DEFLATED,compresslevel=6) as out:
        for f in files+[ROOT/"SHA256SUMS"]:
            info=zipfile.ZipInfo(f.relative_to(ROOT).as_posix(),(2026,12,2,0,0,0))
            info.external_attr=0o100644<<16;info.compress_type=zipfile.ZIP_DEFLATED
            out.writestr(info,f.read_bytes())
    print(str(dest.name),len(files)+1,"members",dest.stat().st_size,"bytes")
if __name__=="__main__":
    a=argparse.ArgumentParser();a.add_argument("destination",type=Path);pack(a.parse_args().destination)
