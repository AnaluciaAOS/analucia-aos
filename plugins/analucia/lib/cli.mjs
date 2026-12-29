// ORD-0029 B: every command the tools print is one the user can paste on their own machine, as is, on one line.
// `aos` is not on the PATH and plugins/analucia/ exists only in the plugin's own repository, so printed commands
// use the absolute path of this installed copy of the CLI. Marketplace and install commands name the plugin's
// own marketplace (never the project's repository) by its full HTTPS address (SSH needs a GitHub key).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUNNER, SHIM, SHIM_NAME } from './runner.mjs';

const posix = (p) => p.split(sep).join('/');
export const PLUGIN_DIR = posix(fileURLToPath(new URL('../', import.meta.url))).replace(/\/$/, '');
export const AOS_BIN = `${PLUGIN_DIR}/bin/aos.mjs`;
export const PLUGIN = 'analucia';
export const MARKETPLACE = { name: 'analucia-aos', url: 'https://github.com/AnaluciaAOS/analucia-aos.git' };
// ORD-0043 part 7: the private repository has its own marketplace name; an installation from either one counts.
export const MARKETPLACE_NAMES = [MARKETPLACE.name, 'analucia-aos-private'];

// ORD-0055 part 1 item 3 (OBS-221, OBS-256): no command the plugin prints names a path with a version number. An
// installed copy lives under <configuration>/plugins/cache/<marketplace>/analucia/<x.y.z>/: its commands name the file
// aos.cjs next to the version folders, which runs the newest installed version (the runner of the launchers, lib/runner.mjs).
// The file is written when a command is first printed; where it cannot be written, the command carries the runner itself.
const VERSIONED_BIN_RE = /^(.*)\/\d+\.\d+\.\d+\/bin\/aos\.mjs$/;
const shimReady = new Map();
function ensureShim(file) {
  if (!shimReady.has(file)) {
    let ok = false;
    try {
      if (!existsSync(file) || readFileSync(file, 'utf8') !== SHIM) writeFileSync(file, SHIM);
      ok = true;
    } catch { /* a folder that cannot be written: the command carries the runner */ }
    shimReady.set(file, ok);
  }
  return shimReady.get(file);
}
// The command for the copy of the CLI at `bin` (a posix path): as it is when its path has no version, else version-free.
export function commandFor(bin, { ensure = ensureShim } = {}) {
  const m = VERSIONED_BIN_RE.exec(bin);
  if (!m) return `node "${bin}"`;
  const shim = `${m[1]}/${SHIM_NAME}`;
  return ensure(shim) ? `node "${shim}"` : `node -e "${RUNNER}" .`;
}

// The command that runs aos here: node "<absolute path>" (quoted: Windows user folders may hold spaces).
export const aosCommand = () => commandFor(AOS_BIN);

// The aos subcommands (bin/aos.mjs), so prose like "run aos validate" can be turned into a command that exists.
export const SUBCOMMANDS = ['backup', 'review', 'workflow', 'pause', 'resume-order', 'unblock', 'sign', 'metrics', 'adopt', 'eval', 'init', 'permissions',
  'role', 'ask', 'ceo', 'admit', 'cost', 'explain', 'validate', 'event', 'verify-log', 'derive', 'history', 'run', 'verify', 'close', 'halt',
  'resume', 'check-writeback', 'hook', 'agents-md', 'check-roles', 'check-push', 'install-git-hooks', 'next', 'launchers', 'drafts', 'ids', 'antecedents', 'docs', 'preflight', 'repair-log', 'status', 'dispatch', 'decision', 'replaced', 'update', 'scratch', 'trailer', 'report', 'tracked', 'check', 'release', 'papercut', 'placement', 'verify-fix', 'order'];
const SUB = [...SUBCOMMANDS].sort((a, b) => b.length - a.length).join('|');
const COMMAND_RE = new RegExp(`node plugins/analucia/bin/aos\\.mjs|\\{aos\\}|(?<![\\w/.-])aos (?=(?:${SUB})\\b)|plugins/analucia/(core|lib|docs|templates)/`, 'g');

// Rewrites repo-only command forms into the real ones for this machine; everything else is left as written.
export function renderCommands(text) {
  return String(text).replace(COMMAND_RE, (m, dir) => (dir ? `${PLUGIN_DIR}/${dir}/` : m.startsWith('aos ') ? `${aosCommand()} ` : aosCommand()));
}

// owner/repo of a GitHub remote URL (HTTPS or SSH), or null.
export function githubSlug(url) {
  const m = /github\.com[/:]([A-Za-z0-9-]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url ?? '');
  return m ? { owner: m[1], repo: m[2] } : null;
}

// The commands that bind this repository to github_owner, only for what differs, one per line (OBS-036, OBS-096).
// The URL user picks the account the credential manager uses; the credential username is the one stored setting.
export function accountFixes({ owner, user, cred, url, remote = 'origin', folder }) {
  const same = (v) => typeof v === 'string' && v.toLowerCase() === owner.toLowerCase();
  const slug = githubSlug(url) ?? { owner, repo: folder };
  const out = [];
  if (!same(user)) out.push(`git remote set-url ${remote} https://${owner}@github.com/${slug.owner}/${slug.repo}.git`);
  if (!same(cred)) out.push(`git config credential.https://github.com.username ${owner}`);
  return out;
}

// One line that reaches the remote as github_owner even when the machine stores another GitHub sign-in (OBS-097).
export const forceAccountCommand = (owner, url, folder) => {
  const slug = githubSlug(url) ?? { owner, repo: folder };
  return `git -c credential.https://github.com.username=${owner} ls-remote https://${owner}@github.com/${slug.owner}/${slug.repo}.git`;
};

// Claude Code's configuration folder: CLAUDE_CONFIG_DIR when it is set, else .claude in the home folder (ORD-0033 B.1).
export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim() ? resolve(env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude');
}

// What Claude Code knows about this plugin on this machine (installed_plugins.json, known_marketplaces.json).
export function pluginInstall(configDir = claudeConfigDir()) {
  const read = (f) => {
    try { return JSON.parse(readFileSync(join(configDir, 'plugins', f), 'utf8')); } catch { return null; }
  };
  const plugins = read('installed_plugins.json')?.plugins ?? {};
  const entries = MARKETPLACE_NAMES.flatMap((m) => (Array.isArray(plugins[`${PLUGIN}@${m}`]) ? plugins[`${PLUGIN}@${m}`] : []));
  const known = read('known_marketplaces.json');
  return { entries, marketplaceKnown: Boolean(known && known[MARKETPLACE.name]) };
}

const samePath = (a, b) => {
  const n = (p) => posix(resolve(p)).replace(/\/$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

// How the plugin stands for the project root: user scope, project scope for this folder, another folder, or none.
// "elsewhere" carries a count only: another project's path is never printed (ORD-0033 B.1).
export function installFor(root, install = pluginInstall()) {
  if (install.entries.some((e) => e.scope === 'user')) return { status: 'user' };
  const project = install.entries.filter((e) => e.scope === 'project' || e.scope === 'local');
  if (project.some((e) => e.projectPath && samePath(e.projectPath, root))) return { status: 'here' };
  if (project.length) return { status: 'elsewhere', count: new Set(project.map((e) => posix(resolve(e.projectPath ?? '?')))).size };
  return { status: 'none' };
}

// The commands that install the plugin for this folder, one per line (the marketplace line only when it is unknown).
export function installCommands(install = pluginInstall()) {
  const lines = [];
  if (!install.marketplaceKnown) lines.push(`claude plugin marketplace add ${MARKETPLACE.url}`);
  lines.push(`claude plugin install ${PLUGIN}@${MARKETPLACE.name} --scope project`);
  return lines;
}
