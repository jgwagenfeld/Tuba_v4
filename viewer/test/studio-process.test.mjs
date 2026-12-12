import test from 'node:test';
import assert from 'node:assert/strict';
import { createProcessController } from '../src/app/processController.js';
import { createStudioCodeController } from '../src/app/studioCodeController.js';

const button = () => ({ hidden: true, disabled: false, dataset: {}, textContent: '',
  setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; } });

function setup(process = { available: true, status: 'not_evaluated', can_run: true }) {
  const context = {
    studio: { available: true, project: { solves: true, can_solve: !process, process }, diskCode: 'model', hasReview: false },
    currentState: { embed: false }, currentBundle: { scene: { process: { schematic: {} } } },
    dom: { processActions: button(), processOpen: button(), processRun: button(), processStatus: button(), solveButton: button(),
      solveGuidance: button(), reviewEmptySolve: button(), reviewEmpty: button(), reviewEmptyText: button(), codeText: { value: 'model' } },
    meshClient: { snapshot: () => ({ job: { busy: false } }) }
  };
  const studioController = createStudioCodeController({
    dom: context.dom,
    studio: context.studio,
    sourceView: {},
    meshClient: context.meshClient,
    getState: () => context.currentState,
    getBundle: () => context.currentBundle,
    codePaneCases: () => ['Hot'],
    currentStage: () => 'build'
  });
  context.renderSolveControls = studioController.renderSolveControls;
  return context;
}

test('hydraulic gating keeps Solve visible, names its reason, and preserves projects without a process', () => {
  const context = setup(); context.renderSolveControls();
  assert.equal(context.dom.processActions.hidden, false);
  assert.equal(context.dom.processRun.disabled, false);
  assert.equal(context.dom.solveButton.hidden, false);
  assert.equal(context.dom.solveButton.disabled, true);
  assert.match(context.dom.solveButton.title, /pass its checks/);
  assert.equal(context.dom.solveGuidance.hidden, false);
  assert.match(context.dom.solveGuidance.textContent, /Run hydraulics.*Code_Aster/);
  assert.equal(context.dom.solveButton['aria-describedby'], 'solve-guidance');
  assert.equal(context.dom.processStatus.textContent, 'Hydraulics: Not evaluated');
  context.studio.project.can_solve = true;
  context.studio.project.process.status = 'passed'; context.renderSolveControls();
  assert.equal(context.dom.solveButton.disabled, false);
  assert.equal(context.dom.solveGuidance.hidden, true);
  assert.equal(context.dom.solveButton['aria-describedby'], undefined);
  const structural = setup(null); structural.renderSolveControls();
  assert.equal(structural.dom.processActions.hidden, true);
  assert.equal(structural.dom.solveButton.hidden, false);
  assert.equal(structural.dom.solveButton.disabled, false);
});

test('pending editor text and model jobs disable hydraulics and Solve without evaluating old disk inputs', () => {
  const context = setup(); context.studio.project.can_solve = true;
  context.dom.codeText.value = 'edited'; context.renderSolveControls();
  assert.equal(context.dom.processRun.disabled, true);
  assert.equal(context.dom.solveButton.disabled, true);
  assert.match(context.dom.processRun.title, /Update geometry to apply model\.py edits/);
  assert.match(context.dom.solveGuidance.textContent, /Update geometry.*Ctrl\+Enter/);
  assert.match(context.dom.processOpen.title, /last executed model.py/);
  context.dom.codeText.value = 'model';
  for (const key of ['running', 'solving', 'preparing', 'processRunning']) {
    context.studio[key] = true; context.renderSolveControls();
    assert.equal(context.dom.processRun.disabled, true);
    assert.equal(context.dom.solveButton.disabled, true);
    context.studio[key] = false;
  }
  context.meshClient.snapshot = () => ({ job: { busy: true } }); context.renderSolveControls();
  assert.equal(context.dom.processRun.disabled, true);
});

test('rejection and stale state remain explicit and backend can_run is respected', () => {
  const context = setup({ available: true, status: 'rejected', can_run: false, error: 'Velocity exceeds limit' });
  context.renderSolveControls();
  assert.equal(context.dom.processRun.disabled, true);
  assert.match(context.dom.processStatus.textContent, /Rejected.*Velocity exceeds limit/);
  assert.equal(context.dom.solveButton.title, 'Velocity exceeds limit');
  context.studio.project.process = { available: true, status: 'stale', can_run: true }; context.renderSolveControls();
  assert.match(context.dom.processStatus.textContent, /Stale/);
  assert.doesNotMatch(context.dom.processStatus.textContent, /Velocity/);
});

test('Run hydraulics posts an empty job request once and surfaces a rejected start', async () => {
  const context = setup(); let calls = 0, errorMessage;
  const controller = createProcessController({
    dom: context.dom,
    studio: context.studio,
    render: () => context.renderSolveControls(),
    refreshStudioProject: async () => {},
    setErrorStatus: error => { errorMessage = error.message; },
    fetch: async (url, options) => {
      calls++; assert.equal(url, '/api/process/run'); assert.equal(options.method, 'POST'); assert.equal(options.body, '{}');
      assert.equal(options.headers['Content-Type'], 'application/json');
      return { ok: false, status: 409, json: async () => ({ error: 'Another model job is running' }) };
    }
  });
  await controller.runHydraulics();
  assert.equal(calls, 1); assert.equal(errorMessage, 'Another model job is running');
  assert.equal(context.studio.processRunning, false);
  context.dom.processRun.disabled = true;
  await controller.runHydraulics(); assert.equal(calls, 1);
});
