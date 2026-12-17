import { build } from 'esbuild'
await build({
  entryPoints:['ui/main.jsx'], outfile:'dist/client.js', bundle:true, format:'cjs',
  external:['react'], loader:{'.css':'text','.gif':'dataurl'}, target:'es2022',
  banner:{js:'window.__ModuleLoader__.load({id:"dsh-openskydive",factory:require=>{const module={exports:{}};const exports=module.exports;'},
  footer:{js:'return module.exports;}});'}
})
