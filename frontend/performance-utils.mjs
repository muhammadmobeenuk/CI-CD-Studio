// Injectable timing primitives; neither changes evidence freshness nor authorizes operations.
export function createForegroundTimer({run,interval,isHidden,subscribe,setTimer,clearTimer}){
 let handle=null,disposed=false;
 const cancel=()=>{if(handle!==null){clearTimer(handle);handle=null;}};
 const schedule=()=>{if(!disposed&&!isHidden()&&handle===null)handle=setTimer(()=>{handle=null;if(disposed||isHidden())return;try{run();}finally{schedule();}},interval);};
 const visibility=()=>{cancel();if(disposed||isHidden())return;try{run();}finally{schedule();}};
 const unsubscribe=subscribe(visibility);schedule();
 return ()=>{disposed=true;cancel();unsubscribe();};
}
export function createFrameBatch({render,request,cancel}){
 let handle=null;
 const flush=()=>{if(handle===null)return;cancel(handle);handle=null;render();};
 return {schedule(){if(handle!==null)return;handle=request(()=>{handle=null;render();});},flush,dispose(){if(handle!==null)cancel(handle);handle=null;}};
}
