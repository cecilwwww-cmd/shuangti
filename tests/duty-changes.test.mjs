import test from 'node:test';
import assert from 'node:assert/strict';
import {changedDuties} from '../public/admin/duty-changes.js';

test('compare explicit class decisions against their previous value, independent of student ownership',()=>{
  const state={
    term:{id:'current'},users:[{id:'inactive',active:false}],
    classDuties:[
      {classId:'prior',assistantId:'T',kind:'qa'},
      {classId:'C',assistantId:'T',kind:'follow'},
      {classId:'C',assistantId:'other',kind:'follow',termId:'archived'}
    ]
  };
  const plan={teachers:[
    {id:'T',key:'old'},{id:'inactive',key:'stopped'},{id:'other',key:'O'},{key:'future',create:true}
  ],classes:[
    {id:'prior',key:'prior',staff:[{key:'old',kind:'qa',explicit:true}]},
    {id:'C',key:'first',staff:[
      {key:'old',kind:'review',explicit:true},{key:'O',kind:'follow',explicit:true},
      {key:'stopped',kind:'follow',explicit:true},{key:'future',kind:'follow',explicit:false}
    ]},
    {key:'new',staff:[{key:'future',kind:'qa',explicit:true}]}
  ]};
  const before=structuredClone(plan);
  assert.deepEqual(changedDuties(state,plan),[
    {classKey:'first',assistantKey:'old',kind:'review',previous:'follow'},
    {classKey:'first',assistantKey:'O',kind:'follow',previous:null},
    {classKey:'new',assistantKey:'future',kind:'qa',previous:null}
  ]);
  assert.deepEqual(plan,before);
  assert.equal(changedDuties({...state,classDuties:undefined},plan)[0].previous,null);
});
