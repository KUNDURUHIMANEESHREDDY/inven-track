const test = require('node:test');
const assert = require('node:assert/strict');
const {parseVoiceInventory: parse} = require('../frontend/voice_inventory.js');
test('extracts spoken quantities and unit prices from multiple items', () => {
    const rows = parse('Add twenty packets of rice at sixty rupees each, and add 10 bottles of juice at 35.50 rupees each.');
    assert.deepEqual(rows.map(({name, stock, price})=>({name,stock,price})), [
        {name:'packets of rice',stock:20,price:60}, {name:'bottles of juice',stock:10,price:35.5}
    ]);
});
test('handles Indian English number words', () => {
    assert.equal(parse('add twenty-one pens at one hundred and fifty rupees each')[0].price,150);
    assert.equal(parse('add twenty-one pens at 5 each')[0].stock,21);
});
test('rejects incomplete, ambiguous and invalid commands', () => {
    for(const text of ['add rice','add 1.5 rice at 20','add 5 rice at 0','add 5 rice at 20 and add juice','delete 5 rice at 20','add 4 rice at 20, 3 juice at 5','add 2 rice at 1.999','add 5 rice at 20 each and 10 juice at 35 each']) assert.throws(()=>parse(text),text);
});
const {parseCommand, matchProducts} = require('../frontend/voice_inventory.js');
test('restock and billing parse quantities', () => {
    assert.deepEqual(parseCommand('Restock twenty rice and 10 juice','restock'),[{name:'rice',qty:20},{name:'juice',qty:10}]);
    assert.deepEqual(parseCommand('Bill 2 rice and 3 juice','bill'),[{name:'rice',qty:2},{name:'juice',qty:3}]);
    assert.throws(()=>parseCommand('Bill 0 rice','bill'));
    assert.throws(()=>parseCommand('Bill 2 rice at 20','bill'));
});
test('Hindi and Kannada numbers and prices', () => {
    assert.deepEqual(parseCommand('दो चावल और ३ जूस','bill','hi-IN'),[{name:'चावल',qty:2},{name:'जूस',qty:3}]);
    assert.deepEqual(parseCommand('ಎರಡು ಅಕ್ಕಿ ಮತ್ತು ೩ ಜ್ಯೂಸ್','restock','kn-IN'),[{name:'ಅಕ್ಕಿ',qty:2},{name:'ಜ್ಯೂಸ್',qty:3}]);
    assert.equal(parseCommand('20 चावल 60 रुपये','create','hi-IN')[0].price,60);
    assert.equal(parseCommand('೨೦ ಅಕ್ಕಿ ೬೦ ರೂಪಾಯಿ','create','kn-IN')[0].stock,20);
});
test('catalog matching distinguishes exact, ambiguous and unknown products', () => {
    const catalog=[{id:1,name:'Rice'},{id:2,name:'Basmati Rice'},{id:3,name:'Milk'}];
    assert.deepEqual(matchProducts('Rice',catalog).map(p=>p.id),[1]);
    assert.deepEqual(matchProducts('ಅಕ್ಕಿ',catalog).map(p=>p.id),[1,2]);
    assert.deepEqual(matchProducts('दूध',catalog).map(p=>p.id),[3]);
    assert.deepEqual(matchProducts('unknown',catalog),[]);
});

test('Qwen drafts require the selected action and bounded explicit fields', () => {
    const {parseQwenDraft} = require('../frontend/voice_inventory.js');
    const encode = (mode,items) => JSON.stringify({mode,items});
    assert.deepEqual(parseQwenDraft(encode('bill',[{name:'Rice',qty:2,price:0,id:999}]),'bill'),[{name:'Rice',qty:2}]);
    assert.equal(parseQwenDraft(encode('create',[{name:'Rice',qty:3,price:60.5}]),'create')[0].price,60.5);
    assert.throws(()=>parseQwenDraft(encode('bill',[{name:'Rice',qty:2}]),'restock'));
    assert.throws(()=>parseQwenDraft(encode('create',[{name:'Rice',qty:3}]),'create'));
    assert.throws(()=>parseQwenDraft(encode('bill',[{name:'Rice',qty:1.5}]),'bill'));
    assert.throws(()=>parseQwenDraft(encode('bill',[]),'bill'));
    assert.throws(()=>parseQwenDraft('not JSON','bill'));
});
