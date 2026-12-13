"""Regression tests for random sample -> presentation order and 10-100 AI card."""
from pathlib import Path
import subprocess
ROOT=Path(__file__).resolve().parent.parent

def run_node(js):
    subprocess.run(['node','-e',js],cwd=ROOT,check=True,capture_output=True,text=True)

def test_ordering_three_engines():
    run_node(r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const sandbox={window:{addEventListener(){}},document:{}};vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('assets/app.js','utf8'),sandbox);
const seq=vm.runInContext('orderQuestionPool',sandbox);
let sample=[{id:'4',year:2025,season:'autumn',questionNumber:8},{id:'1',year:2023,season:'autumn',questionNumber:10},{id:'3',year:2025,season:'spring',questionNumber:5},{id:'2',year:2023,season:'spring',questionNumber:19}];
assert.deepEqual(Array.from(seq(sample,'sequential'),x=>x.id),['2','1','3','4']);
assert.deepEqual(Array.from(seq(sample,'random'),x=>x.id),['4','1','3','2']);
assert.equal(sample.length,4);
const mockVm={window:{IPA_ACTIVE_EXAM:'pdAiA2',IPA_EXAM_CONFIG:{pdAiA2:{moduleKind:'original-mock'}} ,addEventListener(){}},document:{}};
vm.createContext(mockVm);vm.runInContext(fs.readFileSync('assets/app.js','utf8'),mockVm);
const mockSort=vm.runInContext('orderQuestionPool',mockVm);
const mockSample=[{id:'c',exam:'mock07',questionNumber:2},{id:'a',exam:'mock01',questionNumber:22},{id:'b',exam:'mock01',questionNumber:3}];
assert.deepEqual(Array.from(mockSort(mockSample,'sequential'),q=>q.id),['b','a','c']);
for(const file of ['assets/app.js','assets/sc-b.js','assets/sc-vocab.js']){
 const s=fs.readFileSync(file,'utf8');assert.match(s,/shuffle\((?:pool|selected)\)\.slice\(0,\s*(?:size|n)\)/);
 assert.match(s,/IPA_SESSION_AI\?\.render|renderSessionAi\(\)/);
}
''')

def test_session_ai_card_boundaries_and_prompt():
    run_node(r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
function node(){return {hidden:false,disabled:false,textContent:'',onclick:null,children:[],querySelector(name){return this.children[name]},after(child){this.lastAfter=child}}}
const panel=node(),button=node(),status=node(),score=node();panel.children={'.ipa-session-ai-copy':button,'.ipa-session-ai-status':status};
const screen=node();screen.querySelector=selector=>selector==='.ipa-session-ai-panel'?panel:score;
const doc={getElementById:id=>id==='screen-result'?screen:null};
const context={window:{},document:doc,navigator:{clipboard:{writeText:async()=>{} }},console};
vm.createContext(context);vm.runInContext(fs.readFileSync('assets/session-ai.js','utf8'),context);
const api=context.window.IPA_SESSION_AI;
function entries(n){return Array.from({length:n},(_,i)=>({label:`回1 問${i+1}`,category:i%2?'暗号':'ネットワーク',question:`Q${i+1}`,answer:'ア',expected:'イ',correct:i%2===0,explanation:'認証の説明'}));}
for(const [n,expected] of [[0,false],[1,false],[9,false],[10,true],[20,true],[100,true],[101,false]]){
 api.render(entries(n),'SC 科目A-2');assert.equal(panel.hidden,!expected);assert.equal(button.disabled,!expected);
 assert.equal(typeof button.onclick,expected?'function':'object');
}
const prompt=api.buildPrompt(entries(10),'SC 科目A-2');
for(const term of ['【今回のモード】SC 科目A-2','【今回の得点】5/10問','【分野別集計】','【各問の結果】','自分の回答','【お願いしたい分析】'])assert.ok(prompt.includes(term),term);
const pending=entries(10);pending[0].correct=null;
assert.match(api.buildPrompt(pending,'SC用語記述'),/自己判定保留1問/);
''')

def test_html_integration_and_progress_unchanged():
    pages=['a1/index.html','sc/a2.html','pd/data-ai/a2.html','sc/b.html','sc/vocab.html']
    for item in pages:
        s=(ROOT/item).read_text()
        assert 'assets/session-ai.js?v=5.12.0' in s
        assert 'assets/style.css?v=5.12.0' in s
        assert 'order-sequential' in s and 'order-random' in s
        assert 'ランダム抽出' in s
    assert 'ipa-sc-b-progress-v1' in (ROOT/'assets/sc-b.js').read_text()
    assert 'ipa-sc-vocab-progress-v1' in (ROOT/'assets/sc-vocab.js').read_text()
