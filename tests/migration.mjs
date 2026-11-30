import test from 'node:test';
import assert from 'node:assert/strict';
import {fromFile,fromUri} from '../src/migration.js';

const key='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const google='otpauth-migration://offline?data=CjgKFDEyMzQ1Njc4OTAxMjM0NTY3ODkwEhZNYWlsOmFsaWNlQGV4YW1wbGUub3JnGgRNYWlsMAJALQoqChQxMjM0NTY3ODkwMTIzNDU2Nzg5MBIHR2l0OmJvYhoDR2l0KAIwATgHEAEYASAAKN8F';
const jsonFile=data=>new File([JSON.stringify(data)],'export.json',{type:'application/json'});
test('Google migration with multiple records, optional fields and HOTP counter',async()=>{
    const {rows,part}=await fromUri(google,'fixture');
    assert.equal(part,null);assert.deepEqual(rows.map(r=>r.a.name),['alice@example.org','bob']);
    assert.equal(rows[0].a.secret,key);assert.equal(rows[0].a.period,45);assert.equal(rows[0].a.algorithm,'SHA1');
    assert.deepEqual([rows[1].a.type,rows[1].a.digits,rows[1].a.counter],['hotp',8,7]);
});
test('2FAuth schema, exact username, Steam defaults and per-item validation',async()=>{
    const base={service:'Example',account:'Alice+Test@example.org',secret:key,otp_type:'hotp',digits:8,counter:41,period:null,algorithm:'sha256'};
    const {rows}=await fromFile(jsonFile({schema:1,data:[base,{...base,otp_type:'steamtotp',digits:5,algorithm:'sha1',period:30,counter:null},{...base,secret:'!'}]}));
    assert.deepEqual([rows[0].a.name,rows[0].a.counter,rows[0].a.algorithm],[base.account,41,'SHA256']);
    assert.equal(rows[1].a.type,'steamtotp');assert.ok(rows[2].error);
    await assert.rejects(()=>fromFile(jsonFile({schema:2,data:[base]})),/schema 1/);
});
test('URI name decoding, no rounding of counters, broken migration payload',async()=>{
    const u='otpauth://hotp/Example%3Aa%2Bb%40test?secret='+key+'&counter=0';
    assert.equal((await fromUri(u,'line')).rows[0].a.name,'a+b@test');
    await assert.rejects(()=>fromUri(u.replace('counter=0','counter=9007199254740992'),'line'),/计数器/);
    await assert.rejects(()=>fromUri('otpauth-migration://offline?data=!!!','line'),/损坏/);
});
test('TimeKey schema 1 keeps the source group and the current HOTP counter',async()=>{
    const entry={service:'Archive',account:'demo',secret:key,otp_type:'hotp',digits:8,counter:513,period:null,algorithm:'sha1',timekey_group:'归档',icon:'',icon_file:null};
    const {rows}=await fromFile(jsonFile({schema:1,app:'TimeKey 2FA',data:[entry,{...entry,account:'private',timekey_group:''}]}));
    assert.deepEqual(rows.map(({a})=>[a.name,a.sourceGroup,a.counter]),[['demo','归档',513],['private','',513]]);
});
