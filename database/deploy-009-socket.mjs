// Operator-only socket entry point for the approved shared Phase 2 target.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { hiddenPassword } from './deploy-shared-phase2-migration009.mjs';
import { loadApproved009Target, migration009Filename, shared009Schema } from './migration-009-contract.mjs';
import { run009SharedSocket } from './migration-009-socket-adapter-candidate.mjs';
import { openDockerMysqlSocket } from './mysql-docker-socket-transport.mjs';

const daemon = 'npipe:////./pipe/dockerDesktopLinuxEngine';
const required = ['--confirm-009','--backup-ready','--maintenance-approved'];

function modeFor(argv) {
  const [mode, ...flags] = argv;
  if (mode === 'preflight' && flags.length === 0) return mode;
  if (mode === 'apply' && flags.length === required.length && required.every(flag => flags.includes(flag))) return mode;
  throw new Error('Usage: node database/deploy-009-socket.mjs preflight | apply --confirm-009 --backup-ready --maintenance-approved');
}

export function attestContainer(docker, {containerName,containerId,localPort}) {
  const inspect = args => {
    try {
      return execFileSync(docker, args, {encoding:'utf8',timeout:10000,windowsHide:true}).trim();
    } catch {
      throw new Error('Docker inspection failed. Verify the local desktop-linux context and pinned container.');
    }
  };
  const context = inspect(['context','inspect','desktop-linux','--format','{{.Endpoints.docker.Host}}']);
  if (context !== daemon) throw new Error('Unexpected Docker daemon');
  const output = inspect(['--context','desktop-linux','container','inspect',containerName,'--format',
    '{{.Id}} {{.Name}} {{.State.Running}} {{json (index .NetworkSettings.Ports "3306/tcp")}}']);
  const prefix = `${containerId} /${containerName} true `;
  if (!output.startsWith(prefix)) throw new Error('Pinned shared MySQL container identity or running state mismatch');
  const bindings = JSON.parse(output.slice(prefix.length));
  if (!Array.isArray(bindings) || !bindings.some(binding => binding.HostPort === String(localPort) &&
      ['127.0.0.1','0.0.0.0'].includes(binding.HostIp))) {
    throw new Error('Pinned shared MySQL port mapping mismatch');
  }
}

async function main(argv) {
  const mode = modeFor(argv);
  const target = await loadApproved009Target('socket', process.env.ENTERFLOW_009_SOCKET_TARGET_FILE);
  const docker = process.env.DOCKER_EXE || 'docker';
  attestContainer(docker, target);
  let password = await hiddenPassword('root@localhost');
  let transport;
  try {
    attestContainer(docker, target);
    transport = openDockerMysqlSocket({docker,container:target.containerId,database:shared009Schema,password,timeoutMs:300000});
  } finally {
    password = undefined;
  }
  const result = await run009SharedSocket({transport,profile:target,mode,confirmation:mode === 'apply' ? migration009Filename : undefined,
    backupReady:mode === 'apply',maintenanceApproved:mode === 'apply'});
  console.log(JSON.stringify({readOnly:mode === 'preflight',...result}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
