// Single-use, non-reconnecting MySQL CLI session. No implicit retry.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export function openDockerMysqlSocket({docker,container,database,password,timeoutMs=10000}) {
  if (!/^[a-f0-9]{64}$/.test(container) || !/^[a-z][a-z0-9_]{0,63}$/.test(database) || !password) throw Error('Invalid socket transport configuration');
  const child=spawn(docker,['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',container,'mysql','--no-defaults','--no-login-paths','--protocol=socket','--user=root','--batch','--raw','--skip-column-names','--unbuffered','--skip-reconnect',database],{
    env:{...process.env,MYSQL_PWD:password},stdio:['pipe','pipe','pipe'],windowsHide:true
  });
  let pending=null,buffer='',dead=false;
  const terminate=(message)=>{if(dead)return;dead=true;if(pending){clearTimeout(pending.timer);pending.reject(Error(message));pending=null;}child.kill();};
  child.on('error',()=>terminate('Socket transport process failed'));
  child.on('exit',()=>terminate('Socket transport terminated; no reconnect'));
  child.stderr.on('data',()=>terminate('Socket SQL execution failed; no retry'));
  child.stdin.on('error',()=>terminate('Socket transport input failed'));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
    buffer+=chunk;
    if(buffer.length>1024*1024)return terminate('Socket response exceeds limit');
    for(let i;(i=buffer.indexOf('\n'))!==-1;){
      const line=buffer.slice(0,i).replace(/\r$/,'');buffer=buffer.slice(i+1);
      if(!pending)return terminate('Unexpected socket output');
      if(line===pending.marker){const current=pending;pending=null;clearTimeout(current.timer);current.resolve(current.lines);}
      else pending.lines.push(line);
    }
  });
  return Object.freeze({
    query(sql){
      if(dead || child.exitCode!==null) return Promise.reject(Error('Socket transport closed; no reconnect'));
      if(pending) return Promise.reject(Error('Concurrent socket query prohibited'));
      if(typeof sql!=='string'||!sql.trim()||sql.includes('\0')) return Promise.reject(Error('Invalid socket query'));
      const marker=`__AUTH_END_${randomBytes(24).toString('hex')}__`;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>terminate('Socket query timed out; no retry'),timeoutMs);
        pending={marker,resolve,reject,timer,lines:[]};
        child.stdin.write(`${sql.replace(/;\s*$/,'')};\nSELECT '${marker}';\n`,error=>{if(error)terminate('Socket transport input failed');});
      });
    },
    close(){terminate('Socket transport closed');},
  });
}
