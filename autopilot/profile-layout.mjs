import {join} from 'node:path';
import {homedir} from 'node:os';
export const PROFILE_PORTS=Object.freeze({primary:8795,secondary:8796,third:8797});
export function profileLayout(name='primary',root=process.env.LOCALAPPDATA||homedir()){
 if(!Object.hasOwn(PROFILE_PORTS,name))throw Error('Unknown profile. Use primary, secondary or third.');
 const base=join(root,'RepX-Studio-Automation');
 return {name,port:PROFILE_PORTS[name],home:name==='primary'?base:join(base,'profiles',name)};
}
