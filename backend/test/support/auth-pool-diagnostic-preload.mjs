// Test-only observation: do not modify the returned certificate or TLS checks.
import tls from 'node:tls';
import { createHash } from 'node:crypto';
const original=tls.TLSSocket.prototype.getPeerCertificate;
const identities=new WeakMap();let nextId=0;
tls.TLSSocket.prototype.getPeerCertificate=function(...args){
  const peer=original.apply(this,args);
  if(args[0]===true){
    const hasRaw=Buffer.isBuffer(peer?.raw);
    const matches=hasRaw && createHash('sha256').update(peer.raw).digest('hex')===process.env.INTEGRATION_TEST_CERT_SHA256;
    if(!identities.has(this))identities.set(this,++nextId);
    console.log('AUTH_TLS_OBSERVATION '+JSON.stringify({connection:identities.get(this),authorized:this.authorized===true,reused:this.isSessionReused(),hasRaw,matches}));
  }
  return peer;
};
