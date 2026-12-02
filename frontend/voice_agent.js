(function () {
    'use strict';
    const pages = {'dashboard':'overview','overview':'overview','inventory':'inventory','billing':'billing','point of sale':'billing','sales history':'transactions','transactions':'transactions','ai settings':'ai','ai model studio':'ai'};
    const AGENT_INSTRUCTION = 'Translate the user request into exactly one English command from this allowlist: open dashboard/inventory/billing/sales history/ai settings; show today sales; show low stock; show profit; show recent invoices; show invoice INV-1001; stock of PRODUCT; restock QUANTITY PRODUCT; bill QUANTITY PRODUCT; add QUANTITY PRODUCT at PRICE rupees each; change price/cost/stock/threshold/category of PRODUCT to VALUE; rename PRODUCT to NAME; delete product PRODUCT; review checkout; clear cart; ask AI QUESTION. Preserve all user quantities and names; never infer values. For unsupported or ambiguous requests return {"command":""}. Output only JSON {"command":"..."}.';
    const allowedFields = {price:'price',cost:'costPrice',stock:'stock',threshold:'minStock',category:'category'};
    function parseAgent(text) {
        if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new Error('Enter a command of up to 2000 characters.');
        const raw = text.trim().replace(/[.!?]+$/, ''), q = raw.toLowerCase();
        let m;
        if ((m = /^(?:open|go to|show)\s+(.+)$/i.exec(raw)) && Object.hasOwn(pages,m[1].toLowerCase())) return {kind:'navigate',page:pages[m[1].toLowerCase()]};
        if (/^(?:show\s+)?(?:today(?:'s|s)?\s+sales|sales today|sales summary|business summary)$/i.test(q)) return {kind:'metrics'};
        if (/^(?:show\s+)?(?:low stock|stock alerts|low stock products)$/i.test(q)) return {kind:'low'};
        if (/^(?:show\s+)?(?:profit|gross profit|today(?:'s)? profit)$/i.test(q)) return {kind:'profit'};
        if (/^(?:show\s+)?(?:recent invoices|recent bills)$/i.test(q)) return {kind:'invoices'};
        if ((m = /^(?:show|open)\s+invoice\s+(?:INV-)?(\d{4,9})$/i.exec(raw))) return {kind:'invoice',invoice:'INV-'+Number(m[1])};
        if ((m = /^(?:show\s+)?(?:stock|price|cost|details)\s+(?:of|for)\s+(.+)$/i.exec(raw))) return {kind:'lookup',name:m[1]};
        if (/^(?:restock|bill|sell|add|create)\s+/i.test(raw)) return {kind:'draft',action:/^restock\s/i.test(raw)?'restock':/^(?:bill|sell)\s/i.test(raw)?'bill':'create',transcript:raw};
        if ((m = /^(?:change|set|update)\s+(price|cost|stock|threshold|category)\s+of\s+(.+?)\s+to\s+(.+)$/i.exec(raw))) {
            const field = allowedFields[m[1].toLowerCase()];
            let value=m[3].trim();
            if (field==='category') { if (!value || value.length>50) throw new Error('Invalid category.'); }
            else {
                if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Specify a numeric value.');
                value=Number(value);
                if (!Number.isFinite(value)||value<0||value>100000000||(field==='price'&&value===0)||(['stock','minStock'].includes(field)&&!Number.isInteger(value))) throw new Error('Invalid product value.');
            }
            return {kind:'update',name:m[2].trim(),field,value};
        }
        if ((m = /^rename\s+(.+?)\s+to\s+(.+)$/i.exec(raw))) {
            if (!m[2].trim()||m[2].trim().length>120) throw new Error('Invalid new name.');
            return {kind:'update',name:m[1].trim(),field:'name',value:m[2].trim()};
        }
        if ((m = /^delete\s+product\s+(.+)$/i.exec(raw))) return {kind:'delete',name:m[1]};
        if (/^(?:review checkout|review bill|checkout|generate invoice)$/i.test(q)) return {kind:'checkout'};
        if (/^clear cart$/i.test(q)) return {kind:'clear'};
        if ((m = /^ask ai\s+(.+)$/i.exec(raw))) return {kind:'ask',query:m[1]};
        throw new Error('Command not recognized. Try an example or Understand with Qwen.');
    }
    function normalized(s) { return String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim(); }
    function matches(name, products) {
        const query=normalized(name);
        if (!query) return [];
        const exact=products.filter(p=>normalized(p.name)===query);
        if(exact.length) return exact;
        const terms=query.split(' ');
        return products.filter(p=>terms.every(t=>normalized(p.name).split(' ').includes(t)));
    }
    function parseModel(raw) {
        if(typeof raw!=='string'||raw.length>4000) throw new Error('Invalid model response.');
        let value;
        try {value=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));}
        catch(_) {throw new Error('Qwen did not return a valid command.');}
        if(!value||typeof value.command!=='string') throw new Error('Missing command.');
        return parseAgent(value.command);
    }
    if(typeof module==='object'&&module.exports) module.exports={parseAgent,parseModel,matches,AGENT_INSTRUCTION};
    if(typeof document==='undefined') return;
    const el=id=>document.getElementById('voice-agent-'+id);
    const dialog=el('dialog'); if(!dialog) return;
    const input=el('text'), review=el('review'), summary=el('summary'), product=el('product'), productWrap=el('product-wrap'), confirm=el('confirm'), status=el('status'), mic=el('mic'), qwen=el('qwen');
    let pending=null, recognition=null, busy=false, generation=0, modelRunning=false;
    const say=message=>{status.textContent=message;};
    const owner=()=>currentOwner?.id;
    function reset(){pending=null;review.classList.add('hidden');productWrap.classList.add('hidden');product.replaceChildren();confirm.disabled=true;}
    function stop(){if(recognition){const old=recognition;recognition=null;old.onresult=old.onerror=old.onend=null;try{old.abort();}catch(_){}}mic.textContent='Speak';}
    function close(){generation++;stop();window.speechSynthesis?.cancel();reset();if(modelRunning)window.invenQwen?.cancel();if(dialog.open)dialog.close();}
    window.voiceAgentClose=close;
    el('open').addEventListener('click',()=>{if(!owner()){say('Sign in first.');return;}generation++;reset();input.value='';say('Speak or type a command.');dialog.showModal();});
    el('close').addEventListener('click',()=>{if(!busy||modelRunning)close();});
    dialog.addEventListener('cancel',e=>{if(busy&&!modelRunning)e.preventDefault();else close();});
    dialog.addEventListener('close',()=>{stop();window.speechSynthesis?.cancel();reset();});
    input.addEventListener('input',()=>{generation++;reset();say('Understand the edited command again.');});
    el('lang').addEventListener('change',()=>{stop();generation++;reset();});
    mic.addEventListener('click',()=>{
        if(busy)return;
        if(recognition){recognition.stop();return;}
        const R=window.SpeechRecognition||window.webkitSpeechRecognition;
        if(!R){say('Speech recognition unavailable. Type a command.');return;}
        const r=new R();recognition=r;r.lang=el('lang').value;r.interimResults=false;r.continuous=false;
        r.onresult=e=>{if(recognition!==r||!dialog.open)return;input.value=Array.from(e.results).filter(x=>x.isFinal).map(x=>x[0].transcript).join(' ');stop();reset();understand(false);};
        r.onerror=e=>{if(recognition===r){stop();say('Speech failed: '+e.error+'. Type a command instead.');}};
        r.onend=()=>{if(recognition===r){stop();say('No final speech received.');}};
        try{r.start();mic.textContent='Stop';say('Listening...');}catch(_){stop();say('Microphone could not start.');}
    });
    function money(value){return typeof value==='number'?new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(value):'Unavailable';}
    function lock(value){busy=value;input.disabled=mic.disabled=el('lang').disabled=el('plan').disabled=value;confirm.disabled=value||!pending;qwen.disabled=value&&!modelRunning;}
    function planText(plan){
        if(plan.kind==='update')return 'Set '+plan.field+' to '+String(plan.value)+' for the selected product.';
        if(plan.kind==='delete')return 'Delete the selected product from inventory. Existing invoices are preserved.';
        if(plan.kind==='lookup')return 'Show current product details.';
        if(plan.kind==='draft')return 'Open '+plan.action+' draft: '+plan.transcript;
        if(plan.kind==='clear')return 'Clear the current unsubmitted cart.';
        if(plan.kind==='checkout')return 'Open point of sale for final invoice and payment review. No sale will be submitted.';
        if(plan.kind==='ask')return 'Open the AI assistant with this question: '+plan.query;
        if(plan.kind==='invoice')return 'Open '+plan.invoice+'.';
        return 'Open '+(plan.page||'workspace')+'.';
    }
    async function understand(useModel){
        if(busy)return;
        stop();reset();const request=++generation, account=owner(), text=input.value.trim();
        if(!account||!dialog.open)return;
        modelRunning=useModel;lock(true);
        if(useModel)qwen.textContent='Cancel Qwen';
        try{
            let plan;
            if(useModel){
                if(!window.invenQwen?.available())throw new Error('WebGPU unavailable.');
                say('Understanding locally with Qwen...');
                const instruction=AGENT_INSTRUCTION;
                plan=parseModel(await window.invenQwen.generate(instruction,text));
            }else plan=parseAgent(text);
            if(generation!==request||owner()!==account||!dialog.open)return;
            const snapshot=await window.voiceWorkspace.snapshot();
            if(generation!==request||owner()!==account||!dialog.open||snapshot.owner.id!==account)return;
            const data=snapshot.dashboard;
            if(plan.kind==='metrics'){say('Today: '+money(data.todaySales)+' in sales, '+data.todayBills+' invoices, '+data.totalProducts+' products.');return;}
            if(plan.kind==='profit'){say(data.profitAvailable?'Gross profit: '+money(data.grossProfit):'Gross profit unavailable until purchase costs are recorded.');return;}
            if(plan.kind==='low'){const low=snapshot.inventory.filter(p=>p.stock<=p.minStock);say(low.length?low.map(p=>p.name+': '+p.stock).join('; '):'No low-stock items.');return;}
            if(plan.kind==='invoices'){say(snapshot.bills.slice(0,5).map(b=>b.id+' · '+money(b.total)).join('; ')||'No invoices.');return;}
            if(plan.kind==='invoice'&&!snapshot.bills.some(b=>b.id===plan.invoice))throw new Error('Invoice not found in recent sales. Open Sales history for older records.');
            pending={plan,account,request,snapshot};
            if(['lookup','update','delete'].includes(plan.kind)){
                productWrap.classList.remove('hidden');
                const empty=document.createElement('option');empty.value='';empty.textContent='Choose product';product.append(empty);
                for(const p of snapshot.inventory){const opt=document.createElement('option');opt.value=String(p.id);opt.textContent=p.name+' | stock '+p.stock+' | '+money(p.price);product.append(opt);}
                const found=matches(plan.name,snapshot.inventory);
                if(found.length===1)product.value=String(found[0].id);
            }
            summary.textContent=planText(plan);review.classList.remove('hidden');say(useModel?'Qwen suggested this action. Review the command carefully.':'Review the action before confirming.');
        }catch(error){if(generation===request&&dialog.open)say(error.message);}
        finally{modelRunning=false;qwen.textContent='Understand with Qwen';lock(false);}
    }
    el('speak-reply').addEventListener('click',()=>{
        if(!window.speechSynthesis||typeof SpeechSynthesisUtterance==='undefined'){say('Spoken replies are unavailable in this browser.');return;}
        const reply=status.textContent.trim();if(!reply)return;
        window.speechSynthesis.cancel();
        const utterance=new SpeechSynthesisUtterance(reply);utterance.lang='en-IN';
        window.speechSynthesis.speak(utterance);
    });
    el('plan').addEventListener('click',()=>understand(false));
    qwen.addEventListener('click',()=>{if(modelRunning){window.invenQwen?.cancel();return;}understand(true);});
    confirm.addEventListener('click',async()=>{
        if(busy||!pending)return;
        const {plan,account,request}=pending;
        if(owner()!==account||generation!==request){reset();say('Session or command changed. Try again.');return;}
        const id=Number(product.value);
        if(['lookup','update','delete'].includes(plan.kind)&&(!Number.isInteger(id)||id<=0)){say('Select the correct product.');return;}
        lock(true);
        try{
            const latest=await window.voiceWorkspace.snapshot();
            if(owner()!==account||latest.owner.id!==account||generation!==request||!dialog.open)throw new Error('Workspace changed. Action cancelled.');
            const selected=latest.inventory.find(p=>p.id===id);
            if(['lookup','update','delete'].includes(plan.kind)&&!selected)throw new Error('Product no longer exists.');
            if(plan.kind==='lookup'){say(selected.name+' | stock '+selected.stock+' | price '+money(selected.price)+' | cost '+money(selected.costPrice)+' | category '+selected.category);reset();return;}
            if(plan.kind==='update'||plan.kind==='delete'){
                const result=plan.kind==='update'?await window.voiceWorkspace.updateProduct(id,{[plan.field]:plan.value}):await window.voiceWorkspace.removeProduct(id);
                reset();say(result.refreshFailed?'Saved to database; reload to refresh the workspace.':'Confirmed change saved to database.');return;
            }
            if(plan.kind==='clear'){clearCart();reset();say('Cart cleared.');return;}
            if(plan.kind==='draft'){close();switchTab(plan.action==='bill'?'billing':'inventory');window.openVoiceInventoryDraft(plan.action,plan.transcript,'en-IN');return;}
            if(plan.kind==='navigate'||plan.kind==='checkout'){close();switchTab(plan.page||'billing');return;}
            if(plan.kind==='invoice'){const bill=latest.bills.find(b=>b.id===plan.invoice);if(!bill)throw new Error('Invoice not found.');close();openReceiptModal(bill);return;}
            if(plan.kind==='ask'){close();toggleChatbot(true);const chatInput=document.getElementById('ai-chat-input');chatInput.value=plan.query;document.getElementById('ai-chat-input').focus();showToast('Question prepared in AI assistant. Open assistant and send it.','info');return;}
        }catch(error){reset();say('Action not confirmed: '+error.message+'. Check records before retrying.');}
        finally{lock(false);}
    });
})();
