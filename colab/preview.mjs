import {createMonitor} from '../server.mjs';
const port=8795;
const server=createMonitor({port,historyPath:':memory:',background:false,controls:false});
server.listen(port,'127.0.0.1',()=>console.log('Open http://127.0.0.1:8795/#orchestration in your browser. Press Ctrl+C to stop.'));
