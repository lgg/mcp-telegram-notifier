// Keep acknowledged receipts even when a later item fails. Never replay a
// successful or ambiguous delivery automatically.
export async function sendBatch({ items, itemName, sendOne, continueOnError, prepareOne, maxPreparedBytes=Infinity }) {
  const messages = [], prepared=[];
  if(prepareOne){
    let total=0;
    for(let index=0;index<items.length;index++){
      const item=items[index];
      try{
        const value=prepareOne(item),size=value.bytes?.length??0;
        if(total+size>maxPreparedBytes)throw Error("Aggregate inline batch size exceeds the MCP body budget.");
        total+=size;prepared.push({value});
      }catch(failure){
        const receipt={ok:false,error:failure.message,item_index:index,file_name:item.filename};
        if(!continueOnError)return {ok:false,count:1,failed:1,messages:[receipt],error:`Invalid ${itemName} #${index+1}: ${failure.message}. No items were sent.`};
        prepared.push({receipt});
      }
    }
  }
  let error;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const entry=prepared[index];
    if(entry?.receipt){messages.push(entry.receipt);continue;}
    try {
      messages.push({ ...(await sendOne(prepareOne?entry.value:item)), item_index: index });
    } catch (failure) {
      messages.push({ ok: false, error: failure.message, item_index: index, file_name: item.filename });
      if (!continueOnError) {
        error = `Failed to confirm ${itemName} #${index + 1}: ${failure.message}. Inspect receipts before retrying; later items were not attempted.`;
        break;
      }
    }finally{if(prepareOne)prepared[index]=null;}
  }
  const failed = messages.filter((item) => item.ok === false).length;
  return { ok: failed === 0, count: messages.length, failed, messages, ...(error ? { error } : {}) };
}
