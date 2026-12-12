import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const scripts=readdirSync('scripts').filter(path=>path.endsWith('.mjs'));
for (const script of scripts) execFileSync(process.execPath,['--check','scripts/'+script],{stdio:'inherit'});
execFileSync('python3',['-W','error','-c',[
  'from pathlib import Path',
  'files = [p for folder in ("scripts", "tests") for p in Path(folder).glob("*.py")]',
  'for p in files: compile(p.read_bytes(), str(p), "exec")',
  'print(len(files), "Python modules checked")'
].join('\n')],{stdio:'inherit'});
console.log(scripts.length,'JavaScript modules checked');
