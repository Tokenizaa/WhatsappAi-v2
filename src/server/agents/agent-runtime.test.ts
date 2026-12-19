import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPendingFunctionCalls } from './agent-runtime.ts';

test('hasPendingFunctionCalls detects function calls returned by the model', () => {
  assert.equal(
    hasPendingFunctionCalls({ steps: [{ type: 'text', text: 'working' }, { type: 'function_call', name: 'delegate_subtask' }] }),
    true,
  );
});

test('hasPendingFunctionCalls is false when the model returned only text', () => {
  assert.equal(hasPendingFunctionCalls({ steps: [{ type: 'text', text: 'done' }] }), false);
});

test('hasPendingFunctionCalls safely handles absent or malformed interactions', () => {
  assert.equal(hasPendingFunctionCalls(null), false);
  assert.equal(hasPendingFunctionCalls(undefined), false);
  assert.equal(hasPendingFunctionCalls({}), false);
  assert.equal(hasPendingFunctionCalls({ steps: 'not-an-array' }), false);
});
