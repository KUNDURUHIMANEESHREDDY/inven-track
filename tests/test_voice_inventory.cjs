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
