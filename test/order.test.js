import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { isDeletableLogDirectory, planStartupOrder, readState, reorderByActivity } from '../index.js'

test('a workspace already leading keeps the order untouched', () => {
  assert.equal(reorderByActivity(['a', 'b', 'c'], 'a'), undefined)
})

test('the active workspace moves in front of the others without disturbing their order', () => {
  assert.deepEqual(reorderByActivity(['a', 'b', 'c'], 'c'), ['c', 'a', 'b'])
  assert.deepEqual(reorderByActivity(['a', 'b', 'c', 'd'], 'b'), ['b', 'a', 'c', 'd'])
})

test('an unknown or missing workspace changes nothing', () => {
  assert.equal(reorderByActivity(['a', 'b'], 'zzz'), undefined)
  assert.equal(reorderByActivity(['a', 'b'], ''), undefined)
  assert.equal(reorderByActivity(['a', 'b'], undefined), undefined)
  assert.equal(reorderByActivity(['a', 'b'], null), undefined)
})

test('the first activity run snapshots the order it is about to replace', () => {
  assert.deepEqual(planStartupOrder(['a', 'b'], undefined, 'activity'), { action: 'snapshot', order: ['a', 'b'] })
  assert.deepEqual(planStartupOrder(['a', 'b'], [], 'activity'), { action: 'snapshot', order: ['a', 'b'] })
})

test('an existing snapshot is never overwritten by later activity runs', () => {
  assert.deepEqual(planStartupOrder(['b', 'a'], ['a', 'b'], 'activity'), { action: 'none' })
})

test('manual mode puts the saved order back, and does nothing when it already matches', () => {
  assert.deepEqual(planStartupOrder(['b', 'a'], ['a', 'b'], 'manual'), { action: 'restore', order: ['a', 'b'] })
  assert.deepEqual(planStartupOrder(['a', 'b'], ['a', 'b'], 'manual'), { action: 'none' })
  assert.deepEqual(planStartupOrder(['a', 'b'], undefined, 'manual'), { action: 'none' })
})

test('a saved order with a different length is ignored rather than applied partially', () => {
  assert.deepEqual(planStartupOrder(['a', 'b'], ['a'], 'manual'), { action: 'none' })
})

test('readState survives a missing, malformed, or partial file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'better-session-sidebar-'))
  const file = path.join(dir, 'order.json')
  assert.deepEqual(readState(file), {})
  fs.writeFileSync(file, 'not json', 'utf8')
  assert.deepEqual(readState(file), {})
  fs.writeFileSync(file, JSON.stringify({ mode: 'weird', manualOrder: ['a', 7, ''] }), 'utf8')
  assert.deepEqual(readState(file), { mode: undefined, manualOrder: ['a'] })
  fs.writeFileSync(file, JSON.stringify({ mode: 'manual', manualOrder: ['a', 'b'] }), 'utf8')
  assert.deepEqual(readState(file), { mode: 'manual', manualOrder: ['a', 'b'] })
})

test('only one session directory directly under the sessions root is deletable', () => {
  const root = path.join(os.tmpdir(), 'dsh-home', 'sessions')
  const project = path.join(root, '--proj--')
  const session = path.join(project, 'session-abc')
  assert.equal(isDeletableLogDirectory(session, root), true)
  // The root itself and its immediate children are never a session directory.
  assert.equal(isDeletableLogDirectory(root, root), false)
  assert.equal(isDeletableLogDirectory(project, root), false)
  // Anything deeper belongs to the session's own contents, not another session.
  assert.equal(isDeletableLogDirectory(path.join(session, 'nested'), root), false)
  // A path outside the sessions tree is rejected.
  assert.equal(isDeletableLogDirectory(path.join(os.tmpdir(), 'elsewhere', 'x'), root), false)
})
