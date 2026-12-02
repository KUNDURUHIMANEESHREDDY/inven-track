'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseAgent,parseModel,matches}=require('../frontend/voice_agent.js');
test('read and navigation commands',()=>{
    assert.equal(parseAgent("show today's sales").kind,'metrics');
    assert.equal(parseAgent('show low stock').kind,'low');
    assert.equal(parseAgent('show profit').kind,'profit');
    assert.equal(parseAgent('open sales history').page,'transactions');
    assert.equal(parseAgent('show invoice INV-1001').invoice,'INV-1001');
    assert.equal(parseAgent('stock of rice').name,'rice');
});
test('bounded workspace actions and handoff',()=>{
    assert.deepEqual(parseAgent('change price of Milk to 40.25'),{kind:'update',name:'Milk',field:'price',value:40.25});
    assert.deepEqual(parseAgent('rename rice to Basmati Rice'),{kind:'update',name:'rice',field:'name',value:'Basmati Rice'});
    assert.equal(parseAgent('delete product rice').kind,'delete');
    assert.equal(parseAgent('restock 5 rice').action,'restock');
    assert.equal(parseAgent('bill 2 milk').action,'bill');
    assert.equal(parseAgent('add 10 rice at 60 rupees each').action,'create');
    assert.equal(parseAgent('checkout').kind,'checkout');
});
test('rejects unauthorized or malformed model instructions',()=>{
    for(const command of ['read API keys','execute SQL','delete all accounts','change price of rice to -3','set stock of rice to 2.5','change price of rice to 0','open admin']){
        assert.throws(()=>parseAgent(command));
        assert.throws(()=>parseModel(JSON.stringify({command})));
    }
    assert.equal(parseModel(JSON.stringify({command:'show low stock',url:'/api/admin'})).kind,'low');
    assert.throws(()=>parseModel('not JSON'));
});
test('ambiguous catalog matches remain ambiguous',()=>{
    const p=[{name:'Rice',id:1},{name:'Basmati Rice',id:2},{name:'Brown Rice',id:3}];
    assert.deepEqual(matches('rice',p).map(x=>x.id),[1]);
    assert.equal(matches('rice',p.slice(1)).length,2);
    assert.equal(matches('missing',p).length,0);
});
