import { readFileSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
let html=readFileSync('dist/index.html','utf8');
const asset=name=>readFileSync(resolve('dist',name.replace(/^\.?\//,'')),'utf8');
html=html.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g,(_,path)=>
  '<script type="module">'+asset(path).replace(/<\/script/gi,'<\\/script')+'</script>');
html=html.replace(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g,(_,path)=>'<style>'+asset(path)+'</style>');
if (/(?:src|href)="(?:\.\/)?assets\//.test(html)) throw new Error('Unbundled offline asset');
writeFileSync('dist/offline.html',html);
