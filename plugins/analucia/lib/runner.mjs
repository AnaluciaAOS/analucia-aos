// The one runner that finds the newest installed plugin (ORD-0040 part 4, ORD-0043 part 12, ORD-0055 part 1 item 3).
// Three users, one text: the click launchers and the pre-push hook run RUNNER inside `node -e "…"`, and a printed
// command runs SHIM, the same search as a file that sits next to the version folders of the installed plugin
// (<configuration>/plugins/cache/<marketplace>/analucia/aos.cjs). So no launcher, no hook and no printed command names
// a path with a version number, and an update of the plugin never leaves an old path behind.

// Exit code of the runner when no copy of the plugin was found.
export const NOT_FOUND_EXIT = 86;

// The search, shared: `cache` is <configuration>/plugins/cache; it leaves the newest aos.mjs in `aos` (numeric order:
// 0.10.0 is newer than 0.9.0), over every marketplace the plugin was installed from.
const SCAN = [
  "const num=(v)=>v.split('.').map(Number);",
  'const found=[];',
  // every marketplace the plugin was installed from: the public one and the private one have their own names
  'for(const m of (fs.existsSync(cache)?fs.readdirSync(cache):[])){',
  "const base=path.join(cache,m,'analucia');",
  'for(const v of (fs.existsSync(base)?fs.readdirSync(base):[])){',
  "if(v.split('.').length===3&&v.split('.').every((n)=>String(Number(n))===n)&&fs.existsSync(path.join(base,v,'bin','aos.mjs')))found.push([v,path.join(base,v,'bin','aos.mjs')]);",
  '}}',
  'found.sort((x,y)=>{const a=num(x[0]),b=num(y[0]);return a[0]-b[0]||a[1]-b[1]||a[2]-b[2];});',
  `if(!found.length)process.exit(${NOT_FOUND_EXIT});`,
  'aos=found[found.length-1][1];',
];
const RUN = [
  "const r=cp.spawnSync(process.execPath,[aos,...process.argv.slice(2)],{stdio:'inherit'});",
  'process.exit(r.status===null?1:r.status);',
];

// The runner, the same text in every launcher and in the hook: it runs inside `node -e "…"`, so it holds no double
// quote, percent sign, dollar sign, backtick or backslash. argv[1] is the launcher's folder, the rest are the aos arguments.
export const RUNNER = [
  "const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');",
  'const here=process.argv[1];',
  "let aos=path.join(here,'plugins','analucia','bin','aos.mjs');",
  'if(!fs.existsSync(aos)){',
  "const cfg=(process.env.CLAUDE_CONFIG_DIR||'').trim()||path.join(os.homedir(),'.claude');",
  "const cache=path.join(cfg,'plugins','cache');",
  ...SCAN,
  '}',
  ...RUN,
].join('');

// The same search as a file: it finds the cache from its own place (two folders up), so it needs no setting.
export const SHIM_NAME = 'aos.cjs';
export const SHIM = [
  '// Analucia: written by the plugin. It runs the newest installed version of aos (no version number in this path).',
  "const fs=require('fs'),path=require('path'),cp=require('child_process');",
  "const cache=path.resolve(__dirname,'..','..');",
  'let aos;',
  ...SCAN,
  ...RUN,
  '',
].join('\n');
