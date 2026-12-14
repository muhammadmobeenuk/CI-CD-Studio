// Advisory local-first routing. Does not dispatch, reserve or substitute release gates.
export function routeVerification({configured, busy, scope, budget, localReady}){
 const result=(route,reason)=>({route,reason,authorization:false,cloudAllocation:false});
 if(busy!==false)return result('HOLD','Resolve active or uncertain state before dispatch.');
 if(!['quick','standard','full'].includes(scope))return result('HOLD','Explicit verification scope required.');
 if(scope==='quick'&&localReady===true)return result('LOCAL_QUICK','Run the existing local type-check queue first; not full release evidence.');
 if(!configured)return result('LOCAL_REVIEW','Cloud configuration unavailable; review existing local checks.');
 if(!budget||!Number.isFinite(budget.shortfall)||!Number.isFinite(budget.coveredRuns))return result('HOLD','Budget availability cannot be established.');
 if(budget.shortfall>0||budget.coveredRuns<1)return result('LOCAL_REVIEW','Insufficient estimated cloud headroom; do not downgrade mandatory gates.');
 return result('LOCAL_THEN_REVIEW','Use local checks first, then explicitly review the required cloud gate set; no automatic allocation.');
}
