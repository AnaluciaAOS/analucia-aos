// ORD-0081 part 4: the child of `runCutting`. argv[2] = JSON { cmd, args, cwd, timeout, maxBuffer }; prints one JSON line.
import { spawn, spawnSync } from 'node:child_process';

const { cmd, args, cwd, timeout, maxBuffer } = JSON.parse(process.argv[2]);
const win = process.platform === 'win32';
const child = spawn(cmd, args, { cwd, env: process.env, detached: !win, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
let timedOut = false;
const take = (cur, d) => (cur.length < maxBuffer ? cur + d : cur);
child.stdout.on('data', (d) => { stdout = take(stdout, d); });
child.stderr.on('data', (d) => { stderr = take(stderr, d); });
const killTree = () => {
  if (win) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }
};
const finish = (status) => { process.stdout.write(JSON.stringify({ status, stdout, stderr, timedOut })); process.exit(0); };
const timer = setTimeout(() => { timedOut = true; killTree(); setTimeout(() => finish(null), 300); }, timeout);
child.on('error', (x) => { clearTimeout(timer); stderr += String(x.message); finish(null); });
child.on('close', (code) => { clearTimeout(timer); if (timedOut) return; finish(code); });
